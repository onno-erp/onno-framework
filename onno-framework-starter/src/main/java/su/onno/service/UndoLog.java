package su.onno.service;

import su.onno.access.AccessSubject;
import su.onno.metadata.AttributeDescriptor;
import su.onno.metadata.CatalogDescriptor;
import su.onno.metadata.DocumentDescriptor;
import su.onno.metadata.TabularSectionDescriptor;
import su.onno.model.DocumentObject;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.function.Supplier;

/**
 * Collects how to take back what the command services do on this thread. Nothing is collected
 * unless a log is bound with {@link #during}, so an ordinary write costs nothing extra.
 *
 * <p>A step names a command and its values, not a storage change: {@link RecordUndo} carries it out
 * through the same command services, with the caller's rights at that time.
 */
public final class UndoLog {

    enum Action { SAVE, DELETE, RESTORE, POST, UNPOST }

    /**
     * One step. {@code version} is the record's version after the change being taken back, {@code was} the
     * one before it. {@code from} is what must still be stored: for a {@code SAVE} the fields the change
     * touched, for every other action the whole record, protected fields included. {@code to} are the
     * values to save, only fields the caller may write. Neither holds a secret, only whether it is set.
     */
    record Step(Action action, boolean document, String entity, UUID id, String title, Integer version, Integer was,
                Map<String, Object> from, Map<String, Object> to) {}

    /** A line's protected values: a save cannot set them, only check that they are the ones it had. */
    static final String PROTECTED = "@protected";

    /** What was done to a record, for a client to name it. */
    record Change(String change, boolean document, String entity, UUID id, String title) {}

    private static final ThreadLocal<UndoLog> CURRENT = new ThreadLocal<>();

    private final AccessSubject subject;
    private final List<Step> steps = new ArrayList<>();
    private final List<Change> changes = new ArrayList<>();
    private boolean irreversible;

    /** A log of what {@code subject} does; writes made for anyone else are not recorded. */
    UndoLog(AccessSubject subject) {
        this.subject = subject;
    }

    /** The log bound to this thread, or null. Pass it on when a write continues on another thread. */
    public static UndoLog current() {
        return CURRENT.get();
    }

    /** Runs {@code work} with {@code log} bound; a null log binds nothing. */
    public static <T> T during(UndoLog log, Supplier<T> work) {
        UndoLog outer = CURRENT.get();
        bind(log);
        try {
            return work.get();
        } finally {
            bind(outer);
        }
    }

    /**
     * Runs one command of {@code subject}. It gets a log only when the bound one is that subject's, and
     * what it reports counts once it has succeeded, its transaction included. While it runs no log is
     * bound: what its hooks write is their doing, and undoing the command runs hooks again.
     */
    static <T> T command(AccessSubject subject, Function<UndoLog, T> work) {
        UndoLog log = CURRENT.get();
        if (log == null) return work.apply(null);
        UndoLog own = log.subject.equals(subject) ? new UndoLog(subject) : null;
        T result = during(null, () -> work.apply(own));
        if (own != null) log.addAll(own);
        return result;
    }

    private static void bind(UndoLog log) {
        if (log == null) CURRENT.remove();
        else CURRENT.set(log);
    }

