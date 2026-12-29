package su.onno.posting;

import su.onno.error.FrameworkException;
import su.onno.error.InsufficientBalanceException;
import su.onno.metadata.AccumulationRegisterDescriptor;
import su.onno.metadata.AttributeDescriptor;
import su.onno.model.AccumulationRecord;
import su.onno.model.AccumulationType;
import su.onno.model.MovementType;
import su.onno.query.SqlRenderer;
import su.onno.repository.EnumerationPersistence;
import su.onno.schema.SqlDialect;
import su.onno.types.Ref;
import su.onno.types.PolyRef;

import org.jdbi.v3.core.Handle;
import org.jdbi.v3.core.Jdbi;

import java.lang.reflect.Field;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDateTime;
import java.util.*;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.stream.Collectors;

public class RegisterPersistence<T extends AccumulationRecord> {

    private final Jdbi jdbi;
    private final AccumulationRegisterDescriptor descriptor;
    private final ThreadLocal<Handle> boundHandle = new ThreadLocal<>();

    public RegisterPersistence(Jdbi jdbi, AccumulationRegisterDescriptor descriptor) {
        this.jdbi = jdbi;
        this.descriptor = descriptor;
    }

    public void insertRecords(Handle handle, List<T> records, UUID documentRef, LocalDateTime period) {
        StringBuilder cols = new StringBuilder("_id, _period, _active, _document_ref, _movement_type");
        StringBuilder vals = new StringBuilder(":id, :period, :active, :documentRef, :movementType");

        for (AttributeDescriptor dim : descriptor.dimensions()) {
            cols.append(", ").append(dim.columnName());
            vals.append(", :").append(dim.fieldName());
        }
        for (AttributeDescriptor res : descriptor.resources()) {
            cols.append(", ").append(res.columnName());
            vals.append(", :").append(res.fieldName());
        }

        String sql = "INSERT INTO " + descriptor.tableName() +
                " (" + cols + ") VALUES (" + vals + ")";

        if (records.isEmpty()) return;
        try (var batch = handle.prepareBatch(sql)) {
            for (T record : records) {
                record.setId(UUID.randomUUID());
                record.setDocumentRef(documentRef);
                record.setPeriod(period);
                record.setActive(true);

                batch.bind("id", record.getId())
                        .bind("period", record.getPeriod())
                        .bind("active", record.isActive())
                        .bind("documentRef", record.getDocumentRef())
                        .bind("movementType", record.getMovementType().name());
                bindFields(batch, record, descriptor.dimensions());
                bindFields(batch, record, descriptor.resources());
                batch.add();
            }
            batch.execute();
        }
    }

    public void deactivateRecords(Handle handle, UUID documentRef) {
        deactivateRecords(handle, List.of(documentRef));
    }

    void deactivateRecords(Handle handle, Collection<UUID> documentRefs) {
        String sql = "UPDATE " + descriptor.tableName() +
                " SET _active = FALSE WHERE _document_ref IN (<refs>) AND _active = TRUE";
        handle.createUpdate(sql).bindList("refs", List.copyOf(documentRefs)).execute();
    }

    /**
     * Adds {@code records} to the totals: one atomic insert-or-increment per dimension tuple, in the
     * order every posting operation uses (see {@link TotalsChanges}).
     */
    public void updateTotals(Handle handle, List<T> records) {
        TotalsChanges changes = new TotalsChanges();
        changes.addMovements(this, records);
        changes.write(handle, true);
    }

    /** Subtracts the active movements of a document from the totals. */
    public void reverseTotals(Handle handle, UUID documentRef) {
        TotalsChanges changes = new TotalsChanges();
        collectReversal(handle, List.of(documentRef), changes);
        changes.write(handle, false);
    }

    /**
     * Adds the reversal of the documents' active movements to {@code changes} without writing it.
     *
     * @return whether the documents have active movements here; always {@code false} for a register
     *         that keeps no totals
     */
    boolean collectReversal(Handle handle, Collection<UUID> documentRefs, TotalsChanges changes) {
        if (!keepsTotals()) return false;
        boolean found = false;
        for (Map<String, Object> row : activeRows(handle, documentRefs)) {
            found = true;
            boolean receipt = MovementType.valueOf((String) row.get("_movement_type")) == MovementType.RECEIPT;
            List<Object> key = new ArrayList<>();
            for (AttributeDescriptor dim : descriptor.dimensions()) key.add(row.get(dim.columnName()));
            BigDecimal[] amounts = new BigDecimal[descriptor.resources().size()];
            for (int i = 0; i < amounts.length; i++) {
                BigDecimal value = toBigDecimal(row.get(descriptor.resources().get(i).columnName()));
                amounts[i] = receipt ? value.negate() : value;
            }
            changes.add(this, new StoredKey(descriptor.dimensions(), key), amounts);
        }
        return found;
    }

