package su.onno.importer;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.util.List;

/**
 * Summary of a CSV import run.
 */
public record ImportResult(
        String entityType,
        String name,
        String mode,
        boolean dryRun,
        int totalRows,
        int created,
        int updated,
        int posted,
        int failed,
        List<ImportRowError> errors,
        @JsonInclude(JsonInclude.Include.NON_EMPTY) List<Integer> deferredRows
) {
    public ImportResult(String entityType, String name, String mode, boolean dryRun, int totalRows,
                        int created, int updated, int posted, int failed, List<ImportRowError> errors) {
        this(entityType, name, mode, dryRun, totalRows, created, updated, posted, failed, errors, List.of());
    }

    public ImportResult {
        deferredRows = deferredRows == null ? List.of() : List.copyOf(deferredRows);
    }
}
