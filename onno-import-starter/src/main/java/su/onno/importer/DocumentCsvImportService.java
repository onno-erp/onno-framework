package su.onno.importer;

import su.onno.access.AccessSubject;
import su.onno.error.InvalidRequestException;
import su.onno.error.OnnoException;
import su.onno.metadata.AttributeDescriptor;
import su.onno.metadata.DocumentDescriptor;
import su.onno.metadata.TabularSectionDescriptor;
import su.onno.metadata.ValueConverter;
import su.onno.security.SecretRedactor;
import su.onno.service.DocumentCommandService;
import su.onno.validation.ValidationErrors;

import org.apache.commons.csv.CSVParser;
import org.apache.commons.csv.CSVRecord;
import org.jdbi.v3.core.Jdbi;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Parses CSV files and applies rows to a document type through {@link DocumentCommandService}.
 */
public class DocumentCsvImportService {

    private static final int ROW_ID_BATCH_SIZE = 1000;

    private final Jdbi jdbi;
    private final DocumentCommandService documentCommands;
    private final OnnoImportProperties properties;

    public DocumentCsvImportService(Jdbi jdbi, DocumentCommandService documentCommands,
                                    OnnoImportProperties properties) {
        this.jdbi = jdbi;
        this.documentCommands = documentCommands;
        this.properties = properties;
    }

    /**
     * Imports documents using a field-to-header mapping, e.g. {@code {"number":"Number"}}.
     *
     * <p>Header attributes use plain keys ({@code "customer"}); tabular-section lines use dotted
     * keys ({@code "lines.product"}). When {@code groupBy} names a CSV column, consecutive or
     * scattered rows that share its value collapse into one document — header fields come from the
     * group's first row and every row contributes one line to each mapped tabular section. Without
     * {@code groupBy}, each CSV row becomes its own document (with a single tabular line per section
     * when tabular fields are mapped).
     */
    public ImportResult importDocuments(DocumentDescriptor desc, byte[] csv, String charsetName,
                                        Map<String, String> mapping, DocumentImportMode mode,
                                        boolean dryRun, boolean postAfterImport, String groupBy,
                                        AccessSubject subject) {
        if (mapping == null || mapping.isEmpty()) {
            throw new InvalidRequestException("Mapping is required");
        }

        int total = 0;
        int created = 0;
        int updated = 0;
        int posted = 0;
        List<ImportRowError> errors = new ArrayList<>();
        List<Integer> deferredRows = new ArrayList<>();

        try (CSVParser parser = CsvImportSupport.parse(csv, charsetName)) {
            List<String> rawHeaders = parser.getHeaderNames();
            List<String> headers = CsvImportSupport.displayHeaders(rawHeaders);
            CsvImportSupport.validateDocumentMapping(headers, mapping, desc);
            boolean grouping = groupBy != null && !groupBy.isBlank();
            if (grouping && !headers.contains(groupBy)) {
                throw new InvalidRequestException(
                        "Group-by column not found: " + groupBy);
            }

            Map<String, String> headerMapping = CsvImportSupport.headerMapping(mapping);
            Map<String, Map<String, String>> tabularMapping = CsvImportSupport.tabularMapping(mapping);
            boolean upsert = mode == DocumentImportMode.UPSERT_BY_NUMBER;
            List<String> numberHeaders = upsert && !tabularMapping.isEmpty()
                    ? numberHeaders(rawHeaders, headerMapping) : List.of();
            Set<String> lockedFields = tabularMapping.isEmpty() ? Set.of() : documentCommands.lockedFields(desc, subject);
            Map<String, List<AttributeDescriptor>> editableColumns = new LinkedHashMap<>();
            for (var section : desc.tabularSections()) {
                if (!tabularMapping.containsKey(section.name())) continue;
                editableColumns.put(section.name(), section.attributes().stream()
                        .filter(attribute -> !lockedFields.contains(section.name() + "." + attribute.fieldName()))
                        .toList());
            }

            List<PreparedDocument> documents = groupRows(parser, rawHeaders, grouping ? groupBy : null)
                    .values().stream().map(group ->
                            prepareDocument(rawHeaders, headerMapping, tabularMapping, numberHeaders, editableColumns, group))
                    .toList();
            if (upsert && documents.size() > 1) {
                rejectOverlappingSections(desc, subject, documents, editableColumns);
            }

            for (PreparedDocument document : documents) {
                total++;
                Map<String, Object> body = document.body();
                try {
                    document.errors().throwIfAny();
                    UUID existingId = upsert ? existingIdByNumber(desc, document.number()) : null;
                    // An upsert may only update a document the importer could change by hand: an
                    // existing number outside the caller's record scope is a row error, not an overwrite.
                    if (existingId != null && !documentCommands.isWritable(desc, existingId, subject)) {
                        throw new IllegalArgumentException("Number " + document.number() + " is already in use");
                    }
                    UUID affectedId = existingId;
                    if (dryRun) {
                        if (!documentCommands.validateForImport(desc, existingId, body, subject)) {
                            deferredRows.add(document.firstRow());
                            continue;
                        }
                        if (postAfterImport) posted++;
                    } else {
                        Map<String, Object> saved;
                        if (existingId == null) {
                            saved = documentCommands.create(desc, body, subject);
                            affectedId = idFrom(saved);
                        } else {
                            saved = documentCommands.update(desc, existingId, body, subject);
                            affectedId = idFrom(saved);
                            if (affectedId == null) {
                                affectedId = existingId;
                            }
                        }
                        if (postAfterImport && affectedId != null) {
                            documentCommands.post(desc, affectedId, subject);
                            posted++;
                        }
                    }

                    if (existingId == null) {
                        created++;
                    } else {
                        updated++;
                    }
                } catch (Exception e) {
                    errors.add(CsvImportSupport.rowError(document.firstRow(), e));
                }
            }
        } catch (OnnoException e) {
            throw e;
        } catch (Exception e) {
            throw new InvalidRequestException(
                    "Could not import CSV: " + e.getMessage(), e);
        }

        return new ImportResult("document", desc.logicalName(), mode.name(), dryRun, total,
                created, updated, posted, errors.size(), errors, deferredRows);
    }

