package su.onno.service;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.transaction.support.TransactionTemplate;
import su.onno.access.AccessSubject;
import su.onno.error.InvalidRequestException;
import su.onno.error.OnnoException;
import su.onno.metadata.CatalogDescriptor;
import su.onno.metadata.DocumentDescriptor;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;

/**
 * Undo and redo for the generic command path. {@link #recording} runs a write and adds, under
 * {@value #BODY_KEY}, the steps that take it back; {@link #undo} carries such steps out, and its own
 * answer holds the redo.
 *
 * <p>The server keeps nothing: the client returns the steps it was given. They grant nothing either.
 * Every step is an ordinary command with the caller's current rights, record scope, hooks, rules,
 * period close and history, and those rights are checked before a step is compared with the record.
 * A saved field is put back only while it still holds what the change left there. Every other step
 * needs the whole record as the change left it, posting state included.
 */
public class RecordUndo {

    /** The response member holding the steps. */
    public static final String BODY_KEY = "@undo";

    private static final TypeReference<List<UndoLog.Step>> STEPS = new TypeReference<>() {};
    private static final Set<UndoLog.Action> WITHOUT_POSTING =
            EnumSet.of(UndoLog.Action.SAVE, UndoLog.Action.DELETE, UndoLog.Action.RESTORE);
    private static final TypeReference<Map<String, Object>> VALUES = new TypeReference<>() {};

    private final CatalogQueryService catalogs;
    private final CatalogCommandService catalogCommands;
    private final DocumentQueryService documents;
    private final DocumentCommandService documentCommands;
    private final TransactionTemplate transactions;
    private final ObjectMapper json;

    public RecordUndo(CatalogQueryService catalogs, CatalogCommandService catalogCommands,
                      DocumentQueryService documents, DocumentCommandService documentCommands,
                      TransactionTemplate transactions, ObjectMapper json) {
        this.catalogs = catalogs;
        this.catalogCommands = catalogCommands;
        this.documents = documents;
        this.documentCommands = documentCommands;
        this.transactions = transactions;
        // An emptied field has to travel, and amounts have to come back exactly.
        this.json = json.copy().setDefaultPropertyInclusion(JsonInclude.Include.ALWAYS)
                .enable(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS);
    }

    /** Runs a write of {@code subject} and adds the steps that take it back to its answer, when there are any. */
    public Map<String, Object> recording(AccessSubject subject, Supplier<Map<String, Object>> write) {
        var log = new UndoLog(subject);
        Map<String, Object> result = UndoLog.during(log, write);
        var out = new LinkedHashMap<String, Object>(result == null ? Map.of() : result);
        out.putAll(answer(log));
        return out.isEmpty() ? result : out;
    }

    private Map<String, Object> answer(UndoLog log) {
        var steps = log.steps();
        return steps.isEmpty() ? Map.of() : Map.of(BODY_KEY, Map.of("steps", write(steps),
                "records", log.changes().stream().map(RecordUndo::describe).toList()));
    }

    /**
     * Carries out steps from {@link #recording}, the latest change first, and returns their redo.
     * Every step is checked before the first is carried out, and again under the record's row lock.
     * Saves, deletes and restores next to each other succeed or fail together; posting commits on its
     * own, like everywhere else.
     *
     * @throws PartialUndoException when a later step failed after an earlier one was committed
     */
    public Map<String, Object> undo(List<String> recorded, AccessSubject subject) {
        var steps = new ArrayList<Target>();
        for (String part : recorded) for (var step : read(part)) steps.add(target(step, subject));
        steps.forEach(Target::requireRights);
        var stored = new HashMap<List<Object>, State>();
        var ahead = new HashMap<List<Object>, State>();
        var rewritten = new HashSet<List<Object>>();
        steps.forEach(step -> step.check(stored, ahead, rewritten));

        // Posting again writes the movements of the values that were put back, so it comes last.
        steps.sort(Comparator.comparing(target -> target.step().action() == UndoLog.Action.REPOST));
        var log = new UndoLog(subject);
        boolean committed = false;
        for (int i = 0; i < steps.size(); ) {
            var together = steps.subList(i, steps.size()).stream().takeWhile(Target::transactional).toList();
            try {
                if (together.isEmpty()) {
                    Target step = steps.get(i++);
                    UndoLog.during(log, () -> { step.post(stored); return null; });
                } else {
                    var done = new UndoLog(subject);
                    transactions.executeWithoutResult(status -> UndoLog.during(done, () -> {
                        // In one order for everybody, so two undos of the same records do not deadlock.
                        together.stream().sorted(Comparator.comparing(t -> t.step().id())).forEach(Target::lock);
                        together.forEach(step -> step.write(stored));
                        return null;
                    }));
                    log.addAll(done);
                    i += together.size();
                }
            } catch (RuntimeException failure) {
                throw committed || !log.steps().isEmpty() ? new PartialUndoException(failure, answer(log)) : failure;
            }
            committed = true;
        }
        return answer(log);
    }

