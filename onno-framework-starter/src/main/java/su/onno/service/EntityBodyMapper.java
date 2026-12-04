package su.onno.service;

import su.onno.lifecycle.BeforeWriteHandler;
import su.onno.lifecycle.OnFillingHandler;
import su.onno.metadata.AttributeDescriptor;
import su.onno.metadata.MetadataRegistry;
import su.onno.metadata.ReferenceTargetDescriptor;
import su.onno.model.TabularSectionRow;
import su.onno.metadata.TabularSectionDescriptor;
import su.onno.repository.EnumerationPersistence;
import su.onno.rules.BusinessRuleValidator;
import su.onno.security.SecretRedactor;
import su.onno.types.PolyRef;
import su.onno.types.Ref;
import su.onno.validation.ValidationErrors;

import java.lang.reflect.Field;
import java.lang.reflect.ParameterizedType;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/**
 * Maps a generic write's request body onto the typed catalog/document it describes, so the command
 * services can save that entity through {@link EntityStore} like any typed repository caller.
 * The body uses the API's loose shapes — a {@link Ref} or enum as its id, a {@link PolyRef} as
 * {@code "type|id"} or {@code {type, id}}, temporals as ISO strings — and each present attribute is
 * coerced to its field type. A value that does not coerce becomes a field error rather than being
 * dropped; a secret sent as the read-side "set" sentinel keeps the stored value. An enum may also be
 * sent as its constant name ({@link EnumerationPersistence#fromNameOrId}).
 *
 * <p>It also runs the pre-save hooks for a dry-run validate, which never reaches the store.
 */
class EntityBodyMapper {

    private static final Object KEEP_VALUE = new Object();
    private final MetadataRegistry registry;
    private final BusinessRuleValidator businessRuleValidator = new BusinessRuleValidator();

    EntityBodyMapper(MetadataRegistry registry) {
        this.registry = registry;
    }

    /** A new instance of an entity or row class through its no-arg constructor. */
    static <T> T instantiate(Class<T> type) {
        try {
            var constructor = type.getDeclaredConstructor();
            constructor.setAccessible(true);
            return constructor.newInstance();
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException(type.getName() + " needs a no-arg constructor to be written"
                    + " through the generic API", e);
        }
    }

    /** Set each attribute present in {@code body} on {@code entity}, recording coercion failures. */
    void applyBody(Object entity, List<AttributeDescriptor> attributes, Map<String, Object> body,
                   ValidationErrors errors) {
        applyBody(entity, attributes, body, errors, Set.of());
    }

    void applyBody(Object entity, List<AttributeDescriptor> attributes, Map<String, Object> body,
                   ValidationErrors errors, Set<String> locked) {
        for (AttributeDescriptor attr : attributes) {
            if (!body.containsKey(attr.fieldName())) {
                continue;
            }
            Object raw = body.get(attr.fieldName());
            if (attr.secret() && SecretRedactor.SET.equals(raw)) {
                continue;
            }
            if (locked.contains(attr.fieldName())) {
                if (!unchanged(entity, attr, raw)) {
                    errors.field(attr.fieldName(), attr.displayName() + " is read-only");
                }
                continue;
            }
            try {
                Field field = requireField(entity.getClass(), attr.fieldName());
                Object value = fieldValue(field, attr, raw);
                if (value != KEEP_VALUE) set(field, entity, value);
            } catch (ServiceException refused) {
                throw refused;
            } catch (InvalidValue invalid) {
                errors.field(attr.fieldName(), invalid.getMessage());
            } catch (RuntimeException badValue) {
                String temporal = TemporalValues.writeMessage(attr.javaType());
                errors.field(attr.fieldName(), temporal != null
                        ? attr.displayName() + " " + temporal
                        : attr.displayName() + " is not a valid value");
            }
        }
    }