    private List<Map<String, Object>> activeRows(Handle handle, Collection<UUID> documentRefs) {
        return handle.createQuery("SELECT * FROM " + descriptor.tableName() +
                        " WHERE _document_ref IN (<refs>) AND _active = TRUE")
                .bindList("refs", List.copyOf(documentRefs))
                .mapToMap()
                .list();
    }

    boolean keepsTotals() {
        return descriptor.accumulationType() == AccumulationType.BALANCE;
    }

    StoredKey totalsKey(T record) {
        List<Object> values = new ArrayList<>();
        for (AttributeDescriptor dim : descriptor.dimensions()) values.add(toStoredValue(fieldValue(record, dim)));
        return new StoredKey(descriptor.dimensions(), values);
    }

    /** What the movement adds to each total, rounded as the columns round it: totals must equal the stored rows. */
    BigDecimal[] signedResources(T record) {
        BigDecimal[] amounts = noResources();
        for (int i = 0; i < amounts.length; i++) {
            AttributeDescriptor res = descriptor.resources().get(i);
            Object value = fieldValue(record, res);
            if (value == null) continue;
            BigDecimal amount = (BigDecimal) value;
            if (res.javaType() == BigDecimal.class) amount = amount.setScale(res.scale(), RoundingMode.HALF_UP);
            amounts[i] = record.getMovementType() == MovementType.RECEIPT ? amount : amount.negate();
        }
        return amounts;
    }

    BigDecimal[] noResources() {
        BigDecimal[] amounts = new BigDecimal[descriptor.resources().size()];
        Arrays.fill(amounts, BigDecimal.ZERO);
        return amounts;
    }

    /** Writes sorted changes as one batch: a single round trip that locks the rows in that order. */
    void changeTotals(Handle handle, SortedMap<StoredKey, BigDecimal[]> rows, boolean insertMissing) {
        if (rows.isEmpty()) return;
        List<String> keyBinds = binds("k", descriptor.dimensions().size());
        List<String> amountBinds = binds("a", descriptor.resources().size());
        String sql;
        if (insertMissing) {
            // A SELECT-then-INSERT/UPDATE pair would let two concurrent posts to the same new
            // dimension key both take the INSERT branch and collide on the totals primary key.
            List<String> values = new ArrayList<>(keyBinds);
            values.addAll(amountBinds);
            sql = SqlDialect.detect(handle.getConnection()).upsertIncrement(descriptor.totalsTableName(),
                    dimensionColumns(), resourceColumns(), values);
        } else {
            List<String> sets = new ArrayList<>();
            for (int i = 0; i < amountBinds.size(); i++) {
                String column = resourceColumns().get(i);
                sets.add(column + " = " + column + " + " + amountBinds.get(i));
            }
            List<String> where = new ArrayList<>();
            for (int i = 0; i < keyBinds.size(); i++) {
                where.add(dimensionColumns().get(i) + " = " + keyBinds.get(i));
            }
            sql = "UPDATE " + descriptor.totalsTableName() + " SET " + String.join(", ", sets)
                    + " WHERE " + String.join(" AND ", where);
        }
        try (var batch = handle.prepareBatch(sql)) {
            rows.forEach((key, amounts) -> {
                for (int i = 0; i < keyBinds.size(); i++) batch.bind("k" + i, key.values().get(i));
                for (int i = 0; i < amounts.length; i++) batch.bind("a" + i, amounts[i]);
                batch.add();
            });
            batch.execute();
        }
    }

    /** Rejects the operation when a balance the document's movements touch is negative and must not be. */
    void requireNonNegative(Handle handle, UUID documentRef) {
        String dimensions = String.join(", ", dimensionColumns());
        String touched = descriptor.dimensions().isEmpty() ? "" : " AND " + rowKey() + " IN (SELECT " + dimensions
                + " FROM " + descriptor.tableName() + " WHERE _document_ref = :documentId AND _active = TRUE)";
        findNegative(handle, touched, query -> {
            if (!touched.isEmpty()) query.bind("documentId", documentRef);
        }).ifPresent(failure -> {
            throw failure;
        });
    }