    /** What a record is expected to be: as read before the first step, then as each own step leaves it. */
    private record State(Integer version, boolean posted, boolean deleted) {
        static State of(Map<String, Object> row) {
            return new State(UndoLog.Entity.version(row), Boolean.TRUE.equals(row.get("posted")),
                    Boolean.TRUE.equals(row.get("deletionMark")));
        }
    }

    private Target target(UndoLog.Step step, AccessSubject subject) {
        DocumentDescriptor document = step.document() ? documents.require(step.entity()) : null;
        CatalogDescriptor catalog = step.document() ? null : catalogs.require(step.entity());
        var entity = document != null ? UndoLog.Entity.of(document, documentCommands.lockedFields(document, subject))
                : UndoLog.Entity.of(catalog, catalogCommands.lockedFields(catalog, subject));
        for (var section : entity.sections()) {
            requireLines(step.from().get(section.name()));
            if (step.to() != null) requireLines(step.to().get(section.name()));
        }
        return new Target(step, document, catalog, entity, subject);
    }

    /** One step with the record it is about. */
    private final class Target {
        private final UndoLog.Step step;
        private final DocumentDescriptor document;
        private final CatalogDescriptor catalog;
        private final UndoLog.Entity entity;
        private final AccessSubject subject;

        private Target(UndoLog.Step step, DocumentDescriptor document, CatalogDescriptor catalog,
                       UndoLog.Entity entity, AccessSubject subject) {
            this.step = step;
            this.document = document;
            this.catalog = catalog;
            this.entity = entity;
            this.subject = subject;
        }

        private UndoLog.Step step() {
            return step;
        }

        private boolean transactional() {
            return WITHOUT_POSTING.contains(step.action());
        }

        private void requireRights() {
            if (document != null) documentCommands.requireUndoable(document, step.id(), step.action(), subject);
            else catalogCommands.requireUndoable(catalog, step.id(), step.action(), subject);
        }

        private void lock() {
            if (document != null) documentCommands.lock(document, step.id());
            else catalogCommands.lock(catalog, step.id());
        }

        private Map<String, Object> read() {
            return entity.logical(document != null ? documents.get(subject, document, step.id())
                    : catalogs.get(subject, catalog, step.id()));
        }

        private List<Object> key() {
            return List.of(step.document(), entity.name(), step.id());
        }

        /**
         * Before anything is carried out: whether the step can apply where the ones before it leave the
         * record. {@code stored} gets the record as it is, {@code ahead} as it will be, and
         * {@code rewritten} the records whose values a save replaces: hooks decide what those become, so
         * the steps after it are compared only when their turn comes.
         */
        private void check(Map<List<Object>, State> stored, Map<List<Object>, State> ahead, Set<List<Object>> rewritten) {
            var row = read();
            stored.putIfAbsent(key(), State.of(row));
            if (!rewritten.contains(key())) requireContent(row);
            if (step.action() == UndoLog.Action.SAVE) rewritten.add(key());
            State state = ahead.getOrDefault(key(), State.of(row));
            boolean applies = switch (step.action()) {
                case SAVE -> !state.deleted();
                case RESTORE -> state.deleted();
                case DELETE, POST -> !state.deleted() && !state.posted();
                case UNPOST, REPOST -> !state.deleted() && state.posted();
            };
            if (!applies) throw new StaleUndoException();
            boolean posted = switch (step.action()) {
                case POST -> true;
                case UNPOST -> false;
                default -> state.posted();
            };
            boolean deleted = switch (step.action()) {
                case DELETE -> true;
                case RESTORE -> false;
                default -> state.deleted();
            };
            ahead.put(key(), new State(state.version(), posted, deleted));
        }