    /**
     * Replace each tabular section present in {@code body}. For protected columns, retain values
     * from the matching stored row. A row's coercion failure
     * is keyed {@code section[index].field}, like the section's other row errors, so it never lands
     * on a header field of the same name.
     */
    @SuppressWarnings("unchecked")
    void applySections(Object entity, List<TabularSectionDescriptor> sections, Map<String, Object> body,
                       ValidationErrors errors, Set<String> locked, boolean isNew) {
        for (TabularSectionDescriptor ts : sections) {
            if (!(body.get(ts.name()) instanceof List<?> rows)) {
                continue;
            }
            Field sectionField = requireField(entity.getClass(), ts.fieldName());
            List<AttributeDescriptor> protectedColumns = ts.attributes().stream()
                    .filter(attr -> locked.contains(ts.name() + "." + attr.fieldName())).toList();
            Set<String> names = new HashSet<>();
            protectedColumns.forEach(attr -> names.add(attr.fieldName()));
            List<AttributeDescriptor> writable = writable(ts.attributes(), "", names);
            List<?> stored = !isNew && !protectedColumns.isEmpty() && get(sectionField, entity) instanceof List<?> list
                    ? list : List.of();
            Map<UUID, TabularSectionRow> byId = new HashMap<>();
            for (Object value : stored) {
                TabularSectionRow row = (TabularSectionRow) value;
                byId.put(row.getId(), row);
            }
            Set<UUID> matched = new HashSet<>();
            List<TabularSectionRow> built = new ArrayList<>();
            for (int i = 0; i < rows.size(); i++) {
                if (rows.get(i) instanceof Map<?, ?> rowBody) {
                    TabularSectionRow row;
                    try {
                        row = (TabularSectionRow) instantiate(ts.rowClass());
                    } catch (IllegalStateException | ExceptionInInitializerError cannotBuild) {
                        throw new IllegalStateException(
                                "Cannot construct row for tabular section '" + ts.name() + "'", cannotBuild);
                    }
                    ValidationErrors rowErrors = new ValidationErrors();
                    if (!isNew && !protectedColumns.isEmpty()) {
                        TabularSectionRow baseline = storedRow(rowBody, i, stored, byId, matched, rowErrors);
                        if (baseline != null) {
                            row.setId(baseline.getId());
                            for (AttributeDescriptor attr : protectedColumns) {
                                Field field = requireField(ts.rowClass(), attr.fieldName());
                                set(field, row, get(field, baseline));
                            }
                            applyBody(row, protectedColumns, (Map<String, Object>) rowBody, rowErrors, names);
                        }
                    }
                    applyBody(row, writable, (Map<String, Object>) rowBody, rowErrors);
                    String path = ts.name() + "[" + i + "]";
                    rowErrors.fieldErrors().forEach((field, messages) ->
                            messages.forEach(message -> errors.field(path + "." + field, message)));
                    rowErrors.formErrors().forEach(errors::form);
                    built.add(row);
                }
            }
            set(sectionField, entity, built);
        }
    }

    static List<AttributeDescriptor> writable(List<AttributeDescriptor> attributes, String prefix, Set<String> locked) {
        if (locked.isEmpty()) return attributes;
        return attributes.stream().filter(attr -> !locked.contains(prefix + attr.fieldName())).toList();
    }

    private static TabularSectionRow storedRow(Map<?, ?> body, int index, List<?> stored,
                                                Map<UUID, TabularSectionRow> byId, Set<UUID> matched,
                                                ValidationErrors errors) {
        TabularSectionRow baseline;
        if (body.containsKey("id") || body.containsKey("_id")) {
            Object id = body.containsKey("id") ? body.get("id") : body.get("_id");
            if (id == null) return null;
            try {
                baseline = byId.get(toUuid(id));
            } catch (IllegalArgumentException invalid) {
                baseline = null;
            }
            if (baseline == null) {
                errors.field("id", "Unknown row id");
                return null;
            }
        } else {
            // Legacy payloads address rows by their position. Use an explicit null id for a new row.
            baseline = index < stored.size() ? (TabularSectionRow) stored.get(index) : null;
        }
        if (baseline != null && !matched.add(baseline.getId())) {
            errors.field("id", "Row id is used more than once");
            return null;
        }
        return baseline;
    }

    private boolean unchanged(Object entity, AttributeDescriptor attr, Object raw) {
        Field field = requireField(entity.getClass(), attr.fieldName());
        Object stored = get(field, entity);
        if (Objects.equals(stored, raw)) return true;
        try {
            Object value = fieldValue(field, attr, raw);
            if (stored instanceof BigDecimal old && value instanceof BigDecimal submitted) {
                return old.compareTo(submitted) == 0;
            }
            return Objects.deepEquals(stored, value);
        } catch (RuntimeException invalid) {
            return false;
        }
    }

    /**
     * The pre-save lifecycle for a dry-run validate: {@code onFilling()} (new only), then
     * {@code beforeWrite()}, then the business rules on the result. A hook crashing on a half-filled
     * form is swallowed — the real save runs it again and surfaces the failure.
     */
    void dryRun(Object entity, boolean isNew, ValidationErrors errors) {
        try {
            if (isNew && entity instanceof OnFillingHandler handler) {
                handler.onFilling();
            }
            if (entity instanceof BeforeWriteHandler handler) {
                handler.beforeWrite();
            }
            businessRuleValidator.collect(entity, errors);
        } catch (RuntimeException hookCrashedOnPartialInput) {
            // report what was collected; the actual write re-runs and surfaces this
        }
    }

