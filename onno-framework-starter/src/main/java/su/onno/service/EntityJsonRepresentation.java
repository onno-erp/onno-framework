package su.onno.service;

import su.onno.metadata.AccumulationRegisterDescriptor;
import su.onno.metadata.AttributeDescriptor;
import su.onno.metadata.AttributeSidecars;
import su.onno.metadata.CatalogDescriptor;
import su.onno.metadata.DocumentDescriptor;
import su.onno.metadata.InformationRegisterDescriptor;
import su.onno.metadata.TabularSectionDescriptor;


import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Translates database-shaped entity rows into the stable logical JSON vocabulary exposed by the
 * generated REST API. Storage-shaped responses remain available explicitly for existing headless
 * clients while they migrate; the bundled UI consumes the logical representation.
 */
public final class EntityJsonRepresentation {

    public enum Mode {
        LOGICAL,
        STORAGE
    }

    private static final Map<String, String> CATALOG_SYSTEM_KEYS = Map.ofEntries(
            Map.entry("_id", "id"),
            Map.entry("_code", "code"),
            Map.entry("_description", "description"),
            Map.entry("_deletion_mark", "deletionMark"),
            Map.entry("_is_folder", "folder"),
            Map.entry("_parent", "parent"),
            Map.entry("_parent_restricted", "parentRestricted"),
            Map.entry("_has_child_folders", "hasChildFolders"),
            Map.entry("_version", "version"),
            Map.entry("_actions", "actions"),
            Map.entry("_style", "style")
    );

    private static final Set<String> HIERARCHY_STORAGE_KEYS = Set.of(
            "_is_folder", "_parent", "_parent_restricted", "_has_child_folders");

    private static final Map<String, String> DOCUMENT_SYSTEM_KEYS = Map.ofEntries(
            Map.entry("_id", "id"),
            Map.entry("_number", "number"),
            Map.entry("_date", "date"),
            Map.entry("_posted", "posted"),
            Map.entry("_deletion_mark", "deletionMark"),
            Map.entry("_version", "version"),
            Map.entry("_actions", "actions"),
            Map.entry("_style", "style")
    );

    private static final Map<String, String> TABULAR_SYSTEM_KEYS = Map.of(
            "_id", "id",
            "_parent_id", "parentId",
            "_line_number", "lineNumber"
    );

    private EntityJsonRepresentation() {
    }

    public static Mode parse(String value) {
        if (value == null || value.isBlank() || value.equalsIgnoreCase("logical")) {
            return Mode.LOGICAL;
        }
        if (value.equalsIgnoreCase("storage")) {
            return Mode.STORAGE;
        }
        throw new ServiceException(ServiceException.Status.BAD_REQUEST,
                "Unknown representation '" + value + "'; expected 'logical' or 'storage'");
    }

    public static Map<String, Object> catalog(CatalogDescriptor descriptor, Map<String, Object> row,
                                       Mode mode) {
        if (mode == Mode.STORAGE) {
            return row;
        }
        return logicalCatalog(descriptor, row);
    }

    public static List<Map<String, Object>> catalogs(CatalogDescriptor descriptor,
                                               List<Map<String, Object>> rows, Mode mode) {
        if (mode == Mode.STORAGE) {
            return rows;
        }
        List<Map<String, Object>> logical = new ArrayList<>(rows.size());
        for (Map<String, Object> row : rows) {
            logical.add(logicalCatalog(descriptor, row));
        }
        return logical;
    }

    public static Map<String, Object> document(DocumentDescriptor descriptor, Map<String, Object> row,
                                        Mode mode) {
        if (mode == Mode.STORAGE) {
            return row;
        }
        return logicalDocument(descriptor, row);
    }

    public static List<Map<String, Object>> documents(DocumentDescriptor descriptor,
                                                List<Map<String, Object>> rows, Mode mode) {
        if (mode == Mode.STORAGE) {
            return rows;
        }
        List<Map<String, Object>> logical = new ArrayList<>(rows.size());
        for (Map<String, Object> row : rows) {
            logical.add(logicalDocument(descriptor, row));
        }
        return logical;
    }

    public static List<Map<String, Object>> informationRegisters(InformationRegisterDescriptor descriptor,
                                                          List<Map<String, Object>> rows) {
        List<AttributeDescriptor> fields = new ArrayList<>(descriptor.dimensions());
        fields.addAll(descriptor.resources());
        fields.addAll(descriptor.attributes());
        return rows.stream().map(row -> logicalRow(row, Map.of("_id", "id", "_period", "period"), fields))
                .toList();
    }

    private static final Map<String, String> ACCUMULATION_SYSTEM_KEYS = Map.of(
            "_id", "id",
            "_period", "period",
            "_active", "active",
            "_document_ref", "recorder",
            "_movement_type", "movementType"
    );

