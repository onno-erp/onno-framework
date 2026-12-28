package su.onno.service;

import su.onno.metadata.AttributeDescriptor;
import su.onno.metadata.EnumerationDescriptor;
import su.onno.metadata.EnumerationValueDescriptor;
import su.onno.metadata.MetadataRegistry;
import su.onno.repository.EnumerationPersistence;
import su.onno.types.Ref;
import su.onno.types.PolyRef;

import java.lang.reflect.Field;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Builds the seed row for a <em>new</em>-entity form so a domain field initializer pre-fills it
 * (issue #181). A blank New form ignored declared defaults — {@code private OrderStatus status =
 * OrderStatus.NEW} never reached the UI because no instance was ever constructed. Here we build a
 * fresh instance via the no-arg constructor (running those initializers), then serialize each
 * attribute's resulting value into the same column-keyed, loose JSON shape the read path emits:
 * {@link Ref}/enum → its id {@link UUID}, temporals → ISO string, everything else verbatim. The
 * caller resolves the ref/enum columns afterwards (so a default's label shows), exactly like an
 * edit form's initial row from {@code CatalogQueryService.get}.
 *
 * <p>This mirrors the loose-value conversion {@link WriteLifecycle#looseValue} runs on the write
 * path — kept separate so seeding a form (read side) doesn't drag in the secret cipher and write
 * hooks. Only values a plain field initializer can express are seeded; a {@code Ref} default (whose
 * id isn't known at compile time) can't be a literal initializer, so it stays unset here.
 */
final class NewEntityDefaults {

    private NewEntityDefaults() {
    }

    /**
     * Column-keyed default values from a fresh instance of {@code javaClass}, skipping nulls (a
     * field with no initializer) and secrets (a secret never carries an exposable default). An
     * unconstructable class (no usable no-arg constructor) yields an empty map — the New form is
     * blank, exactly as before.
     */
    static Map<String, Object> columnValues(Class<?> javaClass, List<AttributeDescriptor> attributes,
                                            MetadataRegistry registry) {
        Map<String, Object> row = new LinkedHashMap<>();
        Object entity = instantiate(javaClass);
        if (entity == null) {
            return row;
        }
        for (AttributeDescriptor attr : attributes) {
            if (attr.secret()) {
                continue;
            }
            Object value = looseValue(readField(entity, attr.fieldName()), registry);
            if (value != null) {
                row.put(attr.columnName(), value);
            }
        }
        return row;
    }

    /**
     * Overlay caller-supplied initial values (from the New-form navigation query, e.g. a calendar
     * widget deep-linking a dragged slot) onto a seed {@code row}. Applied <em>before</em> the caller
     * runs ref/enum resolution, so an injected {@link Ref}/enum id resolves to a label exactly like a
     * declared default. Keys are matched by attribute {@code fieldName} (what the write path and
     * widgets use) and written under {@code columnName} (what the seed row / read side uses), in the
     * same loose shape {@link #columnValues} emits: {@link Ref} → id {@link UUID}, enum (by constant
     * name or id) → id {@link UUID}, {@link LocalDateTime} as a canonical offset-free ISO string,
     * booleans as booleans, everything else the raw string.
     * Unknown keys, secrets, and values that can't be coerced are skipped, never errored — a
     * malformed deep link degrades to a blank field.
     */
    static void applyPrefill(Map<String, Object> row, List<AttributeDescriptor> attributes,
                             Map<String, String> prefill) {
        if (prefill == null || prefill.isEmpty()) {
            return;
        }
        Map<String, AttributeDescriptor> byField = new HashMap<>();
        for (AttributeDescriptor attr : attributes) {
            byField.put(attr.fieldName(), attr);
        }
        for (Map.Entry<String, String> entry : prefill.entrySet()) {
            AttributeDescriptor attr = byField.get(entry.getKey());
            String value = entry.getValue();
            if (attr == null || attr.secret() || value == null || value.isBlank()) {
                continue;
            }
            Object coerced;
            if (attr.isPolymorphicRef()) {
                try {
                    coerced = PolyRef.parse(value.trim()).externalForm();
                } catch (IllegalArgumentException invalidRef) {
                    continue;
                }
            } else if (attr.javaType().isEnum()) {
                // The constant name or the stored id; either seeds the id the read side uses.
                @SuppressWarnings("unchecked")
                Class<? extends Enum<?>> enumType = (Class<? extends Enum<?>>) attr.javaType();
                var constant = EnumerationPersistence.fromNameOrId(enumType, value);
                if (constant.isEmpty()) {
                    continue;
                }
                coerced = EnumerationPersistence.resolveId(enumType, constant.get());
            } else if (attr.isRef()) {
                try {
                    coerced = UUID.fromString(value.trim());
                } catch (IllegalArgumentException notAUuid) {
                    continue;
                }
            } else if (attr.javaType() == LocalDateTime.class) {
                try {
                    coerced = TemporalValues.toWriteLocalDateTime(value.trim()).toString();
                } catch (IllegalArgumentException invalidDateTime) {
                    continue;
                }
            } else if (attr.javaType() == java.time.LocalTime.class) {
                try {
                    coerced = TemporalValues.toLocalTime(value).toString();
                } catch (IllegalArgumentException invalidTime) {
                    continue;
                }
            } else if (attr.javaType() == java.time.Instant.class) {
                try {
                    coerced = TemporalValues.toWriteInstant(value).toString();
                } catch (IllegalArgumentException invalidInstant) {
                    continue;
                }
            } else if (attr.javaType() == Boolean.class || attr.javaType() == boolean.class) {
                // A checkbox reads any non-empty text as checked, "false" included.
                if (!value.trim().equalsIgnoreCase("true") && !value.trim().equalsIgnoreCase("false")) {
                    continue;
                }
                coerced = Boolean.valueOf(value.trim());
            } else {
                // Other values are carried verbatim; the command path performs final validation.
                coerced = value;
            }
            row.put(attr.columnName(), coerced);
        }
    }

    private static Object instantiate(Class<?> javaClass) {
        try {
            var ctor = javaClass.getDeclaredConstructor();
            ctor.setAccessible(true);
            return ctor.newInstance();
        } catch (ReflectiveOperationException cannotBuild) {
            return null;
        }
    }

    /** A field value in the loose JSON-ish shape the form's {@code initial} row uses. */
    private static Object looseValue(Object value, MetadataRegistry registry) {
        if (value == null) {
            return null;
        }
        if (value instanceof Ref<?> ref) {
            return ref.id();
        }
        if (value instanceof PolyRef ref) {
            return ref.externalForm();
        }
        if (value instanceof Enum<?> constant) {
            return enumId(constant, registry);
        }
        if (value instanceof LocalDate date) {
            return date.toString();
        }
        if (value instanceof LocalDateTime dateTime) {
            return dateTime.toString();
        }
        if (value instanceof java.time.LocalTime || value instanceof java.time.Instant) {
            return value.toString();
        }
        return value;
    }

    /** The stored id of an enum constant (enums persist as the enumeration value's UUID). */
    private static UUID enumId(Enum<?> constant, MetadataRegistry registry) {
        EnumerationDescriptor desc = registry.allEnumerations().stream()
                .filter(e -> e.javaClass().equals(constant.getDeclaringClass()))
                .findFirst()
                .orElse(null);
        if (desc == null) {
            return null;
        }
        return desc.values().stream()
                .filter(v -> v.name().equals(constant.name()))
                .map(EnumerationValueDescriptor::id)
                .findFirst()
                .orElse(null);
    }

    private static Object readField(Object target, String fieldName) {
        Field field = findField(target.getClass(), fieldName);
        if (field == null) {
            return null;
        }
        field.setAccessible(true);
        try {
            return field.get(target);
        } catch (IllegalAccessException e) {
            return null;
        }
    }

    private static Field findField(Class<?> clazz, String name) {
        Class<?> current = clazz;
        while (current != null && current != Object.class) {
            try {
                return current.getDeclaredField(name);
            } catch (NoSuchFieldException e) {
                current = current.getSuperclass();
            }
        }
        return null;
    }
}