    /** The refusal for one of the given totals rows that is negative and must not be. */
    Optional<InsufficientBalanceException> findNegative(Handle handle, Collection<StoredKey> keys) {
        List<StoredKey> rows = List.copyOf(keys);
        for (int from = 0; from < rows.size(); from += 500) {
            List<StoredKey> chunk = rows.subList(from, Math.min(rows.size(), from + 500));
            String tuples = java.util.stream.IntStream.range(0, chunk.size())
                    .mapToObj(row -> "(" + String.join(", ", binds("k" + row + "_", descriptor.dimensions().size())) + ")")
                    .collect(Collectors.joining(", "));
            var negative = findNegative(handle, " AND " + rowKey() + " IN (" + tuples + ")", query -> {
                for (int row = 0; row < chunk.size(); row++) {
                    List<Object> values = chunk.get(row).values();
                    for (int i = 0; i < values.size(); i++) query.bind("k" + row + "_" + i, values.get(i));
                }
            });
            if (negative.isPresent()) return negative;
        }
        return Optional.empty();
    }

    private String rowKey() {
        String columns = String.join(", ", dimensionColumns());
        return descriptor.dimensions().size() == 1 ? columns : "(" + columns + ")";
    }

    private Optional<InsufficientBalanceException> findNegative(
            Handle handle, String touched, Consumer<org.jdbi.v3.core.statement.Query> binder) {
        if (!keepsTotals() || descriptor.allowNegative() || descriptor.resources().isEmpty()) return Optional.empty();
        var query = handle.createQuery("SELECT * FROM " + descriptor.totalsTableName() + " WHERE ("
                + String.join(" OR ", resourceColumns().stream().map(column -> column + " < 0").toList())
                + ")" + touched);
        binder.accept(query);
        List<Map<String, Object>> rows = query.mapToMap().list();
        for (AttributeDescriptor res : descriptor.resources()) {
            for (Map<String, Object> row : rows) {
                BigDecimal total = toBigDecimal(row.get(res.columnName()));
                if (total.signum() >= 0) continue;
                Map<String, Object> dimensions = new LinkedHashMap<>();
                for (AttributeDescriptor dimension : descriptor.dimensions()) {
                    dimensions.put(dimension.fieldName(), row.get(dimension.columnName()));
                }
                return Optional.of(new InsufficientBalanceException(
                        "Insufficient " + res.displayName().toLowerCase() +
                        " in register \"" + descriptor.logicalName() + "\". " +
                        "Posting would result in negative balance.",
                        descriptor.logicalName(), dimensions, res.fieldName(), total.negate()));
            }
        }
        return Optional.empty();
    }

    private static List<String> binds(String prefix, int count) {
        List<String> names = new ArrayList<>();
        for (int i = 0; i < count; i++) names.add(":" + prefix + i);
        return names;
    }

    private List<String> resourceColumns() {
        return descriptor.resources().stream().map(AttributeDescriptor::columnName).toList();
    }

    // --- Query methods ---

    public List<Map<String, Object>> getBalance(Map<String, Object> filters) {
        Map<String, Object> resolvedFilters = resolveFieldFilters(filters);
        recordRead(resolvedFilters, Map.of(), List.of());
        String sql = balanceSql(resolvedFilters);
        return queryMap(sql, bindFilters(resolvedFilters));
    }

    public List<T> getBalanceTyped(Map<String, Object> filters) {
        Map<String, Object> resolvedFilters = resolveFieldFilters(filters);
        recordRead(resolvedFilters, Map.of(), List.of());
        String sql = balanceSql(resolvedFilters);
        return queryRecords(sql, bindFilters(resolvedFilters));
    }

    public List<Map<String, Object>> getTurnover(LocalDateTime from, LocalDateTime to,
                                                   Map<String, Object> filters) {
        Map<String, Object> resolvedFilters = resolveFieldFilters(filters);
        recordRead(resolvedFilters, Map.of(), List.of());
        String sql = turnoverSql(resolvedFilters);
        return queryMap(sql, bindTurnover(from, to, resolvedFilters));
    }

    public List<T> getTurnoverTyped(LocalDateTime from, LocalDateTime to,
                                     Map<String, Object> filters) {
        Map<String, Object> resolvedFilters = resolveFieldFilters(filters);
        recordRead(resolvedFilters, Map.of(), List.of());
        String sql = turnoverSql(resolvedFilters);
        return queryRecords(sql, bindTurnover(from, to, resolvedFilters));
    }

    /** Current balance straight off the totals table, optionally narrowed by column filters. */
    private String balanceSql(Map<String, Object> filters) {
        if (descriptor.accumulationType() != AccumulationType.BALANCE) {
            throw new IllegalStateException("getBalance is only available for BALANCE registers");
        }
        return SqlRenderer.render(new SqlRenderer.RenderModel(
                List.of("*"), descriptor.totalsTableName(), null, null,
                filterClauses(filters), null, null, null));
    }

