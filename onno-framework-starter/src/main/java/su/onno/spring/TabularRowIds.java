package su.onno.spring;

import org.springframework.util.ReflectionUtils;
import su.onno.metadata.TabularSectionDescriptor;
import su.onno.model.TabularSectionRow;

import java.lang.reflect.Field;
import java.util.List;
import java.util.UUID;

/** Supplies IDs for tabular rows before the aggregate's write hook runs. */
public final class TabularRowIds {

    private TabularRowIds() {
    }

    public static void assignMissing(Object aggregate, List<TabularSectionDescriptor> sections) {
        for (var section : sections) {
            Field field = ReflectionUtils.findField(aggregate.getClass(), section.fieldName());
            if (field == null) {
                throw new IllegalStateException("Cannot find tabular section '" + section.name() + "'");
            }
            ReflectionUtils.makeAccessible(field);
            if (!(ReflectionUtils.getField(field, aggregate) instanceof List<?> rows)) continue;
            for (Object value : rows) {
                TabularSectionRow row = (TabularSectionRow) value;
                if (row != null && row.getId() == null) {
                    row.setId(UUID.randomUUID());
                }
            }
        }
    }
}
