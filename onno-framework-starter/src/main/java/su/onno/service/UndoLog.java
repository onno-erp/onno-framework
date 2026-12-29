package su.onno.service;

import su.onno.metadata.AttributeDescriptor;
import su.onno.metadata.CatalogDescriptor;
import su.onno.metadata.DocumentDescriptor;
import su.onno.metadata.TabularSectionDescriptor;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;

/**
 * Collects how to take back what the command services do on this thread. Nothing is collected
 * unless a log is bound with {@link #during}, so an ordinary write costs nothing extra.
 *
 * <p>A step names a command and its values, not a storage change: {@link RecordUndo} carries it out
 * through the same command services, with the caller's rights at that time.
 */
public final class UndoLog {

    /** What a step does. {@code REPOST} posts a posted document again, after its values were put back. */
    enum Action { SAVE, DELETE, RESTORE, POST, UNPOST, REPOST }

    /**
     * One step. {@code from} are the values the change left, which must still be there; {@code to} the
     * values to save. Both hold only fields the caller may write, and never a secret.
     */
    record Step(Action action, boolean document, String entity, UUID id, String title,
                Map<String, Object> from, Map<String, Object> to) {}

    /** What was done to a record, for a client to name it. */
    record Change(String change, boolean document, String entity, UUID id, String title) {}

    private static final ThreadLocal<UndoLog> CURRENT = new ThreadLocal<>();

    private final List<Step> steps = new ArrayList<>();
    private final List<Change> changes = new ArrayList<>();
    private boolean irreversible;

    /** The log bound to this thread, or null. Pass it on when a write continues on another thread. */
    public static UndoLog current() {
        return CURRENT.get();
    }

    /** Runs {@code work} with {@code log} bound; a null log binds nothing. */
    public static <T> T during(UndoLog log, Supplier<T> work) {
        UndoLog outer = CURRENT.get();
        CURRENT.set(log);
        try {
            return work.get();
        } finally {
            if (outer == null) CURRENT.remove();
            else CURRENT.set(outer);
        }
    }

    /** The steps in the order to carry them out: the last change is taken back first. */
    synchronized List<Step> steps() {
        return irreversible ? List.of() : List.copyOf(steps.reversed());
    }

    synchronized List<Change> changes() {
        return List.copyOf(changes);
    }

    private synchronized void add(String change, Step step) {
        changes.add(new Change(change, step.document(), step.entity(), step.id(), step.title()));
        steps.add(step);
    }

    private synchronized void cannotUndo() {
        irreversible = true;
    }

    // ---------------------------------------------------------------- what the command services report

    void created(Entity entity, Map<String, Object> stored) {
        var row = entity.logical(stored);
        add("created", entity.step(Action.DELETE, row, entity.values(row), null));
    }

    void updated(Entity entity, Map<String, Object> before, Map<String, Object> after, Map<String, Object> body) {
        var old = entity.logical(before);
        var row = entity.logical(after);
        var from = entity.values(row);
        var to = entity.values(old);
        from.entrySet().removeIf(e -> same(e.getValue(), to.get(e.getKey())));
        to.keySet().retainAll(from.keySet());
        // Part of the old state is unknown to the caller, so putting the rest back would only look like an undo.
        if (entity.hidesPrevious(old, row, to.keySet(), body)) cannotUndo();
        if (!from.isEmpty()) add("updated", entity.step(Action.SAVE, row, from, to));
    }

    void deleted(Entity entity, UUID id, String title) {
        add("deleted", new Step(Action.RESTORE, entity.document(), entity.name(), id, title, null, null));
    }

    void restored(Entity entity, Map<String, Object> stored) {
        var row = entity.logical(stored);
        add("restored", entity.step(Action.DELETE, row, entity.values(row), null));
    }

    void posted(DocumentDescriptor desc, UUID id, String title, boolean again) {
        add(again ? "reposted" : "posted",
                new Step(again ? Action.REPOST : Action.UNPOST, true, desc.logicalName(), id, title, null, null));
    }

    void unposted(DocumentDescriptor desc, UUID id, String title) {
        add("unposted", new Step(Action.POST, true, desc.logicalName(), id, title, null, null));
    }

    /** Equal as stored values: numbers by value, and lines whatever their row ids, which a save may renew. */
    static boolean same(Object a, Object b) {
        if (a instanceof Number x && b instanceof Number y) {
            return new java.math.BigDecimal(x.toString()).compareTo(new java.math.BigDecimal(y.toString())) == 0;
        }
        if (a instanceof List<?> x && b instanceof List<?> y) {
            if (x.size() != y.size()) return false;
            for (int i = 0; i < x.size(); i++) if (!same(x.get(i), y.get(i))) return false;
            return true;
        }
        if (a instanceof Map<?, ?> x && b instanceof Map<?, ?> y) {
            return x.keySet().equals(y.keySet())
                    && x.keySet().stream().allMatch(key -> "id".equals(key) || same(x.get(key), y.get(key)));
        }
        return Objects.equals(a, b);
    }

