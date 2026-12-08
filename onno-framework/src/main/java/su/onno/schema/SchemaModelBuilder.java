package su.onno.schema;

import su.onno.metadata.*;
import su.onno.model.AccumulationType;
import su.onno.model.Periodicity;

import java.util.ArrayList;
import java.util.List;

/**
 * Builds the desired {@link SchemaModel} from the metadata registry. This is the single
 * source of truth for table layouts: {@link SchemaGenerator} renders {@code CREATE TABLE}
 * statements from it and {@link SchemaDiffEngine} diffs it against the live database.
 */
public class SchemaModelBuilder {

    private final MetadataRegistry registry;
    private final DefaultNamingStrategy naming = new DefaultNamingStrategy();

    public SchemaModelBuilder(MetadataRegistry registry) {
        this.registry = registry;
    }

    public SchemaModel build() {
        List<TableModel> tables = new ArrayList<>();
        tables.add(sequencesTable());
        tables.add(outboxTable());
        tables.add(processInstancesTable());
        tables.add(processTokensTable());
        tables.add(processWorkItemsTable());
        tables.add(processWorkItemEventsTable());
        tables.add(processTransitionsTable());
        tables.add(processWorkCandidatesTable());
        for (CatalogDescriptor catalog : registry.allCatalogs()) {
            tables.add(catalogTable(catalog));
            for (TabularSectionDescriptor section : catalog.tabularSections()) {
                tables.add(tabularSectionTable(catalog.tableName(), catalog.previousNames(), section, true));
            }
        }
        for (DocumentDescriptor document : registry.allDocuments()) {
            tables.add(documentTable(document));
            for (TabularSectionDescriptor section : document.tabularSections()) {
                tables.add(tabularSectionTable(document.tableName(), document.previousNames(), section, false));
            }
        }
        for (AccumulationRegisterDescriptor register : registry.allRegisters()) {
            tables.add(registerTable(register));
            if (register.accumulationType() == AccumulationType.BALANCE) {
                tables.add(registerTotalsTable(register));
            }
        }
        for (EnumerationDescriptor enumeration : registry.allEnumerations()) {
            tables.add(enumerationTable(enumeration));
        }
        for (InformationRegisterDescriptor register : registry.allInformationRegisters()) {
            tables.add(infoRegisterTable(register));
        }
        if (!registry.allConstants().isEmpty()) {
            tables.add(constantsTable());
        }
        return new SchemaModel(List.copyOf(tables));
    }

    static TableModel sequencesTable() {
        return new TableModel("onno_sequences", List.of(
                ColumnModel.primaryKey("entity_name", "VARCHAR(255)"),
                ColumnModel.withDefault("last_value", "BIGINT", "0").asNotNull()
        ), List.of(), List.of());
    }

    static TableModel outboxTable() {
        return new TableModel("onno_outbox", List.of(
                ColumnModel.primaryKey("_id", "UUID"),
                ColumnModel.of("_aggregate_type", "VARCHAR(255)").asNotNull(),
                ColumnModel.of("_aggregate_id", "VARCHAR(255)"),
                ColumnModel.of("_event_type", "VARCHAR(255)").asNotNull(),
                ColumnModel.of("_payload", "TEXT").asNotNull(),
                ColumnModel.of("_created_at", "TIMESTAMP").asNotNull(),
                ColumnModel.of("_published_at", "TIMESTAMP"),
                ColumnModel.withDefault("_status", "VARCHAR(32)", "'NEW'").asNotNull()
        ), List.of(), List.of());
    }

    static TableModel processInstancesTable() {
        return new TableModel("onno_process_instances", List.of(
                ColumnModel.primaryKey("_id", "UUID"),
                ColumnModel.of("_definition_key", "VARCHAR(255)").asNotNull(),
                ColumnModel.withDefault("_definition_version", "INTEGER", "1").asNotNull(),
                ColumnModel.of("_definition_fingerprint", "VARCHAR(64)"),
                ColumnModel.of("_payload", "TEXT").asNotNull(),
                ColumnModel.of("_current_step", "VARCHAR(255)").asNotNull(),
                ColumnModel.of("_status", "VARCHAR(32)").asNotNull(),
                ColumnModel.of("_root_instance_id", "UUID"),
                ColumnModel.of("_parent_instance_id", "UUID"),
                // This is intentionally not a database FK: process instances own tokens,
                // while a subprocess instance also points back to its parent token.
                ColumnModel.of("_parent_token_id", "UUID"),
                ColumnModel.of("_started_by", "VARCHAR(255)"),
                ColumnModel.of("_started_by_display", "VARCHAR(255)"),
                ColumnModel.of("_started_at", "TIMESTAMP").asNotNull(),
                ColumnModel.of("_updated_at", "TIMESTAMP").asNotNull(),
                ColumnModel.of("_completed_at", "TIMESTAMP"),
                ColumnModel.of("_cancelled_at", "TIMESTAMP"),
                ColumnModel.of("_cancel_reason", "TEXT"),
                ColumnModel.withDefault("_version", "INTEGER", "0").asNotNull()
        ), List.of(), List.of());
    }