    /** Signed turnover over [from, to] grouped by every dimension. */
    private String turnoverSql(Map<String, Object> filters) {
        List<String> select = new ArrayList<>(dimensionColumns());
        select.addAll(resourceSumExpressions());
        List<String> where = new ArrayList<>(List.of(
                "_active = TRUE", "_period >= :from", "_period <= :to"));
        where.addAll(filterClauses(filters));
        return SqlRenderer.render(new SqlRenderer.RenderModel(
                select, descriptor.tableName(), null, null,
                where, dimensionColumns(), null, null));
    }

    @SuppressWarnings("unchecked")
    public List<T> getRecordsByDocument(UUID documentRef) {
        String sql = "SELECT * FROM " + descriptor.tableName() + " WHERE _document_ref = :ref";
        List<T> found = withHandle(handle ->
                handle.createQuery(sql)
                        .bind("ref", documentRef)
                        .map((rs, ctx) -> {
                            try {
                                T record = (T) descriptor.javaClass().getDeclaredConstructor().newInstance();
                                record.setId(rs.getObject("_id", UUID.class));
                                record.setPeriod(rs.getObject("_period", LocalDateTime.class));
                                record.setActive(rs.getBoolean("_active"));
                                record.setDocumentRef(rs.getObject("_document_ref", UUID.class));
                                record.setMovementType(MovementType.valueOf(rs.getString("_movement_type")));

                                mapDimensionsAndResources(record, rs);
                                return record;
                            } catch (Exception e) {
                                throw new FrameworkException("Failed to map register record", e);
                            }
                        })
                        .list()
        );
        RegisterReads reads = RegisterReads.current();
        if (reads != null) {
            // No movements means the document is not posted (yet): which sequences that depends on is unknown.
            reads.add(descriptor, found.isEmpty() ? null
                    : found.stream().map(this::sequenceKey).collect(Collectors.toSet()));
        }
        return found;
    }

    /** The movement's values of the sequence key; an empty key when the register declares none. */
    StoredKey sequenceKey(T record) {
        List<Object> values = new ArrayList<>();
        for (AttributeDescriptor dim : descriptor.sequenceKey()) values.add(toStoredValue(fieldValue(record, dim)));
        return new StoredKey(descriptor.sequenceKey(), values);
    }

    /** Tells the running {@code handlePosting} which sequences the (column-named) filters let it see. */
    private void recordRead(Map<String, Object> filters, Map<String, Collection<?>> inFilters,
                            List<su.onno.repository.RegisterQueryBuilder.TupleInFilter> tuples) {
        RegisterReads reads = RegisterReads.current();
        if (reads != null) reads.add(descriptor, readKeys(filters, inFilters, tuples));
    }

    private Set<StoredKey> readKeys(Map<String, Object> filters, Map<String, Collection<?>> inFilters,
                                    List<su.onno.repository.RegisterQueryBuilder.TupleInFilter> tuples) {
        List<AttributeDescriptor> key = descriptor.sequenceKey();
        List<String> columns = dimensionColumns(key);
        for (var tuple : tuples) {
            List<String> tupleColumns = tuple.fieldNames().stream().map(this::fieldToColumn).toList();
            if (key.isEmpty() || !tupleColumns.containsAll(columns)) continue;
            return tuple.tuples().stream().map(row -> new StoredKey(key, columns.stream()
                    .map(column -> toStoredValue(row.get(tupleColumns.indexOf(column)))).toList()))
                    .collect(Collectors.toSet());
        }
        List<List<Object>> keys = List.of(List.of());
        for (String column : columns) {
            Collection<?> values;
            if (filters != null && filters.containsKey(column)) {
                Object value = filters.get(column);
                values = value instanceof Collection<?> several ? several : Collections.singletonList(value);
            } else {
                values = inFilters.get(column);
            }
            if (values == null) return null;
            List<List<Object>> longer = new ArrayList<>();
            for (List<Object> prefix : keys) {
                for (Object value : values) {
                    List<Object> next = new ArrayList<>(prefix);
                    next.add(toStoredValue(value));
                    longer.add(next);
                }
            }
            keys = longer;
        }
        return keys.stream().map(values -> new StoredKey(key, values)).collect(Collectors.toSet());
    }

    Handle bindHandle(Handle handle) {
        Handle previous = boundHandle.get();
        boundHandle.set(handle);
        return previous;
    }

    void restoreHandle(Handle previous) {
        if (previous == null) {
            boundHandle.remove();
        } else {
            boundHandle.set(previous);
        }
    }

    // --- Totals management ---

    public void rebuildTotals() {
        if (descriptor.accumulationType() != AccumulationType.BALANCE) return;

        String insertCols = String.join(", ", dimensionColumns()) + ", " +
                descriptor.resources().stream().map(AttributeDescriptor::columnName)
                        .collect(Collectors.joining(", "));

        jdbi.useTransaction(handle -> {
            handle.execute("DELETE FROM " + descriptor.totalsTableName());
            handle.execute("INSERT INTO " + descriptor.totalsTableName() +
                    " (" + insertCols + ") " + currentBalanceSql());
        });
    }

