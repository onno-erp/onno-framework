package su.onno.service;

import su.onno.query.TemporalRowMapper;

import su.onno.metadata.AttributeDescriptor;

import org.jdbi.v3.core.Jdbi;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.regex.Pattern;

/**
 * Builds the grouped-aggregate SQL behind the chart/stat/sparkline/gauge widgets (#199): a
 * {@code GROUP BY groupBy[, seriesBy]} computing one (or, for a dual-axis combo, two) aggregate
 * values per bucket, so a chart ships O(buckets) rows instead of the whole table. Date bucketing
 * maps to {@code DATE_TRUNC} (supported by both H2 and PostgreSQL).
 *
 * <p>Injection safety follows {@link Aggregates}: every referenced column must be one of the
 * entity's known columns (or the small system allowlist) and match a strict identifier pattern;
 * values are always bound parameters. An unknown group/series/date column is an error — silently
 * grouping by nothing would draw a <em>wrong</em> chart.</p>
 */
public final class AggregateBuckets {

    private AggregateBuckets() {}

    private static final Logger log = LoggerFactory.getLogger(AggregateBuckets.class);

    /**
     * System columns a widget may group/window on even though they aren't business attributes —
     * per entity kind, because allowlisting a column the kind's table doesn't have (a catalog
     * has no {@code _date}) would pass validation and then blow up in SQL.
     */
    public static final Set<String> CATALOG_SYSTEM_COLUMNS = Set.of("_code", "_description");
    static final Set<String> HIERARCHICAL_CATALOG_SYSTEM_COLUMNS = Set.of("_code", "_description", "_is_folder");
    public static final Set<String> DOCUMENT_SYSTEM_COLUMNS = Set.of("_number", "_date", "_posted");

    private static final Pattern IDENTIFIER = Pattern.compile("^_?[a-z][a-z0-9_]*$");
    private static final Set<String> DATE_UNITS = Set.of("minute", "hour", "day", "week", "month");

    /** More x buckets than this is unreadable anyway; the query is capped and the rest dropped. */
    public static final int MAX_BUCKETS = 1000;

    /**
     * The widget's aggregate request, straight from the query string. {@code metric}/{@code field}
     * are the primary measure ({@link Aggregates} semantics); {@code metric2}/{@code field2}
     * add the optional secondary measure of a combo chart. {@code groupBy} is the x-axis column
     * (blank → one grand-total bucket, the gauge/metric case); {@code groupByDate} buckets a
     * timestamp column by unit. {@code dateField}+{@code from}/{@code to} window the rows to the
     * dashboard's shared time range before aggregating. {@code where} is the structured
     * {@link Where} JSON the typed client sends. {@code largestFirst} orders the buckets by value
     * instead of by key, so the cap keeps the largest groups; date periods are then not zero-filled. It is nullable
     * because the web layer binds this record from query parameters, where it is usually absent.
     */
    public record Request(String metric, String field, String metric2, String field2,
                          String groupBy, String groupByDate, String seriesBy,
                          String where, String dateField, String from, String to, Boolean largestFirst) {

        /** Buckets in key order. */
        public Request(String metric, String field, String metric2, String field2,
                       String groupBy, String groupByDate, String seriesBy,
                       String where, String dateField, String from, String to) {
            this(metric, field, metric2, field2, groupBy, groupByDate, seriesBy, where, dateField, from, to, null);
        }

        public boolean orderedByValue() {
            return Boolean.TRUE.equals(largestFirst);
        }

        public boolean grouped() {
            return groupBy != null && !groupBy.isBlank();
        }

        public boolean hasSeries() {
            return seriesBy != null && !seriesBy.isBlank();
        }

        public boolean hasSecondary() {
            return metric2 != null && !metric2.isBlank();
        }

        public boolean windowed() {
            return dateField != null && !dateField.isBlank()
                    && ((from != null && !from.isBlank()) || (to != null && !to.isBlank()));
        }

        public boolean dateBucketed() {
            return grouped() && groupByDate != null && !groupByDate.isBlank();
        }
    }

    /** The rendered statement plus its bound parameters (the widget filter's bindings included). */
    public record Query(String sql, Map<String, Object> bindings) {}

