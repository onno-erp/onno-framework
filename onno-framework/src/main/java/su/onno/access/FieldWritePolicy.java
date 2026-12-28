package su.onno.access;

import su.onno.fields.Field;
import su.onno.fields.Fields;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Consumer;

/**
 * Declares which declared business attributes generic callers may edit. System columns ({@code code},
 * {@code description}, {@code parent}, {@code folder}, {@code number}, {@code date}) are not
 * targetable here. Register the policy as a Spring bean.
 */
public record FieldWritePolicy<E>(Class<E> entity, Map<String, List<RoleKey>> fields) {
    public FieldWritePolicy {
        Objects.requireNonNull(entity, "entity");
        Map<String, List<RoleKey>> copy = new LinkedHashMap<>();
        fields.forEach((path, roles) -> copy.put(path, List.copyOf(roles)));
        fields = Map.copyOf(copy);
    }

    public static <E> FieldWritePolicy<E> of(Class<E> entity, Consumer<FieldsSpec<E>> configure) {
        var spec = new FieldsSpec<E>();
        configure.accept(spec);
        return new FieldWritePolicy<>(entity, spec.fields);
    }

    public static final class FieldsSpec<E> {
        private final Map<String, List<RoleKey>> fields = new LinkedHashMap<>();

        private FieldsSpec() {}

        public FieldRule field(Field<E, ?> getter) {
            return field(Fields.name(getter));
        }

        /** A field or a tabular-section column by its logical path, such as {@code items.price}. */
        public FieldRule field(String path) {
            return new FieldRule(fields, path);
        }
    }

    public static final class FieldRule {
        private final Map<String, List<RoleKey>> fields;
        private final String path;

        private FieldRule(Map<String, List<RoleKey>> fields, String path) {
            this.fields = fields;
            this.path = path;
        }

        /** Only trusted code may assign this value. */
        public void readOnly() {
            declare(List.of());
        }

        /** A generic caller who can write the record also needs any one of these roles. */
        public void editableBy(RoleKey... roles) {
            if (roles.length == 0) {
                throw new IllegalArgumentException("editableBy requires at least one role for " + path);
            }
            declare(List.of(roles));
        }

        private void declare(List<RoleKey> roles) {
            if (fields.putIfAbsent(path, roles) != null) {
                throw new IllegalArgumentException("Duplicate field write policy for " + path);
            }
        }
    }
}