    public boolean verifyTotals() {
        if (descriptor.accumulationType() != AccumulationType.BALANCE) return true;

        String computedSql = currentBalanceSql();
        String storedSql = "SELECT * FROM " + descriptor.totalsTableName();

        return jdbi.withHandle(handle -> {
            List<Map<String, Object>> computed = handle.createQuery(computedSql).mapToMap().list();
            List<Map<String, Object>> stored = handle.createQuery(storedSql).mapToMap().list();

            if (computed.size() != stored.size()) return false;

            // Build a map keyed by dimension values for comparison
            Map<String, Map<String, Object>> computedByKey = new HashMap<>();
            for (Map<String, Object> row : computed) {
                String key = descriptor.dimensions().stream()
                        .map(d -> String.valueOf(row.get(d.columnName())))
                        .collect(Collectors.joining("|"));
                computedByKey.put(key, row);
            }

            for (Map<String, Object> storedRow : stored) {
                String key = descriptor.dimensions().stream()
                        .map(d -> String.valueOf(storedRow.get(d.columnName())))
                        .collect(Collectors.joining("|"));
                Map<String, Object> computedRow = computedByKey.get(key);
                if (computedRow == null) return false;

                for (AttributeDescriptor res : descriptor.resources()) {
                    BigDecimal storedVal = toBigDecimal(storedRow.get(res.columnName()));
                    BigDecimal computedVal = toBigDecimal(computedRow.get(res.columnName()));
                    if (storedVal.compareTo(computedVal) != 0) return false;
                }
            }
            return true;
        });
    }

    // --- Query builder support ---