    @SuppressWarnings("unchecked")
    private Object fieldValue(Field field, AttributeDescriptor attr, Object value) {
        Class<?> type = field.getType();
        if (value == null || "".equals(value)) {
            return type.isPrimitive() ? KEEP_VALUE : null;
        }
        Object typed;
        if (PolyRef.class.isAssignableFrom(type)) {
            typed = polymorphicRef(attr, value);
        } else if (Ref.class.isAssignableFrom(type)) {
            if (!(field.getGenericType() instanceof ParameterizedType pt)) {
                return KEEP_VALUE;
            }
            typed = Ref.of((Class<?>) pt.getActualTypeArguments()[0], toUuid(value));
        } else if (type == BigDecimal.class) {
            typed = value instanceof BigDecimal bd ? bd : new BigDecimal(value.toString());
        } else if (type == String.class) {
            typed = value.toString();
        } else if (type == int.class || type == Integer.class) {
            typed = value instanceof Number n ? n.intValue() : Integer.parseInt(value.toString());
        } else if (type == long.class || type == Long.class) {
            typed = value instanceof Number n ? n.longValue() : Long.parseLong(value.toString());
        } else if (type == double.class || type == Double.class) {
            typed = value instanceof Number n ? n.doubleValue() : Double.parseDouble(value.toString());
        } else if (type == float.class || type == Float.class) {
            typed = value instanceof Number n ? n.floatValue() : Float.parseFloat(value.toString());
        } else if (type == boolean.class || type == Boolean.class) {
            typed = value instanceof Boolean b ? b : Boolean.parseBoolean(value.toString());
        } else if (type == LocalDate.class) {
            typed = TemporalValues.toLocalDate(value);
        } else if (type == LocalDateTime.class) {
            typed = TemporalValues.toWriteLocalDateTime(value);
        } else if (type == java.time.LocalTime.class) {
            typed = TemporalValues.toLocalTime(value);
        } else if (type == java.time.Instant.class) {
            typed = TemporalValues.toWriteInstant(value);
        } else if (type == UUID.class) {
            typed = toUuid(value);
        } else if (type.isEnum()) {
            typed = enumConstant((Class<? extends Enum<?>>) type, attr, value);
        } else {
            typed = value;
        }
        return typed;
    }

    /**
     * A polymorphic reference from {@code "type|id"}, a {@link PolyRef}, or {@code {type, id}} where
     * the type may be the target's logical name. The type must be one the attribute allows.
     */
    private static PolyRef polymorphicRef(AttributeDescriptor attr, Object value) {
        PolyRef ref;
        if (value instanceof PolyRef given) {
            ref = given;
        } else if (value instanceof Map<?, ?> map) {
            Object typeValue = map.get("type");
            Object idValue = map.get("id");
            if (typeValue == null || idValue == null) {
                throw new ServiceException(ServiceException.Status.BAD_REQUEST,
                        "Polymorphic reference requires type and id");
            }
            String type = typeValue.toString();
            String javaType = attr.refTargets().stream()
                    .filter(target -> target.javaTypeName().equals(type) || target.logicalName().equals(type))
                    .map(ReferenceTargetDescriptor::javaTypeName)
                    .findFirst()
                    .orElse(type);
            ref = PolyRef.parse(javaType + "|" + idValue);
        } else {
            ref = PolyRef.parse(value.toString());
        }
        boolean allowed = attr.refTargets().stream()
                .anyMatch(target -> target.javaTypeName().equals(ref.type().getName()));
        if (!allowed) {
            throw new ServiceException(ServiceException.Status.BAD_REQUEST,
                    "Reference type " + ref.type().getName() + " is not allowed for " + attr.fieldName());
        }
        return ref;
    }

    /**
     * The constant of a registered {@code @Enumeration} that {@code value} names, by constant name or
     * stored id ({@link EnumerationPersistence#fromNameOrId}). A value naming none is an
     * {@link InvalidValue} that lists the accepted names.
     */
    private Enum<?> enumConstant(Class<? extends Enum<?>> type, AttributeDescriptor attr, Object value) {
        boolean registered = registry.allEnumerations().stream().anyMatch(e -> e.javaClass().equals(type));
        if (!registered) {
            throw new IllegalArgumentException(type.getName() + " is not a registered @Enumeration");
        }
        return EnumerationPersistence.fromNameOrId(type, value).orElseThrow(() -> new InvalidValue(
                attr.displayName() + " must be one of " + EnumValues.names(type)));
    }

    /** A rejected value whose message is already the field error to show. */
    private static final class InvalidValue extends IllegalArgumentException {
        InvalidValue(String message) {
            super(message);
        }
    }

    private static UUID toUuid(Object value) {
        return value instanceof UUID u ? u : UUID.fromString(value.toString());
    }

    private static void set(Field field, Object target, Object value) {
        try {
            field.setAccessible(true);
            field.set(target, value);
        } catch (IllegalAccessException unreachable) {
            throw new IllegalStateException(unreachable);
        }
    }

    private static Object get(Field field, Object target) {
        try {
            field.setAccessible(true);
            return field.get(target);
        } catch (IllegalAccessException unreachable) {
            throw new IllegalStateException(unreachable);
        }
    }

    private static Field requireField(Class<?> type, String name) {
        Field field = findField(type, name);
        if (field == null) {
            throw new IllegalStateException("Missing field " + name + " on " + type.getName());
        }
        return field;
    }

    private static Field findField(Class<?> type, String name) {
        for (Class<?> current = type; current != null && current != Object.class; current = current.getSuperclass()) {
            try {
                return current.getDeclaredField(name);
            } catch (NoSuchFieldException e) {
                // continue through inherited business fields
            }
        }
        return null;
    }
}