    /** A document's worth of CSV rows, plus the 1-based data-row number of its first line. */
    private record DocumentGroup(int firstRow, List<CSVRecord> rows) {
    }

    private record PreparedDocument(int firstRow, String number, Map<String, Object> header,
                                    Map<String, List<Map<String, Object>>> sections,
                                    Set<DocumentSection> targets, ValidationErrors errors) {
        Map<String, Object> body() {
            Map<String, Object> body = new LinkedHashMap<>(header);
            body.putAll(sections);
            return body;
        }
    }

    private record DocumentSection(String number, String section) {
    }

    private record StoredRowOwner(UUID documentId, String documentNumber) {
    }

    /** Detect split replacements before any group can write a partial section. */
    private void rejectOverlappingSections(DocumentDescriptor desc, AccessSubject subject,
                                            List<PreparedDocument> documents,
                                            Map<String, List<AttributeDescriptor>> editableColumns) {
        Map<DocumentSection, Map<Integer, PreparedDocument>> replacements = new LinkedHashMap<>();
        for (PreparedDocument document : documents) {
            for (DocumentSection target : document.targets()) {
                replacements.computeIfAbsent(target, key -> new LinkedHashMap<>()).put(document.firstRow(), document);
            }
        }
        addStoredRowTargets(desc, subject, documents, editableColumns, replacements);
        replacements.forEach((target, groups) -> {
            if (groups.size() < 2) return;
            for (PreparedDocument group : groups.values()) {
                group.errors().field(target.section(), "Keep all rows for document " + target.number()
                        + " and this section in one CSV group");
            }
        });
    }