    @SuppressWarnings("unchecked")
    public List<T> executeQuery(su.onno.repository.RegisterQueryBuilder<T> builder) {
        var queryType = builder.getQueryType();
        var filters = builder.getFilters();
        var groupByFields = builder.getGroupByFields();
        var atDate = builder.getAtDate();
        var fromDate = builder.getFromDate();
        var toDate = builder.getToDate();

        // Resolve field names to column names
        Map<String, Object> resolvedFilters = resolveFieldFilters(filters);
        Map<String, Collection<?>> readIn = new LinkedHashMap<>();
        builder.getInFilters().forEach((field, values) -> readIn.put(fieldToColumn(field), values));
        recordRead(resolvedFilters, readIn, builder.getTupleFilters());

        // Determine which dimensions to group by
        List<AttributeDescriptor> groupDims;
        if (groupByFields.isEmpty()) {
            groupDims = descriptor.dimensions();
        } else {
            groupDims = groupByFields.stream()
                    .map(this::findDimensionByField)
                    .filter(Objects::nonNull)
                    .toList();
        }

        List<String> dimColList = dimensionColumns(groupDims);
        List<String> resSumList = resourceSumExpressions();

        // Assemble the virtual-table SQL as structural fragments and hand them to the
        // shared SqlRenderer, so register queries and the general query layer go through
        // exactly one SELECT/WHERE/GROUP BY assembler.
        List<String> selectItems = new ArrayList<>();
        List<String> whereClauses = new ArrayList<>();
        String fromTable;

        if (queryType == su.onno.repository.RegisterQueryBuilder.QueryType.BALANCE) {
            if (atDate != null) {
                // Point-in-time balance from movements
                fromTable = descriptor.tableName();
                selectItems.addAll(dimColList);
                selectItems.addAll(resSumList);
                whereClauses.add("_active = TRUE");
                whereClauses.add("_period <= :atDate");
            } else if (!groupByFields.isEmpty()) {
                // Partial group-by from movements (can't use totals table with fewer dims)
                fromTable = descriptor.tableName();
                selectItems.addAll(dimColList);
                selectItems.addAll(resSumList);
                whereClauses.add("_active = TRUE");
            } else {
                // Current balance from totals table
                fromTable = descriptor.totalsTableName();
                selectItems.add("*");
            }
        } else {
            // Turnover
            fromTable = descriptor.tableName();
            selectItems.addAll(dimColList);
            selectItems.addAll(resSumList);
            whereClauses.add("_active = TRUE");
            if (fromDate != null) whereClauses.add("_period >= :fromDate");
            if (toDate != null) whereClauses.add("_period <= :toDate");
        }

        if (resolvedFilters != null) {
            for (String col : resolvedFilters.keySet()) {
                whereClauses.add(col + " = :f_" + col);
            }
        }

        // Single-dimension IN filters: col IN (...)
        Map<String, Collection<?>> resolvedInFilters = new LinkedHashMap<>();
        for (Map.Entry<String, Collection<?>> entry : builder.getInFilters().entrySet()) {
            String col = fieldToColumn(entry.getKey());
            resolvedInFilters.put(col, entry.getValue());
            whereClauses.add(inClause(col, "fin_" + col, entry.getValue().size()));
        }

        // Tuple IN filters: (colA, colB) IN ((a1, b1), (a2, b2), ...)
        List<su.onno.repository.RegisterQueryBuilder.TupleInFilter> tupleFilters =
                builder.getTupleFilters();
        for (int t = 0; t < tupleFilters.size(); t++) {
            var tuple = tupleFilters.get(t);
            List<String> cols = tuple.fieldNames().stream().map(this::fieldToColumn).toList();
            whereClauses.add(tupleInClause(cols, t, tuple.tuples().size()));
        }

        // Add GROUP BY for aggregated queries (not plain totals table select)
        boolean needsGroupBy = atDate != null || !groupByFields.isEmpty() ||
                queryType == su.onno.repository.RegisterQueryBuilder.QueryType.TURNOVER;
        List<String> groupByList = (needsGroupBy && !dimColList.isEmpty())
                ? dimColList : List.of();

        String sql = SqlRenderer.render(new SqlRenderer.RenderModel(
                selectItems, fromTable, null, null, whereClauses, groupByList, null, null));

        return jdbi.withHandle(handle -> {
            var query = handle.createQuery(sql);
            if (atDate != null) query.bind("atDate", atDate);
            if (fromDate != null) query.bind("fromDate", fromDate);
            if (toDate != null) query.bind("toDate", toDate);
            if (resolvedFilters != null) {
                resolvedFilters.forEach((col, val) -> query.bind("f_" + col, toStoredValue(val)));
            }
            resolvedInFilters.forEach((col, values) -> {
                int i = 0;
                for (Object value : values) {
                    query.bind("fin_" + col + "_" + i++, toStoredValue(value));
                }
            });
            for (int t = 0; t < tupleFilters.size(); t++) {
                List<List<Object>> rows = tupleFilters.get(t).tuples();
                for (int r = 0; r < rows.size(); r++) {
                    List<Object> row = rows.get(r);
                    for (int c = 0; c < row.size(); c++) {
                        query.bind("tup_" + t + "_" + r + "_" + c, toStoredValue(row.get(c)));
                    }
                }
            }

            List<AttributeDescriptor> finalGroupDims = groupDims;
            return query.map((rs, ctx) -> {
                try {
                    T record = (T) descriptor.javaClass().getDeclaredConstructor().newInstance();
                    for (AttributeDescriptor dim : finalGroupDims) {
                        Field field = findField(descriptor.javaClass(), dim.fieldName());
                        field.setAccessible(true);
                        field.set(record, readDimension(rs, dim, field));
                    }
                    for (AttributeDescriptor res : descriptor.resources()) {
                        Field field = findField(descriptor.javaClass(), res.fieldName());
                        field.setAccessible(true);
                        field.set(record, rs.getObject(res.columnName(), BigDecimal.class));
                    }
                    return record;
                } catch (Exception e) {
                    throw new FrameworkException("Failed to map query result", e);
                }
            }).list();
        });
    }

    private AttributeDescriptor findDimensionByField(String fieldName) {
        for (AttributeDescriptor dim : descriptor.dimensions()) {
            if (dim.fieldName().equals(fieldName)) return dim;
        }
        return null;
    }

    public AccumulationRegisterDescriptor getDescriptor() {
        return descriptor;
    }

    public Map<String, Object> resolveFieldFilters(Map<String, Object> fieldFilters) {
        if (fieldFilters == null || fieldFilters.isEmpty()) return fieldFilters;

        Map<String, Object> resolved = new LinkedHashMap<>();
        for (var entry : fieldFilters.entrySet()) {
            String fieldName = entry.getKey();
            String columnName = fieldToColumn(fieldName);
            resolved.put(columnName, entry.getValue());
        }
        return resolved;
    }

    private String fieldToColumn(String fieldName) {
        for (AttributeDescriptor dim : descriptor.dimensions()) {
            if (dim.fieldName().equals(fieldName) || dim.columnName().equals(fieldName)) {
                return dim.columnName();
            }
        }
        for (AttributeDescriptor res : descriptor.resources()) {
            if (res.fieldName().equals(fieldName) || res.columnName().equals(fieldName)) {
                return res.columnName();
            }
        }
        throw new IllegalArgumentException(
                "Unknown accumulation-register filter field: " + fieldName);
    }

    // --- Mapping ---