    /** Accumulation-register movement, balance or turnover rows in the logical vocabulary. */
    static List<Map<String, Object>> accumulationRegisters(AccumulationRegisterDescriptor descriptor,
                                                           List<Map<String, Object>> rows) {
        List<AttributeDescriptor> fields = new ArrayList<>(descriptor.dimensions());
        fields.addAll(descriptor.resources());
        return rows.stream().map(row -> logicalRow(row, ACCUMULATION_SYSTEM_KEYS, fields)).toList();
    }

    private static Map<String, Object> logicalCatalog(CatalogDescriptor descriptor,
                                                       Map<String, Object> row) {
        Map<String, Object> source = row;
        if (!descriptor.hierarchical()) {
            source = new LinkedHashMap<>(row);
            source.keySet().removeIf(key -> HIERARCHY_STORAGE_KEYS.contains(key.toLowerCase(Locale.ROOT)));
        }
        Map<String, Object> logical = logicalRow(source, CATALOG_SYSTEM_KEYS, descriptor.attributes());
        sections(logical, row, descriptor.tabularSections());
        Object children = valueIgnoreCase(row, "children");
        if (children instanceof List<?> rows) {
            logical.put("children", catalogChildren(descriptor, rows));
        }
        return logical;
    }

    private static List<Map<String, Object>> catalogChildren(CatalogDescriptor descriptor, List<?> rows) {
        List<Map<String, Object>> logical = new ArrayList<>(rows.size());
        for (Object value : rows) {
            if (value instanceof Map<?, ?> row) {
                logical.add(logicalCatalog(descriptor, stringKeyMap(row)));
            }
        }
        return logical;
    }

    private static Map<String, Object> logicalDocument(DocumentDescriptor descriptor,
                                                        Map<String, Object> row) {
        Map<String, Object> logical = logicalRow(row, DOCUMENT_SYSTEM_KEYS, descriptor.attributes());
        sections(logical, row, descriptor.tabularSections());
        return logical;
    }

    private static void sections(Map<String, Object> logical, Map<String, Object> row,
                                 List<TabularSectionDescriptor> sections) {
        for (TabularSectionDescriptor section : sections) {
            Object sectionValue = valueIgnoreCase(row, section.name());
            if (!(sectionValue instanceof List<?> rows)) {
                continue;
            }
            List<Map<String, Object>> logicalRows = new ArrayList<>(rows.size());
            for (Object value : rows) {
                if (value instanceof Map<?, ?> sectionRow) {
                    logicalRows.add(logicalRow(stringKeyMap(sectionRow), TABULAR_SYSTEM_KEYS,
                            section.attributes()));
                }
            }
            logical.put(section.name(), logicalRows);
        }
    }

    private static Map<String, Object> logicalRow(Map<String, Object> row,
                                                   Map<String, String> systemKeys,
                                                   List<AttributeDescriptor> attributes) {
        Map<String, Object> logical = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : row.entrySet()) {
            logical.put(logicalKey(entry.getKey(), systemKeys, attributes), entry.getValue());
        }
        return logical;
    }

    private static String logicalKey(String key, Map<String, String> systemKeys,
                                     List<AttributeDescriptor> attributes) {
        String lowerKey = key.toLowerCase(Locale.ROOT);
        String systemKey = systemKeys.get(lowerKey);
        if (systemKey != null) {
            return systemKey;
        }
        // Match real declared columns before sidecar suffixes so a scalar attribute like "user"
        // cannot shadow another attribute whose column happens to be named "user_name".
        for (AttributeDescriptor attribute : attributes) {
            if (lowerKey.equals(attribute.columnName().toLowerCase(Locale.ROOT))) {
                return attribute.fieldName();
            }
        }
        for (AttributeDescriptor attribute : attributes) {
            String column = attribute.columnName().toLowerCase(Locale.ROOT);
            for (Map.Entry<String, String> sidecar : AttributeSidecars.ALL.entrySet()) {
                if (lowerKey.equals(column + sidecar.getKey())) {
                    return attribute.fieldName() + sidecar.getValue();
                }
            }
        }
        return key;
    }

    private static Object valueIgnoreCase(Map<String, Object> row, String key) {
        Object value = row.get(key);
        if (value != null || row.containsKey(key)) {
            return value;
        }
        for (Map.Entry<String, Object> entry : row.entrySet()) {
            if (entry.getKey().equalsIgnoreCase(key)) {
                return entry.getValue();
            }
        }
        return null;
    }

    private static Map<String, Object> stringKeyMap(Map<?, ?> source) {
        Map<String, Object> copy = new LinkedHashMap<>();
        source.forEach((key, value) -> copy.put(String.valueOf(key), value));
        return copy;
    }
}