    /**
     * A line with a blank number can still refer to another document through its stored row ID.
     * Only add claims for write-scoped documents and sections already targeted by this import.
     */
    private void addStoredRowTargets(DocumentDescriptor desc, AccessSubject subject, List<PreparedDocument> documents,
                                     Map<String, List<AttributeDescriptor>> editableColumns,
                                     Map<DocumentSection, Map<Integer, PreparedDocument>> replacements) {
        if (replacements.isEmpty()) return;
        Map<UUID, Boolean> writable = new HashMap<>();
        for (var section : desc.tabularSections()) {
            var editable = editableColumns.get(section.name());
            if (editable == null || editable.size() == section.attributes().size()) continue;
            Map<UUID, List<PreparedDocument>> references = new LinkedHashMap<>();
            for (PreparedDocument document : documents) {
                for (var line : document.sections().getOrDefault(section.name(), List.of())) {
                    if (!(line.get("id") instanceof String rawId)) continue;
                    try {
                        UUID rowId = UUID.fromString(rawId);
                        references.computeIfAbsent(rowId, key -> new ArrayList<>()).add(document);
                    } catch (IllegalArgumentException invalid) {
                        // The command service reports malformed and unknown IDs on their input lines.
                    }
                }
            }
            if (references.isEmpty()) continue;
            storedRowOwners(desc, section, List.copyOf(references.keySet())).forEach((rowId, owner) -> {
                var groups = replacements.get(new DocumentSection(owner.documentNumber(), section.name()));
                var referringGroups = references.get(rowId);
                if (groups == null || referringGroups.stream().allMatch(group -> groups.containsKey(group.firstRow()))) {
                    return;
                }
                if (writable.computeIfAbsent(owner.documentId(), id -> documentCommands.isWritable(desc, id, subject))) {
                    referringGroups.forEach(group -> groups.putIfAbsent(group.firstRow(), group));
                }
            });
        }
    }

    private Map<UUID, StoredRowOwner> storedRowOwners(DocumentDescriptor desc, TabularSectionDescriptor section,
                                                     List<UUID> rowIds) {
        return jdbi.withHandle(handle -> {
            Map<UUID, StoredRowOwner> owners = new LinkedHashMap<>();
            for (int start = 0; start < rowIds.size(); start += ROW_ID_BATCH_SIZE) {
                handle.createQuery("SELECT r._id AS row_id, d._id AS document_id, d._number AS document_number"
                                + " FROM " + section.tableName() + " r"
                                + " JOIN " + desc.tableName() + " d ON d._id = r._parent_id"
                                + " WHERE d._deletion_mark = false AND r._id IN (<ids>)")
                        .bindList("ids", rowIds.subList(start, Math.min(start + ROW_ID_BATCH_SIZE, rowIds.size())))
                        .map((rs, ctx) -> Map.entry(rs.getObject("row_id", UUID.class),
                                new StoredRowOwner(rs.getObject("document_id", UUID.class), rs.getString("document_number"))))
                        .forEach(entry -> owners.put(entry.getKey(), entry.getValue()));
            }
            return owners;
        });
    }

    /**
     * Buckets CSV records into documents. With a {@code groupColumn}, records sharing that column's
     * value join the same document (first-seen order preserved); without one, every record is its
     * own single-row document. Enforces the configured max-row limit on the raw input.
     */
    private Map<String, DocumentGroup> groupRows(CSVParser parser, List<String> rawHeaders,
                                                 String groupColumn) {
        Map<String, DocumentGroup> groups = new LinkedHashMap<>();
        int rawRow = 0;
        for (CSVRecord record : parser) {
            rawRow++;
            if (rawRow > properties.getMaxRows()) {
                throw new InvalidRequestException(
                        "CSV has more than " + properties.getMaxRows() + " rows");
            }
            String key;
            if (groupColumn != null) {
                String value = record.get(CsvImportSupport.rawHeader(rawHeaders, groupColumn));
                key = value == null ? "" : value;
            } else {
                key = Integer.toString(rawRow);
            }
            int firstRow = rawRow;
            groups.computeIfAbsent(key, k -> new DocumentGroup(firstRow, new ArrayList<>()))
                    .rows().add(record);
        }
        return groups;
    }