    /**
     * Render the bucket query. Result columns: {@code _bucket} (absent when un-grouped),
     * {@code _series} (only with {@code seriesBy}), {@code _value}, and {@code _value2} (only for
     * a combo). Ordered by bucket so date buckets come back chronological
     * (by value with {@code largestFirst}), capped at
     * {@link #MAX_BUCKETS}{@code + 1} rows so the caller can detect truncation.
     *
     * @throws IllegalArgumentException on an unknown metric/column or date unit
     */
    public static Query build(Request r, String table, Set<String> columns, SqlPredicate filter) {
        return build(r, Source.entity(table), columns, filter);
    }

    /**
     * Where the aggregated rows come from: the table, the condition every live row meets, and how
     * a measured column reads (a catalog/document column as is; an accumulation register's
     * resource signed by movement type, so receipts add and expenses subtract).
     */
    public record Source(String table, String liveRows, Function<String, String> measureValue) {
        /** A catalog or document table: rows not marked for deletion, columns measured as stored. */
        public static Source entity(String table) {
            return new Source(table, "_deletion_mark = false", Function.identity());
        }
    }

    /** As {@link #build(Request, String, Set, SqlPredicate)} over any {@link Source}. */
    public static Query build(Request r, Source source, Set<String> columns, SqlPredicate filter) {
        String table = source.table();
        Map<String, Object> bindings = new LinkedHashMap<>(filter.bindings());

        StringBuilder select = new StringBuilder("SELECT ");
        String groupExpr = null;
        if (r.grouped()) {
            groupExpr = groupExpression(r.groupBy(), r.groupByDate(), columns);
            select.append(groupExpr).append(" AS _bucket, ");
        }
        if (r.hasSeries()) {
            select.append(requireColumn(r.seriesBy(), columns, "seriesBy")).append(" AS _series, ");
        }
        select.append(Aggregates.expression(r.metric(), r.field(), columns, source.measureValue()))
                .append(" AS _value");
        if (r.hasSecondary()) {
            select.append(", ").append(Aggregates.expression(r.metric2(), r.field2(), columns, source.measureValue()))
                    .append(" AS _value2");
        }

        StringBuilder sql = new StringBuilder(select)
                .append(" FROM ").append(table)
                .append(" WHERE ").append(source.liveRows());
        appendWindow(sql, bindings, r, columns);
        if (!filter.isEmpty()) {
            sql.append(" AND (").append(filter.sql()).append(")");
        }
        if (r.grouped()) {
            sql.append(" GROUP BY ").append(groupExpr);
            if (r.hasSeries()) sql.append(", ").append(requireColumn(r.seriesBy(), columns, "seriesBy"));
            sql.append(r.orderedByValue() ? " ORDER BY _value DESC NULLS LAST, 1" : " ORDER BY 1");
            sql.append(" LIMIT ").append(MAX_BUCKETS + 1);
        }
        return new Query(sql.toString(), bindings);
    }

    /**
     * The companion span query — {@code MIN}/{@code MAX} of the window column over the same
     * filtered, windowed row set — so the client can auto-size the date granularity without ever
     * fetching rows. Result columns: {@code _min}, {@code _max}.
     */
    public static Query span(Request r, String table, Set<String> columns, SqlPredicate filter) {
        return span(r, Source.entity(table), columns, filter);
    }

    /** As {@link #span(Request, String, Set, SqlPredicate)} over any {@link Source}. */
    public static Query span(Request r, Source source, Set<String> columns, SqlPredicate filter) {
        String table = source.table();
        String col = requireColumn(r.dateField(), columns, "dateField");
        Map<String, Object> bindings = new LinkedHashMap<>(filter.bindings());
        StringBuilder sql = new StringBuilder("SELECT MIN(").append(col).append(") AS _min, MAX(")
                .append(col).append(") AS _max FROM ").append(table)
                .append(" WHERE ").append(source.liveRows());
        appendWindow(sql, bindings, r, columns);
        if (!filter.isEmpty()) {
            sql.append(" AND (").append(filter.sql()).append(")");
        }
        return new Query(sql.toString(), bindings);
    }