    private void mapDimensionsAndResources(T record, java.sql.ResultSet rs) throws Exception {
        for (AttributeDescriptor dim : descriptor.dimensions()) {
            Field field = findField(descriptor.javaClass(), dim.fieldName());
            field.setAccessible(true);
            field.set(record, readDimension(rs, dim, field));
        }
        for (AttributeDescriptor res : descriptor.resources()) {
            Field field = findField(descriptor.javaClass(), res.fieldName());
            field.setAccessible(true);
            field.set(record, rs.getObject(res.columnName(), BigDecimal.class));
        }
    }

    private Object readDimension(java.sql.ResultSet rs, AttributeDescriptor dim, Field field)
            throws java.sql.SQLException {
        if (dim.isRef()) {
            String raw = rs.getString(dim.columnName());
            if (PolyRef.class.isAssignableFrom(field.getType())) {
                return PolyRef.parse(raw);
            }
            // A Ref dimension is stored as a bare UUID column; JDBC cannot materialize a Ref
            // itself, so rebuild it against the field's declared target type.
            return raw == null ? null : Ref.of(refTargetClass(field), UUID.fromString(raw));
        }
        if (field.getType().isEnum()) {
            String raw = rs.getString(dim.columnName());
            return raw == null ? null
                    : EnumerationPersistence.resolveValue(field.getType(), UUID.fromString(raw));
        }
        return rs.getObject(dim.columnName(), field.getType());
    }

    /** The {@code T} of a {@code Ref<T>} field, or {@code Object.class} for a raw/wildcard Ref. */
    private static Class<?> refTargetClass(Field field) {
        if (field.getGenericType() instanceof java.lang.reflect.ParameterizedType pt
                && pt.getActualTypeArguments()[0] instanceof Class<?> target) {
            return target;
        }
        return Object.class;
    }

    // --- Shared SQL fragments (one definition for all register virtual tables) ---

    /** Column names of every dimension, in declaration order. */
    private List<String> dimensionColumns() {
        return dimensionColumns(descriptor.dimensions());
    }

    private List<String> dimensionColumns(List<AttributeDescriptor> dims) {
        return dims.stream().map(AttributeDescriptor::columnName).toList();
    }

    /**
     * The signed turnover aggregate for each resource &mdash;
     * {@code SUM(CASE WHEN _movement_type = 'RECEIPT' THEN col ELSE -col END) AS col}.
     * Receipts add, expenses subtract; this is the one expression every register
     * balance/turnover query shares.
     */
    private List<String> resourceSumExpressions() {
        return descriptor.resources().stream()
                .map(r -> "SUM(CASE WHEN _movement_type = 'RECEIPT' THEN " + r.columnName() +
                        " ELSE -" + r.columnName() + " END) AS " + r.columnName())
                .toList();
    }

    /** Current balance from movements: signed resource sums grouped by all dimensions. */
    private String currentBalanceSql() {
        List<String> select = new ArrayList<>(dimensionColumns());
        select.addAll(resourceSumExpressions());
        return SqlRenderer.render(new SqlRenderer.RenderModel(
                select, descriptor.tableName(), null, null,
                List.of("_active = TRUE"), dimensionColumns(), null, null));
    }

    /**
     * Predicate fragments for caller-supplied (already column-named) filters. A scalar value
     * renders {@code col = :col}; a {@link Collection} value renders {@code col IN (:col_0, …)} so a
     * caller can narrow to a set of dimension values in one query. An empty collection renders
     * {@code 1 = 0} (matches nothing). Bound by {@link #bindFilterValues}.
     */
    private List<String> filterClauses(Map<String, Object> filters) {
        if (filters == null || filters.isEmpty()) return List.of();
        List<String> clauses = new ArrayList<>();
        for (Map.Entry<String, Object> entry : filters.entrySet()) {
            String col = entry.getKey();
            if (entry.getValue() instanceof Collection<?> values) {
                clauses.add(inClause(col, col, values.size()));
            } else {
                clauses.add(col + " = :" + col);
            }
        }
        return clauses;
    }

    private Consumer<org.jdbi.v3.core.statement.Query> bindFilters(Map<String, Object> filters) {
        return query -> bindFilterValues(query, filters);
    }

    private Consumer<org.jdbi.v3.core.statement.Query> bindTurnover(
            LocalDateTime from, LocalDateTime to, Map<String, Object> filters) {
        return query -> {
            query.bind("from", from).bind("to", to);
            bindFilterValues(query, filters);
        };
    }