        private Map<String, Object> readExpected(Map<List<Object>, State> stored) {
            var row = read();
            if (!State.of(row).equals(stored.get(key()))) throw new StaleUndoException();
            return row;
        }

        /** Under the row lock taken by {@link #lock}. */
        private void write(Map<List<Object>, State> stored) {
            var row = readExpected(stored);
            requireContent(row);
            switch (step.action()) {
                case RESTORE -> {
                    if (document != null) documentCommands.restore(document, step.id(), subject);
                    else catalogCommands.restore(catalog, step.id(), subject);
                }
                case DELETE -> {
                    if (document != null) documentCommands.delete(document, step.id(), subject);
                    else catalogCommands.delete(catalog, step.id(), subject);
                }
                default -> save(row);
            }
            stored.put(key(), State.of(read()));
        }

        /** The posting transaction checks version and posting state again, under its own row lock. */
        private void post(Map<List<Object>, State> stored) {
            var row = readExpected(stored);
            State state = State.of(row);
            // Posting again follows the save of the old values. Unposted by an earlier step, there is nothing to renew.
            if (step.action() != UndoLog.Action.REPOST) requireContent(row);
            else if (!state.posted()) return;
            documentCommands.postExpected(document, step.id(), step.action(),
                    new DocumentCommandService.Expected(state.version(), state.posted()), subject);
            stored.put(key(), State.of(read()));
        }

        private void save(Map<String, Object> row) {
            var body = new LinkedHashMap<String, Object>(step.to());
            var current = entity.values(row);
            for (var section : entity.sections()) {
                if (body.get(section.name()) instanceof List<?> lines) {
                    body.put(section.name(), knownLines(lines, (List<?>) current.getOrDefault(section.name(), List.of())));
                }
            }
            body.put("version", row.get("version"));
            var saved = entity.state(entity.logical(document != null
                    ? documentCommands.update(document, step.id(), body, subject)
                    : catalogCommands.update(catalog, step.id(), body, subject)));
            Map<String, Object> result = RecordUndo.this.read(RecordUndo.this.write(saved), VALUES);
            for (var section : entity.sections()) {
                if (step.to().get(section.name()) instanceof List<?> lines) {
                    requireProtected(lines, (List<?>) result.get(section.name()));
                }
            }
        }

        private void requireContent(Map<String, Object> row) {
            boolean unchanged;
            if (step.action() == UndoLog.Action.SAVE) {
                // Only its own fields, so what others did to the rest stays.
                unchanged = holds(entity.values(row)) && !entity.masksAny(row, step.from().keySet())
                        && entity.sections().stream().noneMatch(section -> step.to().containsKey(section.name())
                                && UndoLog.Entity.holdsSecret(row, section));
            } else {
                // The same version is the same content. After other saves, undone ones among them, compare
                // what can be compared; a withheld reference or a secret may have changed unseen.
                var state = entity.state(row);
                unchanged = step.version() != null && step.version().equals(UndoLog.Entity.version(row))
                        || step.from().keySet().equals(state.keySet()) && holds(state)
                                && !entity.masksAny(row, state.keySet()) && !entity.holdsSecret(row);
            }
            if (!unchanged) throw new StaleUndoException();
        }

        private boolean holds(Map<String, Object> values) {
            // As the recorded values are: through JSON and back.
            Map<String, Object> current = RecordUndo.this.read(RecordUndo.this.write(values), VALUES);
            return step.from().entrySet().stream()
                    .allMatch(e -> current.containsKey(e.getKey()) && UndoLog.same(e.getValue(), current.get(e.getKey())));
        }
    }