    /**
     * Execute the request and shape the response the widget client consumes:
     * {@code {buckets: [{key, label?, series?, seriesLabel?, value, value2?}], truncated,
     * span?: {min, max}}}. Bucket/series values that are enum or {@code Ref} UUIDs get a
     * {@code label}/{@code seriesLabel} resolved the same way list rows do, so a "by status" pie
     * shows names, not UUIDs. {@code span} (present when {@code dateField} is set and any rows
     * match) is the MIN/MAX of the window column over the same filtered set — what the client
     * sizes date granularity from without ever fetching rows.
     */
    static Map<String, Object> run(Jdbi jdbi, RefResolver refResolver, List<AttributeDescriptor> attributes,
                                   String table, Set<String> columns, Set<String> uuidColumns, Request r,
                                   ScopeClause scope, su.onno.access.AccessSubject subject, Function<String, String> columnResolver,
                                   SqlPredicate where) {
        // The viewer's record scope is ANDed in before GROUP BY / aggregation, so buckets, totals and
        // the span only ever reflect rows the viewer may read.
        SqlPredicate wf = scope.andInto(where == null ? SqlPredicate.NONE : where);
        return run(jdbi, refResolver, attributes, Source.entity(table), columns, r, wf, subject);
    }

    /**
     * Execute {@code r} over {@code source}, restricted by {@code predicate} (the viewer's record
     * scope and the request's {@code where}, already compiled and ANDed). Column names in {@code r}
     * are storage columns. Same envelope as the entity overload.
     */
    static Map<String, Object> run(Jdbi jdbi, RefResolver refResolver, List<AttributeDescriptor> attributes,
                                   Source source, Set<String> columns, Request r,
                                   SqlPredicate predicate, su.onno.access.AccessSubject subject) {
        String table = source.table();
        SqlPredicate wf = predicate;
        Query q = build(r, source, columns, wf);
        List<Map<String, Object>> rows = jdbi.withHandle(h -> {
            var query = h.createQuery(q.sql());
            SqlBind.values(query, q.bindings());
            return query.map(TemporalRowMapper.INSTANCE).list();
        });
        boolean truncated = rows.size() > MAX_BUCKETS;
        if (truncated) {
            log.warn("Widget aggregate over {} produced more than {} buckets; result truncated. "
                    + "Group by a coarser column or date unit.", table, MAX_BUCKETS);
            rows.removeLast();
        }
        // Zero-fill a date-bucketed axis (#246): a plain GROUP BY only emits periods that have
        // rows, so empty days/weeks vanish and gaps read as missing rather than 0. Densify here
        // in Java (generate_series isn't portable to H2) over the request window; a spine wider
        // than MAX_BUCKETS truncates like an oversized GROUP BY would. Skipped when the query
        // itself already truncated — the tail periods are unknown.
        if (!truncated && r.dateBucketed() && !r.orderedByValue()) {
            FillResult filled = zeroFill(rows, r);
            rows = filled.rows();
            truncated = filled.truncated();
        }

        String groupCol = r.grouped() ? r.groupBy().toLowerCase() : null;
        String seriesCol = r.hasSeries() ? r.seriesBy().toLowerCase() : null;
        List<Map<String, Object>> labelRows = List.of();
        if (groupCol != null || seriesCol != null) {
            labelRows = new ArrayList<>();
            for (Map<String, Object> row : rows) {
                Map<String, Object> lr = new LinkedHashMap<>();
                if (groupCol != null) lr.put(groupCol, row.get("_bucket"));
                if (seriesCol != null) lr.put(seriesCol, row.get("_series"));
                labelRows.add(lr);
            }
            refResolver.resolveAttributes(labelRows, attributes, subject);
        }

        List<Map<String, Object>> buckets = new ArrayList<>();
        for (int i = 0; i < rows.size(); i++) {
            Map<String, Object> row = rows.get(i);
            Map<String, Object> b = new LinkedHashMap<>();
            if (groupCol != null) {
                // A ref bucket the viewer may not read keeps its masked label but not the target's id.
                boolean restricted = Boolean.TRUE.equals(labelRows.get(i).get(groupCol + "_restricted"));
                b.put("key", restricted ? null : jsonValue(row.get("_bucket")));
                Object display = labelRows.get(i).get(groupCol + "_display");
                if (display != null) b.put("label", String.valueOf(display));
            }
            if (seriesCol != null) {
                boolean restricted = Boolean.TRUE.equals(labelRows.get(i).get(seriesCol + "_restricted"));
                b.put("series", restricted ? null : jsonValue(row.get("_series")));
                Object display = labelRows.get(i).get(seriesCol + "_display");
                if (display != null) b.put("seriesLabel", String.valueOf(display));
            }
            b.put("value", row.get("_value"));
            if (r.hasSecondary()) b.put("value2", row.get("_value2"));
            buckets.add(b);
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("buckets", buckets);
        out.put("truncated", truncated);
        if (r.dateField() != null && !r.dateField().isBlank()) {
            Query sq = span(r, source, columns, wf);
            Map<String, Object> span = jdbi.withHandle(h -> {
                var query = h.createQuery(sq.sql());
                SqlBind.values(query, sq.bindings());
                return query.map(TemporalRowMapper.INSTANCE).one();
            });
            if (span.get("_min") != null) {
                out.put("span", Map.of("min", jsonValue(span.get("_min")),
                        "max", jsonValue(span.get("_max"))));
            }
        }
        return out;
    }

    private record FillResult(List<Map<String, Object>> rows, boolean truncated) {}

    /**
     * Densify date buckets: walk the period spine from the window's {@code from} (or the first
     * bucket present) to {@code to} exclusive (or the last bucket present) and emit a
     * {@code {_bucket, _value: 0}} filler row for every period with no data. Existing rows —
     * including several per period when series-split — pass through in place, so the merged list
     * stays chronological. A spine longer than {@link #MAX_BUCKETS} periods stops there and flags
     * truncation. Unparseable window bounds skip the fill rather than failing the widget.
     */
    private static FillResult zeroFill(List<Map<String, Object>> rows, Request r) {
        String unit = r.groupByDate().toLowerCase();
        // Group the existing rows by their (normalized) bucket start, keeping bucket order.
        Map<java.time.LocalDateTime, List<Map<String, Object>>> byPeriod = new LinkedHashMap<>();
        List<Map<String, Object>> nullBuckets = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            java.time.LocalDateTime bucket = toLocalDateTime(row.get("_bucket"));
            if (bucket == null) {
                nullBuckets.add(row); // rows whose date column is NULL keep their own bucket
            } else {
                // Key on the Java-side truncation so a DB whose week anchor differs from ISO
                // Monday still lands its buckets on the spine instead of duplicating periods.
                byPeriod.computeIfAbsent(truncate(bucket, unit), k -> new ArrayList<>()).add(row);
            }
        }

        java.time.LocalDateTime from = parseBound(r.from());
        java.time.LocalDateTime to = parseBound(r.to());
        if (byPeriod.isEmpty() && (from == null || to == null)) {
            return new FillResult(rows, false); // nothing present and no bounded window → no spine
        }
        java.time.LocalDateTime start = from != null
                ? truncate(from, unit)
                : byPeriod.keySet().stream().min(java.time.LocalDateTime::compareTo).orElseThrow();
        // The window's `to` is exclusive (the SQL filters `< to`); with no `to`, walk to the last
        // bucket present (inclusive — model it as an exclusive bound one instant past it).
        java.time.LocalDateTime endExclusive = to != null
                ? to
                : byPeriod.keySet().stream().max(java.time.LocalDateTime::compareTo).orElseThrow().plusNanos(1);
        if (!start.isBefore(endExclusive)) {
            return new FillResult(rows, false);
        }

        List<Map<String, Object>> merged = new ArrayList<>(nullBuckets);
        boolean truncated = false;
        int periods = 0;
        for (java.time.LocalDateTime p = start; p.isBefore(endExclusive); p = next(p, unit)) {
            if (++periods > MAX_BUCKETS) {
                truncated = true;
                log.warn("Zero-filling the {} axis would exceed {} buckets; result truncated. "
                        + "Narrow the window or use a coarser date unit.", unit, MAX_BUCKETS);
                break;
            }
            List<Map<String, Object>> present = byPeriod.get(p);
            if (present != null) {
                merged.addAll(present);
            } else {
                Map<String, Object> filler = new LinkedHashMap<>();
                filler.put("_bucket", p);
                filler.put("_value", 0);
                merged.add(filler);
            }
        }
        return new FillResult(merged, truncated);
    }

