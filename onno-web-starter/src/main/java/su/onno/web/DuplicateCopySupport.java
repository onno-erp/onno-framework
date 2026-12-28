package su.onno.web;

import org.springframework.beans.factory.ObjectProvider;
import su.onno.metadata.AttributeDescriptor;
import su.onno.metadata.TabularSectionDescriptor;
import su.onno.web.media.MediaProperties;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Shared filtering rules for cloning record payloads without identity, media or locked fields. */
final class DuplicateCopySupport {
    private DuplicateCopySupport() {}

    static boolean allColumnsLocked(TabularSectionDescriptor section, Set<String> locked) {
        if (section.attributes().isEmpty()) return false;
        String prefix = section.name() + ".";
        return section.attributes().stream().allMatch(attr -> locked.contains(prefix + attr.fieldName()));
    }

    /** An uploaded file belongs to the source record (its permissions/lifetime follow it), so copies drop it. */
    static boolean isMediaReference(Object value, ObjectProvider<MediaProperties> mediaProperties) {
        if (value == null) return false;
        MediaProperties media = mediaProperties == null ? null : mediaProperties.getIfAvailable();
        return media != null && media.holdsReference(value);
    }

    static boolean copiedAttribute(AttributeDescriptor attr, Object value, String prefix, Set<String> locked,
                                   ObjectProvider<MediaProperties> mediaProperties) {
        return value != null
                && !attr.secret()
                && !locked.contains(prefix + attr.fieldName())
                && !isMediaReference(value, mediaProperties);
    }

    static void copyWriteBody(Map<String, Object> row, List<AttributeDescriptor> attributes,
                              List<TabularSectionDescriptor> sections, Set<String> locked,
                              ObjectProvider<MediaProperties> mediaProperties, Map<String, Object> body) {
        for (AttributeDescriptor attr : attributes) {
            Object value = row.get(attr.columnName());
            if (copiedAttribute(attr, value, "", locked, mediaProperties)) {
                body.put(attr.fieldName(), value);
            }
        }
        for (TabularSectionDescriptor section : sections) {
            if (!(row.get(section.name()) instanceof List<?> rows)) continue;
            if (allColumnsLocked(section, locked)) {
                body.put(section.name(), List.of());
                continue;
            }
            String prefix = section.name() + ".";
            List<Map<String, Object>> copies = new ArrayList<>();
            for (Object value : rows) {
                if (!(value instanceof Map<?, ?> source)) continue;
                Map<String, Object> copy = new LinkedHashMap<>();
                for (AttributeDescriptor attr : section.attributes()) {
                    Object cell = source.get(attr.columnName());
                    if (copiedAttribute(attr, cell, prefix, locked, mediaProperties)) {
                        copy.put(attr.fieldName(), cell);
                    }
                }
                copies.add(copy);
            }
            body.put(section.name(), copies);
        }
    }
}
