package su.onno.schema;

import su.onno.metadata.CatalogDescriptor;
import su.onno.metadata.EnumerationDescriptor;
import su.onno.metadata.MetadataRegistry;

import org.jdbi.v3.core.Jdbi;
import su.onno.types.InfrastructureTime;

import java.time.Clock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Startup schema lifecycle: scans nothing itself — it takes the already-built
 * {@link MetadataRegistry}, derives the desired {@link SchemaModel}, diffs it against the
 * live database (and the previous {@link SchemaSnapshot} from {@code onno_schema_history}),
 * and then acts according to {@link SchemaMode}.
 *
 * <p>Safe changes (create table, add column, rename via {@code previousNames}, widening
 * type changes) are applied automatically. Destructive changes (drops, narrowing types)
 * are reported and skipped unless {@code allowDestructive} is set. Every applied change-set
 * is recorded in {@code onno_schema_history} together with the metadata snapshot, which is
 * what makes type-change detection and drop detection possible on the next boot.
 */
public class SchemaUpgrader {

    private static final Logger log = LoggerFactory.getLogger(SchemaUpgrader.class);

    private final MetadataRegistry registry;
    private final SchemaMode mode;
    private final boolean allowDestructive;
    private final SearchIndexMode searchIndexes;
    private final SchemaHistoryRepository history;

    public SchemaUpgrader(MetadataRegistry registry, SchemaMode mode, boolean allowDestructive) {
        this(registry, mode, allowDestructive, SearchIndexMode.AUTO);
    }

    public SchemaUpgrader(MetadataRegistry registry, SchemaMode mode, boolean allowDestructive,
                          SearchIndexMode searchIndexes) {
        this(registry, mode, allowDestructive, searchIndexes, InfrastructureTime.SYSTEM_CLOCK);
    }

    public SchemaUpgrader(MetadataRegistry registry, SchemaMode mode, boolean allowDestructive,
                          SearchIndexMode searchIndexes, Clock clock) {
        this.registry = registry;
        this.history = new SchemaHistoryRepository(clock);
        this.mode = mode;
        this.allowDestructive = allowDestructive;
        this.searchIndexes = searchIndexes;
    }

    public MigrationPlan run(Jdbi jdbi) {
        if (mode == SchemaMode.OFF) {
            return MigrationPlan.EMPTY;
        }
        SqlDialect dialect = jdbi.withHandle(handle -> SqlDialect.detect(handle.getConnection()));
        if (mode == SchemaMode.APPLY) {
            history.ensure(jdbi);
        }

        SchemaModel model = new SchemaModelBuilder(registry).build();
        SchemaSnapshot current = SchemaSnapshot.of(model);
        DatabaseIntrospector.DbState db = jdbi.withHandle(DatabaseIntrospector::read);
        SchemaSnapshot previous = db.hasTable(SchemaHistoryRepository.TABLE)
                ? history.latestSnapshotJson(jdbi).map(SchemaSnapshot::fromJson).orElse(null)
                : null;

        MigrationPlan plan = new SchemaDiffEngine(dialect).diff(model, previous, db);
        if (mode == SchemaMode.VALIDATE || (mode == SchemaMode.APPLY && !allowDestructive)) {
            List<SchemaChange> retained = retainedFlatHierarchyColumns(plan);
            if (!retained.isEmpty()) {
                plan = new MigrationPlan(plan.changes().stream().filter(change -> !retained.contains(change)).toList());
                current = snapshotWithRetainedColumns(current, retained);
            }
        }

        switch (mode) {
            case PLAN -> log.info(plan.describe());
            case VALIDATE -> {
                if (!plan.isEmpty()) {
                    throw new IllegalStateException(
                            "Schema validation failed (onno.schema.mode=validate):\n" + plan.describe());
                }
                log.info("Schema validation passed: database matches the metadata model.");
            }
            case APPLY -> apply(jdbi, dialect, plan, current, previous);
            default -> { }
        }
        return plan;
    }

    private List<SchemaChange> retainedFlatHierarchyColumns(MigrationPlan plan) {
        Set<String> flatTables = registry.allCatalogs().stream()
                .filter(catalog -> !catalog.hierarchical())
                .map(CatalogDescriptor::tableName)
                .collect(Collectors.toSet());
        return plan.changes().stream()
                .filter(change -> change.type() == SchemaChange.Type.DROP_COLUMN
                        && flatTables.contains(change.table())
                        && (SchemaModelBuilder.CATALOG_FOLDER.name().equals(change.column())
                            || SchemaModelBuilder.CATALOG_PARENT.name().equals(change.column())))
                .toList();
    }

