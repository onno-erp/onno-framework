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
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;

/**
 * Undo and redo for the generic command path. {@link #recording} runs a write and adds, under
 * {@value #BODY_KEY}, the steps that take it back; {@link #apply} carries such steps out. Applying
 * steps is itself a recorded write, so its answer holds the redo.
 *
 * <p>The server keeps nothing: the client returns the steps it was given. They grant nothing either.
 * Every step is an ordinary command with the caller's current rights, record scope, hooks, rules,
 * period close and history. A field is put back only while it still holds what the change left there.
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

    /** Runs a write and adds the steps that take it back to its answer, when there are any. */
    public Map<String, Object> recording(Supplier<Map<String, Object>> write) {
        var log = new UndoLog();
        Map<String, Object> result = UndoLog.during(log, write);
        var steps = log.steps();
        if (steps.isEmpty()) return result;
        var out = new LinkedHashMap<String, Object>(result == null ? Map.of() : result);
        out.put(BODY_KEY, Map.of("steps", write(steps), "records", log.changes().stream().map(RecordUndo::describe).toList()));
        return out;
    }

    /**
     * Carries out steps from {@link #recording}, the latest change first. Saves, deletes and restores
     * next to each other succeed or fail together; posting commits on its own, like everywhere else.
     */
    public void apply(List<String> recorded, AccessSubject subject) {
        var steps = new ArrayList<UndoLog.Step>();
        for (String part : recorded) steps.addAll(read(part));
        // Posting again writes the movements of the values that were put back, so it comes last.
        steps.sort(Comparator.comparing(step -> step.action() == UndoLog.Action.REPOST));
        for (int i = 0; i < steps.size(); ) {
            var together = steps.subList(i, steps.size()).stream().takeWhile(RecordUndo::transactional).toList();
            if (together.isEmpty()) {
                post(steps.get(i++), subject);
            } else {
                transactions.executeWithoutResult(status -> together.forEach(step -> write(step, subject)));
                i += together.size();
            }
        }
    }

    private static boolean transactional(UndoLog.Step step) {
        return switch (step.action()) {
            case SAVE, DELETE, RESTORE -> true;
            case POST, UNPOST, REPOST -> false;
        };
    }

    private void post(UndoLog.Step step, AccessSubject subject) {
        DocumentDescriptor desc = documents.require(step.entity());
        switch (step.action()) {
            case UNPOST -> documentCommands.unpost(desc, step.id(), subject);
            case POST -> documentCommands.post(desc, step.id(), subject);
            default -> {
                // Unposted since: there are no movements to renew.
                var row = UndoLog.Entity.of(desc, Set.of()).logical(documents.get(subject, desc, step.id()));
                if (Boolean.TRUE.equals(row.get("posted"))) documentCommands.post(desc, step.id(), subject);
            }
        }
    }

    private void write(UndoLog.Step step, AccessSubject subject) {
        DocumentDescriptor document = step.document() ? documents.require(step.entity()) : null;
        CatalogDescriptor catalog = step.document() ? null : catalogs.require(step.entity());
        UUID id = step.id();
        if (step.action() == UndoLog.Action.RESTORE) {
            if (document != null) documentCommands.restore(document, id, subject);
            else catalogCommands.restore(catalog, id, subject);
            return;
        }
        var entity = document != null ? UndoLog.Entity.of(document, documentCommands.lockedFields(document, subject))
                : UndoLog.Entity.of(catalog, catalogCommands.lockedFields(catalog, subject));
        var row = entity.logical(document != null ? documents.get(subject, document, id) : catalogs.get(subject, catalog, id));
        // As the recorded values are: through JSON and back.
        Map<String, Object> current = read(write(entity.values(row)), VALUES);
        if (step.from() == null || Boolean.TRUE.equals(row.get("deletionMark")) || !step.from().entrySet().stream()
                .allMatch(e -> current.containsKey(e.getKey()) && UndoLog.same(e.getValue(), current.get(e.getKey())))) {
            throw new StaleUndoException();
        }
        if (step.action() == UndoLog.Action.DELETE) {
            if (document != null) documentCommands.delete(document, id, subject);
            else catalogCommands.delete(catalog, id, subject);
            return;
        }
        var body = new LinkedHashMap<>(step.to());
        for (var section : entity.sections()) {
            if (body.get(section.name()) instanceof List<?> lines) {
                body.put(section.name(), knownLines(lines, (List<?>) current.get(section.name())));
            }
        }
        body.put("version", row.get("version"));
        if (document != null) documentCommands.update(document, id, body, subject);
        else catalogCommands.update(catalog, id, body, subject);
    }

    /** Lines keep the row id that still exists, and with it their protected values; a removed one is a new line. */
    private static List<Map<String, Object>> knownLines(List<?> lines, List<?> current) {
        var ids = new HashSet<Object>();
        current.forEach(line -> ids.add(((Map<?, ?>) line).get("id")));
        var out = new ArrayList<Map<String, Object>>();
        for (Object line : lines) {
            var values = new LinkedHashMap<String, Object>();
            ((Map<?, ?>) line).forEach((key, value) -> values.put(String.valueOf(key), value));
            if (!ids.contains(values.get("id"))) values.put("id", null);
            out.add(values);
        }
        return out;
    }

    private static Map<String, Object> describe(UndoLog.Change change) {
        return Map.of("change", change.change(), "kind", change.document() ? "documents" : "catalogs",
                "name", EntityNames.routeName(change.entity()), "id", change.id(), "title", change.title());
    }

    private List<UndoLog.Step> read(String steps) {
        var out = read(steps, STEPS);
        for (var step : out) {
            if (step == null || step.action() == null || step.entity() == null || step.id() == null
                    || step.action() == UndoLog.Action.SAVE && step.to() == null) {
                throw new InvalidRequestException("Not steps this server gave out");
            }
        }
        return out;
    }

    private <T> T read(String text, TypeReference<T> type) {
        try {
            return json.readValue(text, type);
        } catch (JsonProcessingException e) {
            throw new InvalidRequestException("Not steps this server gave out");
        }
    }

    private String write(Object value) {
        try {
            return json.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Someone changed the same fields, or deleted the record, after the change being taken back. */
    public static final class StaleUndoException extends OnnoException {
        StaleUndoException() {
            super(Kind.CONFLICT, "undo_stale", "The record was changed in the meantime, so this cannot be undone");
        }
    }
}