    /** The window bound as a local timestamp, or null (absent or unparseable → no fill from it). */
    private static java.time.LocalDateTime parseBound(String v) {
        if (v == null || v.isBlank()) return null;
        try {
            return java.time.LocalDateTime.parse(v);
        } catch (java.time.format.DateTimeParseException e) {
            try {
                return java.time.LocalDate.parse(v).atStartOfDay();
            } catch (java.time.format.DateTimeParseException e2) {
                return null;
            }
        }
    }

    /** A DB bucket value normalized to the LocalDateTime the spine walks in. */
    private static java.time.LocalDateTime toLocalDateTime(Object v) {
        if (v instanceof java.time.LocalDateTime ldt) return ldt;
        if (v instanceof java.sql.Timestamp ts) return ts.toLocalDateTime();
        if (v instanceof java.time.OffsetDateTime odt) return odt.toLocalDateTime();
        if (v instanceof java.time.LocalDate ld) return ld.atStartOfDay();
        return null;
    }

    /** Java-side DATE_TRUNC: the start of {@code dt}'s period, matching the SQL bucketing. */
    private static java.time.LocalDateTime truncate(java.time.LocalDateTime dt, String unit) {
        return switch (unit) {
            case "minute" -> dt.truncatedTo(java.time.temporal.ChronoUnit.MINUTES);
            case "hour" -> dt.truncatedTo(java.time.temporal.ChronoUnit.HOURS);
            case "day" -> dt.toLocalDate().atStartOfDay();
            // ISO week (Monday start) — how H2 and PostgreSQL both anchor DATE_TRUNC('week').
            case "week" -> dt.toLocalDate()
                    .with(java.time.temporal.TemporalAdjusters.previousOrSame(java.time.DayOfWeek.MONDAY))
                    .atStartOfDay();
            case "month" -> dt.toLocalDate().withDayOfMonth(1).atStartOfDay();
            default -> throw new IllegalArgumentException("Unknown groupByDate unit: " + unit);
        };
    }