    /** Keep optional drops discoverable while recording the newly applied schema for other columns. */
    private static SchemaSnapshot snapshotWithRetainedColumns(SchemaSnapshot current, List<SchemaChange> retained) {
        Map<String, SchemaSnapshot.TableSnapshot> tables = new LinkedHashMap<>(current.tables());
        for (SchemaChange change : retained) {
            ColumnModel column = SchemaModelBuilder.CATALOG_PARENT.name().equals(change.column())
                    ? SchemaModelBuilder.CATALOG_PARENT : SchemaModelBuilder.CATALOG_FOLDER;
            var columns = new LinkedHashMap<>(tables.get(change.table()).columns());
            columns.put(column.name(), new SchemaSnapshot.ColumnSnapshot(column.sqlType(), column.notNull()));
            tables.put(change.table(), new SchemaSnapshot.TableSnapshot(columns));
        }
        return new SchemaSnapshot(tables);
    }

    private void apply(Jdbi jdbi, SqlDialect dialect, MigrationPlan plan,
                       SchemaSnapshot current, SchemaSnapshot previous) {
        List<String> applied = new ArrayList<>();
        List<SchemaChange> skipped = new ArrayList<>();
        for (SchemaChange change : plan.changes()) {
            if (change.destructive() && !allowDestructive) {
                skipped.add(change);
                continue;
            }
            jdbi.useHandle(handle -> {
                for (String sql : change.sql()) {
                    handle.execute(sql);
                }
            });
            applied.addAll(change.sql());
            if (change.detail() != null && change.type() == SchemaChange.Type.ADD_COLUMN) {
                log.warn("{}.{}: {}", change.table(), change.column(), change.detail());
            }
        }

        // Enum value seeds are idempotent upserts; keep them in sync on every boot.
        jdbi.useHandle(handle -> {
            for (EnumerationDescriptor enumeration : registry.allEnumerations()) {
                for (String upsert : SchemaGenerator.enumerationInserts(enumeration, dialect)) {
                    handle.execute(upsert);
                }
            }
        });
        ProcessSchemaBackfill.run(jdbi);

        // Btree indexes are an idempotent overlay (CREATE INDEX IF NOT EXISTS) rather than part of
        // the diffed plan: they carry no data, so re-asserting them after the plan ran is
        // safe and converges existing databases on the same index set as fresh ones.
        // On PostgreSQL, statements for indexes that already exist are skipped up front: even with
        // IF NOT EXISTS, CREATE INDEX takes a write-blocking SHARE lock on the table before it
        // checks the name, which would stall writes on every boot and queue behind a concurrent
        // search-index build.
        SchemaGenerator generator = new SchemaGenerator(registry);
        jdbi.useHandle(handle -> {
            Set<String> existing = dialect == SqlDialect.POSTGRESQL
                    ? new java.util.HashSet<>(handle.createQuery(
                            "SELECT indexname FROM pg_indexes WHERE schemaname = current_schema()")
                            .mapTo(String.class).list())
                    : Set.of();
            for (String sql : generator.generateIndexDDL()) {
                if (!existing.contains(SchemaGenerator.indexNameOf(sql))) {
                    handle.execute(sql);
                }
            }
        });
        // Trigram search indexes can be large and slow to build, so they are reconciled (stale ones
        // dropped, missing ones built CONCURRENTLY) on a background thread, off the startup path.
        new SearchIndexReconciler(generator, searchIndexes).reconcileAsync(jdbi, dialect);

        if (!applied.isEmpty()) {
            log.info("Applied {} schema change(s):\n{}",
                    plan.changes().size() - skipped.size(),
                    String.join("\n", applied));
        }

        if (!skipped.isEmpty()) {
            StringBuilder sb = new StringBuilder();
            sb.append("Skipped ").append(skipped.size())
                    .append(" destructive schema change(s); set onno.schema.allow-destructive=true to apply:");
            for (SchemaChange change : skipped) {
                sb.append("\n  ").append(change.describe());
                for (String sql : change.sql()) {
                    sb.append("\n      ").append(sql);
                }
            }
            log.warn(sb.toString());
            // Keep the previous snapshot: recording the new one would erase the knowledge
            // (e.g. a pending type change) these skipped changes were derived from.
            return;
        }

        boolean snapshotChanged = previous == null || !current.equals(previous);
        if (snapshotChanged || !applied.isEmpty()) {
            history.recordSchema(jdbi, current.toJson(), applied,
                    previous == null ? "baseline" : applied.size() + " statement(s) applied");
        }
    }
}
