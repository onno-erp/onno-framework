package su.onno.service;

import su.onno.access.AccessSubject;
import su.onno.metadata.TabularSectionDescriptor;
import su.onno.validation.AttributeValidator;
import su.onno.validation.ValidationErrors;

import java.util.List;
import java.util.Map;
import java.util.Set;

/** Request-body checks for the tabular sections of a generic catalog/document write. */
final class TabularSectionWriteSupport {
    private TabularSectionWriteSupport() {}

    @SuppressWarnings("unchecked")
    static void validate(List<TabularSectionDescriptor> sections, Map<String, Object> body,
                         ValidationErrors errors, Set<String> locked, boolean isNew) {
        AttributeValidator validator = new AttributeValidator();
        for (var section : sections) {
            if (!(body.get(section.name()) instanceof List<?> rows)) continue;
            var writable = EntityBodyMapper.writable(section.attributes(), section.name() + ".", locked);
            boolean matchById = !isNew && writable.size() < section.attributes().size()
                    && writable.stream().anyMatch(a -> a.secret());
            for (int i = 0; i < rows.size(); i++) {
                if (!(rows.get(i) instanceof Map<?, ?> row)) continue;
                String path = section.name() + "[" + i + "]";
                ValidationErrors rowErrors = new ValidationErrors();
                // The mapper verifies the row ID and restores the secret. Its mask is not input text.
                var inputs = writable;
                if (matchById && (row.get("id") != null || row.get("_id") != null)) {
                    inputs = writable.stream()
                            .filter(a -> !EntityBodyMapper.isSecretSetMarker(a, row.get(a.fieldName()))).toList();
                }
                validator.validate((Map<String, Object>) row, inputs, rowErrors);
                rowErrors.fieldErrors().forEach((field, messages) ->
                        messages.forEach(message -> errors.field(path + "." + field, message)));
            }
        }
    }

    @SuppressWarnings("unchecked")
    static void requireReadableRefs(List<TabularSectionDescriptor> sections, Map<String, Object> body,
                                    RecordWriteGuard guard, AccessSubject subject, Set<String> locked) {
        for (var section : sections) {
            if (!(body.get(section.name()) instanceof List<?> rows)) continue;
            var writable = EntityBodyMapper.writable(section.attributes(), section.name() + ".", locked);
            for (Object row : rows) {
                if (row instanceof Map<?, ?> values) {
                    guard.requireReadableRefs(writable, (Map<String, Object>) values, subject);
                }
            }
        }
    }
}
