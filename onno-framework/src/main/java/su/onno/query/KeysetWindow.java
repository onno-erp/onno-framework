package su.onno.query;

import org.jdbi.v3.core.Handle;
import org.jdbi.v3.core.Jdbi;
import org.jdbi.v3.core.argument.Argument;
import org.jdbi.v3.core.mapper.RowMapper;
import org.jdbi.v3.core.statement.Query;

import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Function;

/**
 * Bounded SQL seek windows, also supporting composite natural keys and mixed sort directions.
 * All SQL identifiers/fragments must be trusted metadata. The final ordering tuple must be unique.
 * Visibility predicates must be supplied in SQL, before the limit. No total is queried.
 */
public final class KeysetWindow {
    public static final int DEFAULT_LIMIT = 100;
    public static final int MAX_LIMIT = 500;

    private KeysetWindow() {}

    /**
     * One component of the total ordering; nulls always follow non-null values.
     *
     * @param notNull the column is declared {@code NOT NULL}: the window then orders and seeks on
     *                the bare column (no {@code CASE WHEN … IS NULL} sort key), so a matching
     *                {@code (col, …)} index can serve both the ORDER BY and the seek
     */
    public record Order(String column, boolean descending, boolean notNull) {
        /** A nullable ordering column (NULLS LAST via a {@code CASE} sort key). */
        public Order(String column, boolean descending) {
            this(column, descending, false);
        }

        /** An ordering column the schema declares {@code NOT NULL}. */
        public static Order notNull(String column, boolean descending) {
            return new Order(column, descending, true);
        }
    }

    /** Built ORDER BY, WHERE seek predicate, and parameter bindings shared by forward/backward windows. */
    public record SeekSql(String orderBy, String predicate, List<Object> values, String bindPrefix) {
        public void bind(Query query) {
            if (values == null) return;
            for (int i = 0; i < values.size(); i++) {
                Object value = values.get(i);
                if (value instanceof LocalDateTime || value instanceof OffsetDateTime) {
                    query.bind(bindPrefix + i, (Argument) (index, statement, context) -> statement.setObject(index, value));
                } else if (value != null) {
                    query.bind(bindPrefix + i, value);
                }
            }
        }
    }

    /** A collection response. Mapping preserves its raw SQL continuation boundary. */
    public record Page<T>(List<T> rows, String nextCursor, boolean hasMore) {
        public <R> Page<R> map(Function<T, R> mapper) {
            return new Page<>(rows.stream().map(mapper).toList(), nextCursor, hasMore);
        }
    }

    /**
     * Follow a paged read to its end, for trusted Java callers whose contract is the complete
     * result (a whole tree, every related row, a full process history). Each SQL window stays
     * bounded by {@link #MAX_LIMIT}; the total is not, so request paths should expose the paged
     * variant instead. A repeated cursor fails rather than looping.
     *
     * @param window reads one window for a cursor ({@code null} for the first)
     */
    public static <T> List<T> drain(Function<String, Page<T>> window) {
        List<T> all = new ArrayList<>();
        java.util.Set<String> seen = new java.util.HashSet<>();
        String cursor = null;
        while (true) {
            Page<T> page = window.apply(cursor);
            all.addAll(page.rows());
            if (!page.hasMore() || page.nextCursor() == null) return all;
            if (!seen.add(page.nextCursor())) throw new IllegalStateException("Paged read repeated a cursor");
            cursor = page.nextCursor();
        }
    }

    public static int clampLimit(int limit) {
        return limit <= 0 ? DEFAULT_LIMIT : Math.min(limit, MAX_LIMIT);
    }

    public static Page<Map<String, Object>> fetch(Jdbi jdbi, String source, String projection,
            String where, Consumer<Query> binder, List<Order> order, String token, int limit, String context) {
        return fetch(jdbi, source, projection, where, binder, order, java.util.Map.of(), token, limit, context);
    }

    public static Page<Map<String, Object>> fetch(Jdbi jdbi, String source, String projection,
            String where, Consumer<Query> binder, List<Order> order, Map<String, String> collations,
            String token, int limit, String context) {
        return jdbi.withHandle(h -> fetch(h, source, projection, where, binder, order, collations, token, limit,
                context, TemporalRowMapper.INSTANCE));
    }