    static TableModel processTokensTable() {
        return new TableModel("onno_process_tokens", List.of(
                ColumnModel.primaryKey("_id", "UUID"),
                new ColumnModel("_instance_id", "UUID", false, true, null,
                        "onno_process_instances(_id)", List.of()),
                ColumnModel.of("_parent_token_id", "UUID"),
                ColumnModel.of("_branch_key", "VARCHAR(255)"),
                ColumnModel.of("_step_key", "VARCHAR(255)").asNotNull(),
                ColumnModel.of("_node_type", "VARCHAR(32)").asNotNull(),
                ColumnModel.of("_status", "VARCHAR(32)").asNotNull(),
                ColumnModel.of("_due_at", "TIMESTAMP"),
                ColumnModel.of("_child_instance_id", "UUID"),
                ColumnModel.of("_entered_at", "TIMESTAMP").asNotNull(),
                ColumnModel.of("_updated_at", "TIMESTAMP").asNotNull(),
                ColumnModel.withDefault("_attempt", "INTEGER", "0").asNotNull(),
                ColumnModel.withDefault("_version", "INTEGER", "0").asNotNull()
        ), List.of(), List.of());
    }

    static TableModel processWorkItemsTable() {
        return new TableModel("onno_process_work_items", List.of(
                ColumnModel.primaryKey("_id", "UUID"),
                new ColumnModel("_instance_id", "UUID", false, true, null,
                        "onno_process_instances(_id)", List.of()),
                new ColumnModel("_token_id", "UUID", false, false, null,
                        "onno_process_tokens(_id)", List.of()),
                ColumnModel.of("_step_key", "VARCHAR(255)").asNotNull(),
                ColumnModel.of("_title", "VARCHAR(255)").asNotNull(),
                ColumnModel.of("_status", "VARCHAR(32)").asNotNull(),
                ColumnModel.of("_candidate_users", "TEXT"),
                ColumnModel.of("_candidate_roles", "TEXT"),
                ColumnModel.withDefault("_candidates_indexed", "BOOLEAN", "false").asNotNull(),
                ColumnModel.of("_assignee", "VARCHAR(255)"),
                ColumnModel.of("_assignee_display", "VARCHAR(255)"),
                ColumnModel.of("_subject_kind", "VARCHAR(32)"),
                ColumnModel.of("_subject_entity", "VARCHAR(255)"),
                ColumnModel.of("_subject_id", "UUID"),
                ColumnModel.of("_subject_label", "VARCHAR(255)"),
                ColumnModel.of("_created_at", "TIMESTAMP").asNotNull(),
                ColumnModel.of("_claimed_at", "TIMESTAMP"),
                ColumnModel.of("_completed_at", "TIMESTAMP"),
                ColumnModel.of("_outcome", "VARCHAR(255)"),
                ColumnModel.withDefault("_version", "INTEGER", "0").asNotNull()
        ), List.of(), List.of());
    }

    static TableModel processWorkCandidatesTable() {
        return new TableModel("onno_process_work_candidates", List.of(
                new ColumnModel("_work_item_id", "UUID", false, true, null,
                        "onno_process_work_items(_id)", List.of()),
                ColumnModel.of("_kind", "VARCHAR(16)").asNotNull(),
                ColumnModel.of("_value", "VARCHAR(255)").asNotNull()
        ), List.of("PRIMARY KEY (_work_item_id, _kind, _value)"), List.of());
    }

