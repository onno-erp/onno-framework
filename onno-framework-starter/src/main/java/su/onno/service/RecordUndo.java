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
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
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
 * needs the whole record as the change left it, and none applies to a posted document. What cannot be shown to be
 * unchanged is refused, never reconciled.
 */
public class RecordUndo {

    /** The response member holding the steps. */
    public static final String BODY_KEY = "@undo";

    private static final TypeReference<List<UndoLog.Step>> STEPS = new TypeReference<>() {};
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
        return out; // Never null: a client cannot tell an empty answer from a lost one.
    }

    private Map<String, Object> answer(UndoLog log) {
        var steps = log.steps();
        var records = log.changes().stream().map(RecordUndo::describe).toList();
        // Without steps: the client has to know that its action cannot be taken back, also not in part.
        if (log.irreversible()) return Map.of(BODY_KEY, Map.of("records", records));
        return steps.isEmpty() ? Map.of() : Map.of(BODY_KEY, Map.of("steps", write(steps), "records", records));
    }

    /**
     * Carries out steps from {@link #recording}, the latest change first, and returns their redo. They
     * succeed or fail together. A row that someone else is writing refuses the undo instead of waiting.
     */
    public Map<String, Object> undo(List<String> recorded, AccessSubject subject) {
        var steps = new ArrayList<Target>();
        for (String part : recorded) for (var step : read(part)) steps.add(target(step, subject));
        steps.forEach(Target::requireRights);

        var log = new UndoLog(subject);
        transactions.executeWithoutResult(status -> UndoLog.during(log, () -> {
            steps.forEach(Target::lock);
            steps.forEach(Target::carryOut);
            return null;
        }));
        return answer(log);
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

        private void requireRights() {
            if (document != null) {
                documentCommands.requireUndoable(document, step.id(), subject);
                documentCommands.requireReadable(document, step.id(), subject);
            } else {
                catalogCommands.requireUndoable(catalog, step.id(), subject);
                catalogCommands.requireReadable(catalog, step.id(), subject);
            }
        }

        private void lock() {
            if (document != null) documentCommands.lockNow(document, step.id());
            else catalogCommands.lockNow(catalog, step.id());
        }

        private Map<String, Object> read() {
            return entity.logical(document != null ? documents.get(subject, document, step.id())
                    : catalogs.get(subject, catalog, step.id()));
        }

        /** Under the row lock taken by {@link #lock}. */
        private void carryOut() {
            var row = read();
            requireUnchanged(row);
            switch (step.action()) {
                case RESTORE -> {
                    if (document != null) documentCommands.restore(document, step.id(), subject);
                    else catalogCommands.restore(catalog, step.id(), subject);
                }
                case DELETE -> {
                    if (document != null) documentCommands.delete(document, step.id(), subject);
                    else catalogCommands.delete(catalog, step.id(), subject);
                }
                case SAVE -> save(row);
            }
        }

        private void requireUnchanged(Map<String, Object> row) {
            boolean deleted = Boolean.TRUE.equals(row.get("deletionMark"));
            boolean applies = step.action() == UndoLog.Action.RESTORE ? deleted
                    : !deleted && !Boolean.TRUE.equals(row.get("posted"));
            boolean sameVersion = step.version() != null && step.version().equals(UndoLog.Entity.version(row));
            if (!applies || !sameVersion && !holdsContent(row)
                    // Withheld since, which no version tells: a save would silently leave it as it is.
                    || step.action() == UndoLog.Action.SAVE && entity.masksAny(row, step.from().keySet())) {
                throw new StaleUndoException();
            }
        }

        private void save(Map<String, Object> row) {
            if (!entity.writable(step.to())) throw new ProtectedUndoException();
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

        /** Whether the stored values are still those the change left, as far as the caller can tell. */
        private boolean holdsContent(Map<String, Object> row) {
            if (step.action() == UndoLog.Action.SAVE) {
                // Only its own fields, so what others did to the rest stays.
                var values = entity.values(row);
                entity.addProtected(row, values);
                return holds(values) && entity.sections().stream().noneMatch(section -> step.to().containsKey(section.name())
                                && UndoLog.Entity.holdsSecret(row, section));
            } else {
                // A withheld reference or a secret may have changed unseen.
                var state = entity.state(row);
                return step.from().keySet().equals(state.keySet()) && holds(state)
                        && !entity.masksAny(row, state.keySet()) && !entity.holdsSecret(row);
            }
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

    /** A line must hold the protected values it had: they stayed with its row id, or the hooks gave them. */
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
        if (out == null || out.isEmpty()) throw notOurs();
        for (var step : out) {
            if (step == null || step.action() == null || step.entity() == null || step.id() == null || step.from() == null
                    || step.action() == UndoLog.Action.SAVE && step.to() == null) {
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

    /** Some old values are not the caller's to set, and nothing else brought them back. */
    public static final class ProtectedUndoException extends OnnoException {
        ProtectedUndoException() {
            super(Kind.REJECTED, "undo_protected",
                    "Some of the values are protected and cannot be put back, so this cannot be undone");
        }
    }

    /** Someone is writing one of the records right now. Nothing was done, and trying again may work. */
    public static final class BusyUndoException extends OnnoException {
        BusyUndoException(Throwable cause) {
            super(Kind.CONFLICT, "undo_busy", "The record is being saved by someone else right now, try again", cause);
        }
    }
}