    /** Fetch on the caller's handle, allowing authorization and mapping in the same transaction. */
    public static <T> Page<T> fetch(Handle handle, String source, String projection,
            String where, Consumer<Query> binder, List<Order> order, String token, int limit,
            String context, RowMapper<T> mapper) {
        return fetch(handle, source, projection, where, binder, order, java.util.Map.of(), token, limit, context, mapper);
    }

    /** Fetch on the caller's handle with optional per-column {@code COLLATE} clauses for seek binds. */
    public static <T> Page<T> fetch(Handle handle, String source, String projection,
            String where, Consumer<Query> binder, List<Order> order, Map<String, String> collations,
            String token, int limit, String context, RowMapper<T> mapper) {
        if (order.isEmpty()) throw new IllegalArgumentException("A unique ordering is required");
        Map<String, String> safeCollations = collations == null ? java.util.Map.of() : collations;
        int size = clampLimit(limit);
        String identity = safeCollations.isEmpty() ? Cursor.context(context, order)
                : Cursor.context(context, order, safeCollations);
        Cursor.Window cursor = Cursor.decodeWindow(token, identity, order.size());
        if (cursor != null && !validPosition(handle, source, projection, where, binder, order, cursor.values())) cursor = null;
        SeekSql sql = seekSql(order, safeCollations, cursor == null ? null : cursor.values(), false, "kw");
        Query query = handle.createQuery("SELECT " + projection + " FROM " + source
                + " WHERE (" + where + ")" + sql.predicate() + " ORDER BY " + sql.orderBy()
                + " LIMIT :kwLimit").bind("kwLimit", size + 1);
        binder.accept(query);
        sql.bind(query);
        record Positioned<T>(T row, List<Object> values) {}
        List<Positioned<T>> fetched = query.map((rs, ctx) -> {
            List<Object> values = new ArrayList<>();
            for (Order key : order) {
                String col = key.column();
                int index = rs.findColumn(col.substring(col.lastIndexOf('.') + 1));
                Class<?> type = TemporalRowMapper.timestampType(rs.getMetaData(), index);
                values.add(type == null ? rs.getObject(index) : rs.getObject(index, type));
            }
            return new Positioned<>(mapper.map(rs, ctx), values);
        }).list();
        boolean more = fetched.size() > size;
        if (more) fetched.removeLast(); // only the SQL look-ahead row, never an in-memory page slice
        List<T> rows = fetched.stream().map(Positioned::row).toList();
        String next = more ? Cursor.encodeWindow(identity, fetched.getLast().values()) : null;
        return new Page<>(rows, next, more);
    }

    /** Validate against JDBC metadata before binding a client position to a comparison. */
    public static boolean validPosition(Handle handle, String source, String projection, String where,
            Consumer<Query> binder, List<Order> order, List<Object> values) {
        if (values.size() != order.size()) return false;
        Query query = handle.createQuery("SELECT " + projection + " FROM " + source + " WHERE (" + where + ") AND 1=0");
        binder.accept(query);
        return query.scanResultSet((supplier, context) -> {
            try (context) {
                var metadata = supplier.get().getMetaData();
                for (int i = 0; i < order.size(); i++) {
                    String name = order.get(i).column(); name = name.substring(name.lastIndexOf('.') + 1);
                    int column = 0;
                    for (int c = 1; c <= metadata.getColumnCount(); c++) {
                        if (metadata.getColumnLabel(c).equalsIgnoreCase(name)) { column = c; break; }
                    }
                    if (column == 0) throw new IllegalArgumentException("Sort column not projected: " + name);
                    Object value = values.get(i);
                    if (value == null) {
                        if (metadata.isNullable(column) == java.sql.ResultSetMetaData.columnNoNulls) return false;
                        continue;
                    }
                    int type = metadata.getColumnType(column);
                    boolean matches = switch (type) {
                        case java.sql.Types.BIGINT, java.sql.Types.INTEGER, java.sql.Types.SMALLINT,
                             java.sql.Types.TINYINT, java.sql.Types.NUMERIC, java.sql.Types.DECIMAL,
                             java.sql.Types.REAL, java.sql.Types.FLOAT, java.sql.Types.DOUBLE -> value instanceof Number;
                        case java.sql.Types.DATE -> value instanceof java.sql.Date || value instanceof java.time.LocalDate;
                        case java.sql.Types.TIMESTAMP, java.sql.Types.TIMESTAMP_WITH_TIMEZONE -> {
                            Class<?> timestampType = TemporalRowMapper.timestampType(metadata, column);
                            yield value instanceof java.sql.Timestamp || timestampType.isInstance(value);
                        }
                        case java.sql.Types.TIME, java.sql.Types.TIME_WITH_TIMEZONE ->
                                value instanceof java.sql.Time || value instanceof java.time.LocalTime;
                        case java.sql.Types.BOOLEAN, java.sql.Types.BIT -> value instanceof Boolean;
                        default -> "uuid".equalsIgnoreCase(metadata.getColumnTypeName(column))
                                || "java.util.UUID".equals(metadata.getColumnClassName(column))
                                ? value instanceof java.util.UUID : value instanceof String;
                    };
                    if (!matches) return false;
                }
                return true;
            }
        });
    }