    /** The start of the period after {@code p}. */
    private static java.time.LocalDateTime next(java.time.LocalDateTime p, String unit) {
        return switch (unit) {
            case "minute" -> p.plusMinutes(1);
            case "hour" -> p.plusHours(1);
            case "day" -> p.plusDays(1);
            case "week" -> p.plusWeeks(1);
            case "month" -> p.plusMonths(1);
            default -> throw new IllegalArgumentException("Unknown groupByDate unit: " + unit);
        };
    }

    /** Timestamps → ISO strings, UUIDs → strings; JSON-native scalars pass through. */
    private static Object jsonValue(Object v) {
        if (v == null || v instanceof Boolean || v instanceof Number || v instanceof String) return v;
        return String.valueOf(EntityQuerySupport.canonicalTemporal(v));
    }

    private static void appendWindow(StringBuilder sql, Map<String, Object> bindings,
                                     Request r, Set<String> columns) {
        if (!r.windowed()) return;
        String col = requireColumn(r.dateField(), columns, "dateField");
        if (r.from() != null && !r.from().isBlank()) {
            sql.append(" AND ").append(col).append(" >= CAST(:_window_from AS TIMESTAMP)");
            bindings.put("_window_from", r.from());
        }
        if (r.to() != null && !r.to().isBlank()) {
            sql.append(" AND ").append(col).append(" < CAST(:_window_to AS TIMESTAMP)");
            bindings.put("_window_to", r.to());
        }
    }

    private static String groupExpression(String groupBy, String groupByDate, Set<String> columns) {
        String col = requireColumn(groupBy, columns, "groupBy");
        if (groupByDate == null || groupByDate.isBlank()) {
            return col;
        }
        String unit = groupByDate.toLowerCase();
        if (!DATE_UNITS.contains(unit)) {
            throw new IllegalArgumentException("Unknown groupByDate unit: " + groupByDate);
        }
        return "DATE_TRUNC('" + unit + "', " + col + ")";
    }

    private static String requireColumn(String name, Set<String> columns, String what) {
        if (name == null || name.isBlank()) {
            throw new IllegalArgumentException(what + " is required");
        }
        String col = name.toLowerCase();
        if (!IDENTIFIER.matcher(col).matches() || !columns.contains(col)) {
            throw new IllegalArgumentException("Unknown " + what + " column: " + name);
        }
        return col;
    }
}