    static TableModel processTransitionsTable() {
        return new TableModel("onno_process_transitions", List.of(
                ColumnModel.primaryKey("_id", "UUID"),
                new ColumnModel("_instance_id", "UUID", false, true, null,
                        "onno_process_instances(_id)", List.of()),
                new ColumnModel("_token_id", "UUID", false, false, null,
                        "onno_process_tokens(_id)", List.of()),
                ColumnModel.withDefault("_definition_version", "INTEGER", "1").asNotNull(),
                ColumnModel.withDefault("_transition_type", "VARCHAR(32)", "'HUMAN_TASK'").asNotNull(),
                ColumnModel.of("_from_step", "VARCHAR(255)"),
                ColumnModel.of("_to_step", "VARCHAR(255)").asNotNull(),
                ColumnModel.of("_outcome", "VARCHAR(255)"),
                ColumnModel.of("_actor", "VARCHAR(255)"),
                ColumnModel.of("_actor_display", "VARCHAR(255)"),
                ColumnModel.of("_occurred_at", "TIMESTAMP").asNotNull(),
                ColumnModel.of("_sequence", "INTEGER").asNotNull()
        ), List.of(), List.of());
    }

    static TableModel processWorkItemEventsTable() {
        return new TableModel("onno_process_work_item_events", List.of(
                ColumnModel.primaryKey("_id", "UUID"),
                new ColumnModel("_work_item_id", "UUID", false, true, null,
                        "onno_process_work_items(_id)", List.of()),
                new ColumnModel("_instance_id", "UUID", false, true, null,
                        "onno_process_instances(_id)", List.of()),
                ColumnModel.of("_event_type", "VARCHAR(32)").asNotNull(),
                ColumnModel.of("_actor", "VARCHAR(255)"),
                ColumnModel.of("_actor_display", "VARCHAR(255)"),
                ColumnModel.of("_from_assignee", "VARCHAR(255)"),
                ColumnModel.of("_from_assignee_display", "VARCHAR(255)"),
                ColumnModel.of("_to_assignee", "VARCHAR(255)"),
                ColumnModel.of("_to_assignee_display", "VARCHAR(255)"),
                ColumnModel.of("_reason", "TEXT"),
                ColumnModel.of("_occurred_at", "TIMESTAMP").asNotNull(),
                ColumnModel.of("_sequence", "INTEGER").asNotNull()
        ), List.of(), List.of());
    }

    static final ColumnModel CATALOG_FOLDER = ColumnModel.withDefault("_is_folder", "BOOLEAN", "FALSE");
    static final ColumnModel CATALOG_PARENT = ColumnModel.of("_parent", "UUID");

    private TableModel catalogTable(CatalogDescriptor catalog) {
        List<ColumnModel> columns = new ArrayList<>();
        int codeLength = catalog.codeLength()
                + (catalog.codePrefix() == null ? 0 : catalog.codePrefix().length());
        columns.add(ColumnModel.primaryKey("_id", "UUID"));
        columns.add(ColumnModel.of("_code", "VARCHAR(" + codeLength + ")"));
        columns.add(ColumnModel.of("_description", "VARCHAR(255)"));
        columns.add(ColumnModel.withDefault("_deletion_mark", "BOOLEAN", "FALSE"));
        if (catalog.hierarchical()) {
            columns.add(CATALOG_FOLDER);
            columns.add(CATALOG_PARENT);
        }
        columns.add(ColumnModel.withDefault("_version", "INTEGER", "0"));
        for (AttributeDescriptor attr : catalog.attributes()) {
            columns.add(attributeColumn(attr, attr.required()));
        }
        List<String> previousTables = new ArrayList<>();
        for (String previous : catalog.previousNames()) {
            previousTables.add(naming.catalogTable(previous));
            previousTables.add(previous);
        }
        return new TableModel(catalog.tableName(), columns, List.of(), previousTables);
    }

    private TableModel documentTable(DocumentDescriptor document) {
        List<ColumnModel> columns = new ArrayList<>();
        int numberLength = document.numberLength()
                + (document.numberPrefix() == null ? 0 : document.numberPrefix().length());
        columns.add(ColumnModel.primaryKey("_id", "UUID"));
        columns.add(ColumnModel.of("_number", "VARCHAR(" + numberLength + ")"));
        columns.add(ColumnModel.of("_date", "TIMESTAMP"));
        columns.add(ColumnModel.withDefault("_posted", "BOOLEAN", "FALSE"));
        columns.add(ColumnModel.withDefault("_deletion_mark", "BOOLEAN", "FALSE"));
        columns.add(ColumnModel.withDefault("_version", "INTEGER", "0"));
        for (AttributeDescriptor attr : document.attributes()) {
            columns.add(attributeColumn(attr, attr.required()));
        }
        List<String> previousTables = new ArrayList<>();
        for (String previous : document.previousNames()) {
            previousTables.add(naming.documentTable(previous));
            previousTables.add(previous);
        }
        return new TableModel(document.tableName(), columns, List.of(), previousTables);
    }