    /** Lines keep the row id that still exists, and with it their protected values; a removed one is a new line. */
    private static List<Map<String, Object>> knownLines(List<?> lines, List<?> current) {
        var ids = new HashSet<String>();
        current.forEach(line -> ids.add(String.valueOf(((Map<?, ?>) line).get("id"))));
        var out = new ArrayList<Map<String, Object>>();
        for (Object line : lines) {
            var values = new LinkedHashMap<String, Object>();
            ((Map<?, ?>) line).forEach((key, value) -> values.put(String.valueOf(key), value));
            values.remove(UndoLog.PROTECTED);
            if (!ids.contains(String.valueOf(values.get("id")))) values.put("id", null);
            out.add(values);
        }
        return out;
    }

    /** A line put back must hold the protected values it had: the entity's hooks give them, or nothing does. */
    private static void requireProtected(List<?> lines, List<?> saved) {
        for (int i = 0; i < lines.size(); i++) {
            if (!(((Map<?, ?>) lines.get(i)).get(UndoLog.PROTECTED) instanceof Map<?, ?> values)) continue;
            Map<?, ?> line = i < saved.size() ? (Map<?, ?>) saved.get(i) : Map.of();
            if (!values.entrySet().stream().allMatch(e -> UndoLog.same(e.getValue(), line.get(e.getKey())))) {
                throw new ProtectedUndoException();
            }
        }
    }

    private static void requireLines(Object lines) {
        if (lines == null) return;
        if (!(lines instanceof List<?> list) || !list.stream().allMatch(line -> line instanceof Map<?, ?> values
                && (values.get(UndoLog.PROTECTED) == null || values.get(UndoLog.PROTECTED) instanceof Map<?, ?>))) {
            throw notOurs();
        }
    }

    private static Map<String, Object> describe(UndoLog.Change change) {
        return Map.of("change", change.change(), "kind", change.document() ? "documents" : "catalogs",
                "name", EntityNames.routeName(change.entity()), "id", change.id(), "title", change.title());
    }

    private List<UndoLog.Step> read(String steps) {
        var out = read(steps, STEPS);
        if (out == null) throw notOurs();
        for (var step : out) {
            if (step == null || step.action() == null || step.entity() == null || step.id() == null || step.from() == null
                    || step.action() == UndoLog.Action.SAVE && step.to() == null
                    || !step.document() && !WITHOUT_POSTING.contains(step.action())) {
                throw notOurs();
            }
        }
        return out;
    }

    private static InvalidRequestException notOurs() {
        return new InvalidRequestException("Not steps this server gave out");
    }

    private <T> T read(String text, TypeReference<T> type) {
        try {
            return json.readValue(text, type);
        } catch (JsonProcessingException e) {
            throw notOurs();
        }
    }

    private String write(Object value) {
        try {
            return json.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    /** The record is no longer what the change being taken back left. */
    public static final class StaleUndoException extends OnnoException {
        StaleUndoException() {
            super(Kind.CONFLICT, "undo_stale", "The record was changed in the meantime, so this cannot be undone");
        }
    }

    /** A removed line had values its caller may not set, and saving the line again did not bring them back. */
    public static final class ProtectedUndoException extends OnnoException {
        ProtectedUndoException() {
            super(Kind.REJECTED, "undo_protected",
                    "A removed line held protected values that cannot be put back, so this cannot be undone");
        }
    }

    /** Some steps were committed before one failed. {@link #answer()} takes those back again. */
    public static final class PartialUndoException extends OnnoException {
        private final transient Map<String, Object> answer;

        PartialUndoException(RuntimeException cause, Map<String, Object> answer) {
            super(Kind.CONFLICT, "undo_partial", cause instanceof OnnoException known && known.kind() != Kind.INTERNAL
                    ? cause.getMessage() : "The rest could not be undone", cause);
            this.answer = answer;
        }

        /** The {@value RecordUndo#BODY_KEY} member for what was done, or empty when that cannot be taken back. */
        public Map<String, Object> answer() {
            return answer;
        }
    }
}