    synchronized void addAll(UndoLog done) {
        steps.addAll(done.steps);
        changes.addAll(done.changes);
        irreversible |= done.irreversible;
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

    /** Something was changed that cannot be taken back, so neither can the rest of the action. */
    synchronized void cannotUndo() {
        irreversible = true;
    }

    synchronized boolean irreversible() {
        return irreversible;
    }

    private synchronized void cannotUndo(String change, boolean document, String entity, UUID id, String title) {
        changes.add(new Change(change, document, entity, id, title));
        irreversible = true;
    }

    // ---------------------------------------------------------------- what the command services report

    void created(Entity entity, Map<String, Object> stored) {
        var row = entity.logical(stored);
        add("created", entity.step(Action.DELETE, row, null));
    }

    /** {@code body} is what was sent, by logical field names. */
    void updated(Entity entity, Map<String, Object> before, Map<String, Object> after, Map<String, Object> body) {
        var old = entity.logical(before);
        var row = entity.logical(after);
        var from = entity.values(row);
        var to = entity.values(old);
        // Before comparing: a line may have been replaced by one that differs in nothing else.
        entity.addProtected(row, from);
        entity.addProtected(old, to);
        from.entrySet().removeIf(e -> same(e.getValue(), to.get(e.getKey())));
        to.keySet().retainAll(from.keySet());
        UUID id = Entity.uuid(row.get("id"));
        // Part of the old state is unknown to the caller, or register movements may stand on the new one:
        // putting the rest back would only look like an undo.
        if (entity.hidesPrevious(old, row, to.keySet(), body) || !from.isEmpty() && Boolean.TRUE.equals(row.get("posted"))) {
            cannotUndo("updated", entity.document(), entity.name(), id, entity.title(row));
        } else if (!from.isEmpty()) {
            add("updated", new Step(Action.SAVE, entity.document(), entity.name(), id, entity.title(row),
                    Entity.version(row), Entity.version(old), from, to));
        }
    }

    /** {@code stored} is null when the caller no longer sees the record. */
    void deleted(Entity entity, Map<String, Object> stored, Integer was) {
        if (stored == null) cannotUndo();
        else add("deleted", entity.step(Action.RESTORE, entity.logical(stored), was));
    }

    void restored(Entity entity, Map<String, Object> stored, Integer was) {
        add("restored", entity.step(Action.DELETE, entity.logical(stored), was));
    }

    /** {@code stored} is null when the caller no longer sees the record. */
    void posted(Entity entity, DocumentObject document, Map<String, Object> stored, boolean reversible) {
        posting("posted", Action.UNPOST, entity, document, stored, reversible);
    }

    void unposted(Entity entity, DocumentObject document, Map<String, Object> stored, boolean reversible) {
        posting("unposted", Action.POST, entity, document, stored, reversible);
    }

    private void posting(String change, Action back, Entity entity, DocumentObject document, Map<String, Object> stored,
                         boolean reversible) {
        if (stored == null) {
            cannotUndo();
            return;
        }
        var row = entity.logical(stored);
        // Another version was saved before the record could be read again, so its values are not the posted ones.
        if (!reversible || !Objects.equals(document.getVersion(), Entity.version(row))) {
            cannotUndo(change, true, entity.name(), document.getId(), Objects.toString(document.getNumber(), ""));
        } else {
            add(change, entity.step(back, row, document.getVersion()));
        }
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

        private Step step(Action action, Map<String, Object> row, Integer was) {
            return new Step(action, document(), name(), uuid(row.get("id")), title(row), version(row), was, state(row), null);
        }

        private String title(Map<String, Object> row) {
            if (document()) return Objects.toString(row.get("number"), "");
            String description = Objects.toString(row.get("description"), "");
            return description.isBlank() ? Objects.toString(row.get("code"), "") : description;
        }

        /** The record's values as a save takes them. */
        Map<String, Object> values(Map<String, Object> row) {
            return values(row, false);
        }

        /** Everything the caller sees of the record, to tell whether it changed. A secret is its "set" marker. */
        Map<String, Object> state(Map<String, Object> row) {
            return values(row, true);
        }

        private Map<String, Object> values(Map<String, Object> row, boolean all) {
            var out = new LinkedHashMap<String, Object>();
            for (String field : systemFields()) out.put(field, row.get(field));
            attributes().stream().filter(a -> all || writable("", a)).forEach(a -> out.put(a.fieldName(), row.get(a.fieldName())));
            for (TabularSectionDescriptor section : sections()) {
                var columns = section.attributes().stream().filter(a -> all || writable(section.name() + ".", a)).toList();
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

        /** Adds the protected values to the lines among {@code values}, which {@link #values(Map)} made of {@code row}. */
        @SuppressWarnings("unchecked") // Built by values().
        void addProtected(Map<String, Object> row, Map<String, Object> values) {
            for (TabularSectionDescriptor section : sections()) {
                if (!values.containsKey(section.name())) continue;
                var columns = section.attributes().stream()
                        .filter(a -> !a.secret() && !writable(section.name() + ".", a)).toList();
                if (columns.isEmpty()) continue;
                var stored = lines(row, section);
                var lines = (List<Map<String, Object>>) values.get(section.name());
                for (int i = 0; i < lines.size(); i++) {
                    var kept = new LinkedHashMap<String, Object>();
                    for (AttributeDescriptor a : columns) kept.put(a.fieldName(), stored.get(i).get(a.fieldName()));
                    lines.get(i).put(PROTECTED, kept);
                }
            }
        }

        /** Whether the change involved a secret, or a reference the caller may not see. */
        boolean hidesPrevious(Map<String, Object> before, Map<String, Object> after, Set<String> changed, Map<String, Object> body) {
            for (AttributeDescriptor a : attributes()) {
                if (a.secret()) {
                    Object sent = body.get(a.fieldName());
                    if (!same(before.get(a.fieldName()), after.get(a.fieldName()))
                            || sent != null && !"".equals(sent) && !EntityBodyMapper.isSecretSetMarker(a, sent)) return true;
                }
            }
            for (TabularSectionDescriptor section : sections()) {
                // A save replaces the lines as a whole, and a new secret shows in no comparison.
                if ((changed.contains(section.name()) || body.containsKey(section.name()))
                        && (holdsSecret(before, section) || holdsSecret(after, section))) return true;
                // A replaced line may have lost a protected reference that the caller sees neither here nor there.
                if (!lineIds(before, section).equals(lineIds(after, section))
                        && (masksProtected(before, section) || masksProtected(after, section))) return true;
            }
            return masksAny(before, changed) || masksAny(after, changed);
        }

        /** Whether one of these fields holds a reference that is withheld from the caller: it reads as empty. */
        boolean masksAny(Map<String, Object> row, Set<String> fields) {
            if (fields.stream().anyMatch(field -> restricted(row, field))) return true;
            return sections().stream().filter(section -> fields.contains(section.name()))
                    .anyMatch(section -> lines(row, section).stream().anyMatch(line ->
                            section.attributes().stream().anyMatch(a -> restricted(line, a.fieldName()))));
        }

        private boolean masksProtected(Map<String, Object> row, TabularSectionDescriptor section) {
            return lines(row, section).stream().anyMatch(line -> section.attributes().stream()
                    .anyMatch(a -> !writable(section.name() + ".", a) && restricted(line, a.fieldName())));
        }

        private static List<String> lineIds(Map<String, Object> row, TabularSectionDescriptor section) {
            return lines(row, section).stream().map(line -> String.valueOf(line.get("id"))).toList();
        }

        /** Whether the record holds a secret, whose change nobody could see. */
        boolean holdsSecret(Map<String, Object> row) {
            return attributes().stream().anyMatch(a -> a.secret() && row.get(a.fieldName()) != null)
                    || sections().stream().anyMatch(section -> holdsSecret(row, section));
        }

        static boolean holdsSecret(Map<String, Object> row, TabularSectionDescriptor section) {
            return lines(row, section).stream().anyMatch(line ->
                    section.attributes().stream().anyMatch(a -> a.secret() && line.get(a.fieldName()) != null));
        }

        private static boolean restricted(Map<?, ?> row, String field) {
            return Boolean.TRUE.equals(row.get(field + "Restricted"));
        }

        static Integer version(Map<String, Object> row) {
            return row.get("version") instanceof Number version ? version.intValue() : null;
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
