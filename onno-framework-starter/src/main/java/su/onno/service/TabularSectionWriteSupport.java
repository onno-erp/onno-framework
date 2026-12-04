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
                         ValidationErrors errors, Set<String> locked) {
        AttributeValidator validator = new AttributeValidator();
        for (var section : sections) {
            if (!body.containsKey(section.name())) continue;
            if (!(body.get(section.name()) instanceof List<?> rows)) {
                errors.field(section.name(), "Expected a list of rows");
                continue;
            }
            var writable = EntityBodyMapper.writable(section.attributes(), section.name() + ".", locked);
            for (int i = 0; i < rows.size(); i++) {
                String path = section.name() + "[" + i + "]";
                if (!(rows.get(i) instanceof Map<?, ?> row)) {
                    errors.field(path, "Expected a row object");
                    continue;
                }
                ValidationErrors rowErrors = new ValidationErrors();
                validator.validate((Map<String, Object>) row, writable, rowErrors);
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