    /** Binds {@link #filterClauses} parameters: scalar {@code :col}, or {@code :col_0, :col_1, …}
     *  for each element of a collection. References and enums are converted to their stored form. */
    private void bindFilterValues(org.jdbi.v3.core.statement.SqlStatement<?> query,
                                  Map<String, Object> filters) {
        if (filters == null) return;
        for (Map.Entry<String, Object> entry : filters.entrySet()) {
            String col = entry.getKey();
            if (entry.getValue() instanceof Collection<?> values) {
                int i = 0;
                for (Object value : values) {
                    query.bind(col + "_" + i++, toStoredValue(value));
                }
            } else {
                query.bind(col, toStoredValue(entry.getValue()));
            }
        }
    }

    /** {@code col IN (:prefix_0, :prefix_1, …)}, or {@code 1 = 0} for an empty value set. */
    private static String inClause(String column, String paramPrefix, int size) {
        if (size == 0) return "1 = 0";
        StringBuilder placeholders = new StringBuilder();
        for (int i = 0; i < size; i++) {
            if (i > 0) placeholders.append(", ");
            placeholders.append(":").append(paramPrefix).append("_").append(i);
        }
        return column + " IN (" + placeholders + ")";
    }

    /**
     * {@code (colA, colB, …) IN ((:tup_t_0_0, :tup_t_0_1, …), …)} for tuple {@code t}, or
     * {@code 1 = 0} for an empty tuple set. Row-value IN is supported by both H2 and PostgreSQL.
     */
    private static String tupleInClause(List<String> columns, int tupleIndex, int rowCount) {
        if (rowCount == 0) return "1 = 0";
        StringBuilder rows = new StringBuilder();
        for (int r = 0; r < rowCount; r++) {
            if (r > 0) rows.append(", ");
            rows.append("(");
            for (int c = 0; c < columns.size(); c++) {
                if (c > 0) rows.append(", ");
                rows.append(":tup_").append(tupleIndex).append("_").append(r).append("_").append(c);
            }
            rows.append(")");
        }
        return "(" + String.join(", ", columns) + ") IN (" + rows + ")";
    }

    @SuppressWarnings({"rawtypes", "unchecked"})
    private static Object toStoredValue(Object value) {
        if (value instanceof Ref<?> ref) return ref.id();
        if (value instanceof PolyRef ref) return ref.externalForm();
        if (value instanceof Enum<?> enumValue) {
            return EnumerationPersistence.resolveId((Class) enumValue.getDeclaringClass(), enumValue);
        }
        return value;
    }

    private List<Map<String, Object>> queryMap(String sql, Consumer<org.jdbi.v3.core.statement.Query> binder) {
        return withHandle(handle -> {
            var query = handle.createQuery(sql);
            binder.accept(query);
            return query.mapToMap().list();
        });
    }

    private List<T> queryRecords(String sql, Consumer<org.jdbi.v3.core.statement.Query> binder) {
        return withHandle(handle -> {
            var query = handle.createQuery(sql);
            binder.accept(query);
            return query.map((rs, ctx) -> {
                T record = newRecord();
                try {
                    mapDimensionsAndResources(record, rs);
                } catch (Exception e) {
                    throw new FrameworkException("Failed to map register record", e);
                }
                return record;
            }).list();
        });
    }

    private <R> R withHandle(Function<Handle, R> callback) {
        Handle handle = boundHandle.get();
        return handle == null ? jdbi.withHandle(callback::apply) : callback.apply(handle);
    }

    @SuppressWarnings("unchecked")
    private T newRecord() {
        try {
            return (T) descriptor.javaClass().getDeclaredConstructor().newInstance();
        } catch (Exception e) {
            throw new FrameworkException("Failed to instantiate register record "
                    + descriptor.javaClass().getName(), e);
        }
    }

    // --- Helpers ---

    private void bindFields(org.jdbi.v3.core.statement.SqlStatement<?> stmt,
                            Object record, List<AttributeDescriptor> attrs) {
        for (AttributeDescriptor attr : attrs) {
            stmt.bind(attr.fieldName(), toStoredValue(fieldValue(record, attr)));
        }
    }

    private Object fieldValue(Object record, AttributeDescriptor attr) {
        try {
            Field field = findField(record.getClass(), attr.fieldName());
            field.setAccessible(true);
            return field.get(record);
        } catch (IllegalAccessException e) {
            throw new FrameworkException("Failed to read field: " + attr.fieldName(), e);
        }
    }

    private BigDecimal toBigDecimal(Object value) {
        if (value instanceof BigDecimal bd) return bd;
        if (value instanceof Number n) return BigDecimal.valueOf(n.doubleValue());
        return BigDecimal.ZERO;
    }

    private Field findField(Class<?> clazz, String name) {
        Class<?> current = clazz;
        while (current != null && current != Object.class) {
            try {
                return current.getDeclaredField(name);
            } catch (NoSuchFieldException e) {
                current = current.getSuperclass();
            }
        }
        throw new FrameworkException("Field not found: " + name);
    }
}
