package su.onno.service;

import org.jdbi.v3.core.statement.Query;
import org.jdbi.v3.core.Jdbi;
import su.onno.schema.SqlDialect;
import su.onno.access.AccessMode;
import su.onno.access.AccessSubject;
import su.onno.metadata.AttributeDescriptor;
import su.onno.metadata.MetadataRegistry;
import su.onno.query.KeysetWindow.Order;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.WeakHashMap;

/** SQL sort values use visible labels before LIMIT; private projection keys never leave the service. */
final class ListSortProjection {
    private static final Map<Jdbi, String> TEXT_COLLATIONS = Collections.synchronizedMap(new WeakHashMap<>());

    private final MetadataRegistry registry;
    private final Jdbi jdbi;
    private String textCollation;
    private final RecordScopeCompiler scopes;
    private final AccessService access;
    private final AccessSubject subject;
    private final Map<String, Object> bindings = new LinkedHashMap<>();
    private final Map<String, String> collations = new LinkedHashMap<>();
    private final List<String> projections = new ArrayList<>();
    private final List<Order> order = new ArrayList<>();

    ListSortProjection(Jdbi jdbi, MetadataRegistry registry, RecordScopeCompiler scopes, AccessService access,
                       AccessSubject subject, List<AttributeDescriptor> attributes, List<ListSort.Term> terms) {
        this.registry = registry;
        this.jdbi = jdbi;
        this.scopes = scopes;
        this.access = access;
        this.subject = subject;
        for (var term : terms) {
            String column = term.column();
            AttributeDescriptor attribute = attributes.stream().filter(a -> a.columnName().equals(column)).findFirst().orElse(null);
            String expression = "sort_row." + column;
            boolean text = false;
            if (term.day() && attribute != null && attribute.javaType() == java.time.Instant.class) {
                String bind = "ls_zone_" + order.size();
                var zone = java.time.ZoneId.of(term.timeZone());
                String local;
                if (zone.getRules().isFixedOffset()) {
                    // PostgreSQL interprets text offsets with the opposite (POSIX) sign.
                    bindings.put(bind, zone.getRules().getOffset(java.time.Instant.EPOCH).getTotalSeconds());
                    local = "((CAST(" + expression + " AS TIMESTAMP WITH TIME ZONE) + CAST(:"
                            + bind + " AS INTEGER) * INTERVAL '1' SECOND) AT TIME ZONE 'UTC')";
                } else {
                    bindings.put(bind, term.timeZone());
                    local = "(" + expression + " AT TIME ZONE :" + bind + ")";
                }
                // EXTRACT keeps the requested local day on both PostgreSQL and H2;
                // casting H2's zoned timestamp to DATE would use the session zone instead.
                expression = "(EXTRACT(YEAR FROM " + local + ") * 10000 + EXTRACT(MONTH FROM "
                        + local + ") * 100 + EXTRACT(DAY FROM " + local + "))";
            } else if (term.day() && (column.equals("_date") || column.equals("_period")
                    || attribute != null && (attribute.javaType() == java.time.LocalDateTime.class
                    || attribute.javaType() == java.time.LocalDate.class))) {
                expression = "CAST(" + expression + " AS DATE)";
            } else if (attribute != null && attribute.javaType().isEnum()) {
                var enumeration = registry.allEnumerations().stream().filter(e -> e.javaClass().equals(attribute.javaType())).findFirst();
                if (enumeration.isPresent()) {
                    StringBuilder sql = new StringBuilder("CASE ").append(expression);
                    for (var value : enumeration.get().values()) {
                        String bind = "ls_" + order.size() + "_" + bindings.size();
                        bindings.put(bind, value.id());
                        sql.append(" WHEN :").append(bind).append(" THEN ").append(literal(value.label()));
                    }
                    expression = textKey(sql.append(" ELSE CAST(").append(expression).append(" AS VARCHAR) END").toString());
                    text = true;
                }
            } else if (attribute != null && attribute.isPolymorphicRef()) {
                expression = polymorphicReference(attribute, expression);
                text = true;
            } else if (attribute != null && attribute.isRef() && attribute.refTarget() != null) {
                expression = textKey(reference(attribute.refTarget(), null, expression,
                        "sort_ref_" + order.size(), null));
                text = true;
            } else if ((attribute != null && attribute.javaType() == String.class) || column.equals("_description")) {
                expression = textKey(expression);
                text = true;
            }
            // Native numeric/date/id/code/period order stays indexable; labels get a separate cursor key.
            // Only guaranteed non-null system keys use notNull: register/migrated attributes may contain NULLs.
            if (expression.equals("sort_row." + column)) {
                boolean notNull = List.of("_id", "_code", "_number", "_date", "_posted", "_period").contains(column);
                order.add(new Order(column, term.descending(), notNull));
            } else {
                String alias = "_onno_sort_" + order.size();
                projections.add(expression + " AS " + alias);
                if (text && !textCollation().isEmpty()) collations.put(alias, textCollation());
                order.add(new Order(alias, term.descending()));
            }
        }
    }