    /** Build ORDER BY and seek predicate for forward or backward keyset reads. */
    public static SeekSql seekSql(List<Order> order, Map<String, String> collations, List<Object> position,
                                  boolean before, String bindPrefix) {
        Map<String, String> safeCollations = collations == null ? java.util.Map.of() : collations;
        List<String> ordering = new ArrayList<>();
        List<String> alternatives = new ArrayList<>();
        List<String> prefix = new ArrayList<>();
        for (int i = 0; i < order.size(); i++) {
            Order key = order.get(i);
            String col = key.column();
            if (!key.notNull()) ordering.add("CASE WHEN " + col + " IS NULL THEN 1 ELSE 0 END " + (before ? "DESC" : "ASC"));
            ordering.add(col + (key.descending() != before ? " DESC" : " ASC"));
            if (position == null) continue;
            Object value = position.get(i);
            String collation = safeCollations.getOrDefault(col, "");
            String bound = ":" + bindPrefix + i + collation;
            if (value == null) {
                if (before) alternatives.add("(" + String.join(" AND ", append(prefix, col + " IS NOT NULL")) + ")");
                prefix.add(col + " IS NULL");
            } else {
                String compare = col + (key.descending() != before ? " < " : " > ") + bound;
                String after = !before && !key.notNull() ? "(" + col + " IS NULL OR " + compare + ")" : compare;
                alternatives.add("(" + String.join(" AND ", append(prefix, after)) + ")");
                prefix.add(col + " = " + bound);
            }
        }
        String predicate = "";
        if (position != null) {
            String comparison = rowValueSeek(order, safeCollations, position)
                    ? rowValue(order, before, bindPrefix)
                    : alternatives.isEmpty() ? "1 = 0" : String.join(" OR ", alternatives);
            predicate = " AND (" + comparison + ")";
        }
        return new SeekSql(String.join(", ", ordering), predicate, position, bindPrefix);
    }

    /**
     * Whether the seek can be one row-value comparison {@code (a, b) < (:kw0, :kw1)}: every column
     * NOT NULL and sorted the same way. That shape is what a composite index range-scans; the
     * equivalent OR expansion usually is not.
     */
    private static boolean rowValueSeek(List<Order> order, Map<String, String> collations, List<Object> values) {
        if (order.size() < 2) return false;
        boolean descending = order.getFirst().descending();
        for (int i = 0; i < order.size(); i++) {
            Order key = order.get(i);
            if (!key.notNull() || !collations.getOrDefault(key.column(), "").isEmpty()
                    || key.descending() != descending || values.get(i) == null) return false;
        }
        return true;
    }

    private static String rowValue(List<Order> order, boolean before, String bindPrefix) {
        List<String> columns = new ArrayList<>();
        List<String> binds = new ArrayList<>();
        for (int i = 0; i < order.size(); i++) {
            columns.add(order.get(i).column());
            binds.add(":" + bindPrefix + i);
        }
        return "(" + String.join(", ", columns) + ")" + (order.getFirst().descending() != before ? " < " : " > ")
                + "(" + String.join(", ", binds) + ")";
    }

    private static List<String> append(List<String> prefix, String value) {
        List<String> result = new ArrayList<>(prefix);
        result.add(value);
        return result;
    }
}
