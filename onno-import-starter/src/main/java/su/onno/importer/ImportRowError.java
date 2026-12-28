package su.onno.importer;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.util.List;
import java.util.Map;

/**
 * One failed CSV row, using 1-based data-row numbering (header is not counted).
 */
public record ImportRowError(
        int row,
        String message,
        @JsonInclude(JsonInclude.Include.NON_EMPTY) Map<String, List<String>> fieldErrors
) {
    public ImportRowError(int row, String message) {
        this(row, message, Map.of());
    }
}