    private String polymorphicReference(AttributeDescriptor attribute, String value) {
        StringBuilder expression = new StringBuilder("CASE");
        int targetIndex = 0;
        for (var target : attribute.refTargets()) {
            String prefix = target.javaTypeName() + "|";
            String alias = "sort_ref_" + order.size() + "_" + targetIndex++;
            expression.append(" WHEN SUBSTRING(").append(value).append(", 1, ").append(prefix.length())
                    .append(") = ").append(literal(prefix)).append(" THEN ")
                    .append(reference(target.logicalName(), target.kind(), value, alias, prefix));
        }
        // Unknown target prefixes keep their raw text, matching RefResolver's fallback.
        return textKey(expression.append(" ELSE ").append(value).append(" END").toString());
    }

    private String reference(String name, String kind, String value, String alias, String prefix) {
        var catalog = registry.allCatalogs().stream()
                .filter(c -> (kind == null || kind.equals("catalog")) && c.logicalName().equals(name))
                .findFirst();
        var document = registry.allDocuments().stream()
                .filter(d -> (kind == null || kind.equals("document")) && d.logicalName().equals(name))
                .findFirst();
        if (catalog.isEmpty() && document.isEmpty()) return value;
        String targetKind = catalog.isPresent() ? "catalog" : "document";
        String table = catalog.isPresent() ? catalog.get().tableName() : document.orElseThrow().tableName();
        Class<?> type = catalog.isPresent() ? catalog.get().javaClass() : document.orElseThrow().javaClass();
        if (!access.canRead(subject, targetKind, name)) return "CAST(NULL AS VARCHAR)";
        ScopeClause visible = scopes.clause(type, subject, AccessMode.READ, alias);
        bindings.putAll(visible.bindings());
        String label = catalog.isPresent()
                ? "COALESCE(NULLIF(TRIM(" + alias + "._description), ''), " + alias + "._code)"
                : alias + "._number";
        // Match PolyRef targets without wrapping the target PK so indexes still serve the lookup;
        // malformed legacy tails fail the UUID-shape check and fall back to raw text without throwing.
        String idMatch;
        if (prefix == null) {
            idMatch = alias + "._id = " + value;
        } else {
            String tail = "SUBSTRING(" + value + ", " + (prefix.length() + 1) + ")";
            String validUuid = "TRANSLATE(LOWER(" + tail
                    + "), '0123456789abcdef', '0000000000000000') = '00000000-0000-0000-0000-000000000000'";
            idMatch = alias + "._id = CASE WHEN " + validUuid + " THEN CAST(" + tail + " AS UUID) END";
        }
        String query = "(SELECT " + label + " FROM " + table + " " + alias + " WHERE " + idMatch
                + visible.and() + ")";
        String fallback = prefix == null ? "CAST(" + value + " AS VARCHAR)"
                : "SUBSTRING(" + value + ", " + (prefix.length() + 1) + ")";
        // A missing/unreadable scoped target has a constant key, just as its masked UI label does.
        return visible.isAll() ? "COALESCE(" + query + ", " + fallback + ")" : query;
    }

    String context(String context) {
        return su.onno.query.Cursor.context(context, bindings, "list-text-key-v2", textCollation);
    }

    String source(String source, String alias) {
        return projections.isEmpty() ? source : "(SELECT sort_row.*, " + String.join(", ", projections)
                + " FROM (SELECT * FROM " + source + ") sort_row) " + alias;
    }

    List<Order> order(List<String> uniqueColumns, boolean descending) {
        List<Order> result = new ArrayList<>(order);
        for (String column : uniqueColumns) {
            if (result.stream().noneMatch(o -> o.column().equals(column))) result.add(new Order(column, descending, column.equals("_id")));
        }
        return result;
    }

    Map<String, String> collations() { return Map.copyOf(collations); }

    void bind(Query query) { bindings.forEach(query::bind); }

    void clean(List<Map<String, Object>> rows) {
        for (var row : rows) for (int i = 0; i < order.size(); i++) row.remove("_onno_sort_" + i);
    }

    private String textKey(String expression) {
        String collation = textCollation();
        String folded = "TRANSLATE((" + expression + ")" + collation
                + ", 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ', 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя')";
        return "REPLACE(REPLACE(LOWER(" + folded + "), 'ё', 'е'), 'ё', 'е')";
    }

    private String textCollation() {
        if (textCollation != null) return textCollation;
        synchronized (TEXT_COLLATIONS) {
            String cached = TEXT_COLLATIONS.get(jdbi);
            if (cached == null) {
                cached = jdbi.withHandle(handle -> {
                    if (SqlDialect.detect(handle.getConnection()) != SqlDialect.POSTGRESQL) return "";
                    boolean icu = handle.createQuery("SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_collation"
                                    + " WHERE collname = 'und-x-icu' AND collnamespace = 'pg_catalog'::regnamespace)")
                            .mapTo(Boolean.class).one();
                    return icu ? " COLLATE pg_catalog.\"und-x-icu\"" : "";
                });
                TEXT_COLLATIONS.put(jdbi, cached);
            }
            textCollation = cached;
        }
        return textCollation;
    }

    private static String literal(String value) { return "'" + value.replace("'", "''") + "'"; }
}