    private TableModel tabularSectionTable(String ownerTable, List<String> previousNames,
                                           TabularSectionDescriptor section, boolean catalog) {
        List<ColumnModel> columns = new ArrayList<>();
        columns.add(ColumnModel.primaryKey("_id", "UUID"));
        columns.add(new ColumnModel("_parent_id", "UUID", false, false, null,
                ownerTable + "(_id)", List.of()));
        columns.add(ColumnModel.of("_line_number", "INTEGER"));
        for (AttributeDescriptor attr : section.attributes()) {
            columns.add(attributeColumn(attr, attr.required()));
        }
        // Renaming the owner also renames its tabular-section tables.
        List<String> previousTables = new ArrayList<>();
        for (String previous : previousNames) {
            previousTables.add(catalog ? naming.catalogTabularSectionTable(previous, section.name())
                    : naming.tabularSectionTable(previous, section.name()));
        }
        return new TableModel(section.tableName(), columns, List.of(), previousTables);
    }

    private TableModel registerTable(AccumulationRegisterDescriptor register) {
        List<ColumnModel> columns = new ArrayList<>();
        columns.add(ColumnModel.primaryKey("_id", "UUID"));
        columns.add(ColumnModel.of("_period", "TIMESTAMP"));
        columns.add(ColumnModel.withDefault("_active", "BOOLEAN", "TRUE"));
        columns.add(ColumnModel.of("_document_ref", "UUID"));
        columns.add(ColumnModel.of("_movement_type", "VARCHAR(10)"));
        for (AttributeDescriptor dim : register.dimensions()) {
            columns.add(attributeColumn(dim, false));
        }
        for (AttributeDescriptor res : register.resources()) {
            columns.add(attributeColumn(res, false));
        }
        return new TableModel(register.tableName(), columns, List.of(), List.of());
    }

    private TableModel registerTotalsTable(AccumulationRegisterDescriptor register) {
        List<ColumnModel> columns = new ArrayList<>();
        List<String> dimNames = new ArrayList<>();
        for (AttributeDescriptor dim : register.dimensions()) {
            columns.add(attributeColumn(dim, false));
            dimNames.add(dim.columnName());
        }
        for (AttributeDescriptor res : register.resources()) {
            columns.add(ColumnModel.withDefault(res.columnName(),
                    SchemaGenerator.columnType(res), "0"));
        }
        List<String> constraints = List.of("PRIMARY KEY (" + String.join(", ", dimNames) + ")");
        return new TableModel(register.totalsTableName(), columns, constraints, List.of());
    }

    private TableModel enumerationTable(EnumerationDescriptor enumeration) {
        return new TableModel(enumeration.tableName(), List.of(
                ColumnModel.primaryKey("_id", "UUID"),
                ColumnModel.of("_name", "VARCHAR(255)"),
                ColumnModel.of("_label", "VARCHAR(255)"),
                ColumnModel.of("_order", "INTEGER")
        ), List.of(), List.of());
    }

    private TableModel infoRegisterTable(InformationRegisterDescriptor register) {
        List<ColumnModel> columns = new ArrayList<>();
        columns.add(ColumnModel.primaryKey("_id", "UUID"));
        List<String> uniqueCols = new ArrayList<>();
        if (register.periodicity() != Periodicity.NONE) {
            columns.add(ColumnModel.of("_period", "TIMESTAMP"));
            uniqueCols.add("_period");
        }
        for (AttributeDescriptor dim : register.dimensions()) {
            columns.add(attributeColumn(dim, false));
            uniqueCols.add(dim.columnName());
        }
        for (AttributeDescriptor res : register.resources()) {
            columns.add(attributeColumn(res, false));
        }
        for (AttributeDescriptor attr : register.attributes()) {
            columns.add(attributeColumn(attr, false));
        }
        return new TableModel(register.tableName(), columns, List.of(), List.of(),
                List.copyOf(uniqueCols));
    }

    private TableModel constantsTable() {
        return new TableModel("constants", List.of(
                ColumnModel.primaryKey("_name", "VARCHAR(255)"),
                ColumnModel.of("_value", "TEXT")
        ), List.of(), List.of());
    }

    private ColumnModel attributeColumn(AttributeDescriptor attr, boolean notNull) {
        List<String> previousColumns = new ArrayList<>();
        for (String previous : attr.previousNames()) {
            previousColumns.add(naming.column(previous));
        }
        return new ColumnModel(attr.columnName(), SchemaGenerator.columnType(attr),
                false, notNull, null, null, List.copyOf(previousColumns));
    }
}