    /** A catalog or document with the fields its caller may write. */
    record Entity(CatalogDescriptor catalog, DocumentDescriptor documentDescriptor, Set<String> locked) {

        static Entity of(CatalogDescriptor desc, Set<String> locked) { return new Entity(desc, null, locked); }

        static Entity of(DocumentDescriptor desc, Set<String> locked) { return new Entity(null, desc, locked); }

        boolean document() { return documentDescriptor != null; }

        String name() { return document() ? documentDescriptor.logicalName() : catalog.logicalName(); }

        List<TabularSectionDescriptor> sections() {
            return document() ? documentDescriptor.tabularSections() : catalog.tabularSections();
        }

        private List<AttributeDescriptor> attributes() {
            return document() ? documentDescriptor.attributes() : catalog.attributes();
        }

        private List<String> systemFields() {
            if (document()) return List.of("number", "date");
            return catalog.hierarchical() ? List.of("code", "description", "folder", "parent") : List.of("code", "description");
        }

        Map<String, Object> logical(Map<String, Object> stored) {
            return document() ? EntityJsonRepresentation.document(documentDescriptor, stored, EntityJsonRepresentation.Mode.LOGICAL)
                    : EntityJsonRepresentation.catalog(catalog, stored, EntityJsonRepresentation.Mode.LOGICAL);
        }

        private Step step(Action action, Map<String, Object> row, Map<String, Object> from, Map<String, Object> to) {
            return new Step(action, document(), name(), uuid(row.get("id")), title(row), from, to);
        }

        private String title(Map<String, Object> row) {
            if (document()) return Objects.toString(row.get("number"), "");
            String description = Objects.toString(row.get("description"), "");
            return description.isBlank() ? Objects.toString(row.get("code"), "") : description;
        }

        /** The record's values as a save takes them. */
        Map<String, Object> values(Map<String, Object> row) {
            var out = new LinkedHashMap<String, Object>();
            for (String field : systemFields()) out.put(field, row.get(field));
            attributes().stream().filter(a -> writable("", a)).forEach(a -> out.put(a.fieldName(), row.get(a.fieldName())));
            for (TabularSectionDescriptor section : sections()) {
                var columns = section.attributes().stream().filter(a -> writable(section.name() + ".", a)).toList();
                if (columns.isEmpty()) continue;
                var lines = new ArrayList<Map<String, Object>>();
                for (Map<?, ?> line : lines(row, section)) {
                    var values = new LinkedHashMap<String, Object>();
                    values.put("id", line.get("id"));
                    columns.forEach(a -> values.put(a.fieldName(), line.get(a.fieldName())));
                    lines.add(values);
                }
                out.put(section.name(), lines);
            }
            return out;
        }

        private boolean writable(String prefix, AttributeDescriptor attribute) {
            return !attribute.secret() && !locked.contains(prefix + attribute.fieldName());
        }

        /** Whether the change replaced a secret, or a reference the caller may not see. */
        boolean hidesPrevious(Map<String, Object> before, Map<String, Object> after, Set<String> changed, Map<String, Object> body) {
            for (AttributeDescriptor a : attributes()) {
                if (a.secret()) {
                    Object sent = body.get(a.fieldName());
                    if (!same(before.get(a.fieldName()), after.get(a.fieldName()))
                            || sent != null && !"".equals(sent) && !EntityBodyMapper.isSecretSetMarker(a, sent)) return true;
                } else if (changed.contains(a.fieldName()) && restricted(before, a.fieldName())) {
                    return true;
                }
            }
            if (changed.contains("parent") && restricted(before, "parent")) return true;
            for (TabularSectionDescriptor section : sections()) {
                boolean secrets = section.attributes().stream().anyMatch(AttributeDescriptor::secret);
                // Lines are replaced as a whole, so a new secret shows only in what was sent.
                if (!changed.contains(section.name()) && !(secrets && body.containsKey(section.name()))) continue;
                for (Map<?, ?> line : lines(before, section)) {
                    for (AttributeDescriptor a : section.attributes()) {
                        if (a.secret() ? line.get(a.fieldName()) != null : restricted(line, a.fieldName())) return true;
                    }
                }
            }
            return false;
        }

        private static boolean restricted(Map<?, ?> row, String field) {
            return Boolean.TRUE.equals(row.get(field + "Restricted"));
        }

        private static List<Map<?, ?>> lines(Map<String, Object> row, TabularSectionDescriptor section) {
            var out = new ArrayList<Map<?, ?>>();
            if (row.get(section.name()) instanceof List<?> lines) lines.forEach(line -> out.add((Map<?, ?>) line));
            return out;
        }

        private static UUID uuid(Object id) {
            return id instanceof UUID uuid ? uuid : UUID.fromString(String.valueOf(id));
        }
    }
}