    private static List<String> numberHeaders(List<String> rawHeaders, Map<String, String> headerMapping) {
        return List.of("number", "_number").stream()
                .map(headerMapping::get)
                .filter(header -> header != null && !header.isBlank())
                .map(header -> CsvImportSupport.rawHeader(rawHeaders, header))
                .distinct()
                .toList();
    }

    /** Assembles a command-service body: header fields from the first row, tabular lines from all. */
    private static PreparedDocument prepareDocument(List<String> rawHeaders, Map<String, String> headerMapping,
                                                     Map<String, Map<String, String>> tabularMapping,
                                                     List<String> numberHeaders,
                                                     Map<String, List<AttributeDescriptor>> editableColumns,
                                                     DocumentGroup group) {
        Map<String, Object> header = CsvImportSupport.body(rawHeaders, headerMapping, group.rows().getFirst());
        String number = (String) header.getOrDefault("number", header.get("_number"));
        var errors = new ValidationErrors();
        Map<String, List<Map<String, Object>>> sections = new LinkedHashMap<>();
        Set<DocumentSection> targets = new LinkedHashSet<>();
        boolean mixedNumbers = false;
        for (CSVRecord row : group.rows()) {
            List<String> rowNumbers = numberHeaders.stream().map(row::get)
                    .filter(value -> value != null && !value.isBlank()).distinct().toList();
            mixedNumbers |= rowNumbers.stream().anyMatch(value -> !value.equals(number));
            for (Map.Entry<String, Map<String, String>> section : tabularMapping.entrySet()) {
                Map<String, Object> line = CsvImportSupport.tabularRow(rawHeaders, section.getValue(), row);
                if (line == null) continue;
                String name = section.getKey();
                List<Map<String, Object>> lines = sections.computeIfAbsent(name, key -> new ArrayList<>());
                if (line.containsKey("id") && editableColumns.get(name).stream().noneMatch(attribute -> {
                    Object value = line.get(attribute.fieldName());
                    return value != null && !(attribute.secret() && SecretRedactor.SET.equals(value));
                })) {
                    errors.field(name + "[" + lines.size() + "].id",
                            "A row id requires at least one populated editable tabular field");
                }
                lines.add(line);
                // Include every number referenced by a populated line, even in a rejected group.
                // Another group for one of these numbers must not write an incomplete section.
                if (!numberHeaders.isEmpty() && number != null) targets.add(new DocumentSection(number, name));
                rowNumbers.forEach(rowNumber -> targets.add(new DocumentSection(rowNumber, name)));
            }
        }
        if (mixedNumbers && !sections.isEmpty()) {
            errors.field("number", "Document numbers in a CSV group with tabular rows must match the first row");
        }
        return new PreparedDocument(group.firstRow(), number, header, sections, targets, errors);
    }

    private UUID existingIdByNumber(DocumentDescriptor desc, String number) {
        if (number == null) return null;
        return jdbi.withHandle(h ->
                h.createQuery("SELECT _id FROM " + desc.tableName() +
                                " WHERE _deletion_mark = false AND _number = :number")
                        .bind("number", number)
                        .mapTo(UUID.class)
                        .findOne()
                        .orElse(null));
    }

    private UUID idFrom(Map<String, Object> row) {
        if (row == null) {
            return null;
        }
        Object id = row.get("_id");
        if (id == null) {
            id = row.get("id");
        }
        if (id == null) {
            return null;
        }
        return ValueConverter.toUuid(id);
    }
}
