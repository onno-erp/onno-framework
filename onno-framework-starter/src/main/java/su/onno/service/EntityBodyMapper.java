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
import su.onno.rules.HasBusinessRules;
import su.onno.security.SecretRedactor;
import su.onno.spring.TabularRowIds;
import su.onno.types.PolyRef;
import su.onno.types.Ref;
import su.onno.validation.AttributeValidator;
import su.onno.validation.BeanValidation;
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
import java.util.function.BooleanSupplier;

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
    private final AttributeValidator attributeValidator = new AttributeValidator();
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
            if (isSecretSetMarker(attr, raw)) {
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
     * Replace each tabular section present in {@code body}. Retain protected values and masked
     * secrets echoed by the caller from the matching stored row. A row's coercion failure
     * is keyed {@code section[index].field}, like the section's other row errors, so it never lands
     * on a header field of the same name.
     */
    @SuppressWarnings("unchecked")
    void applySections(Object entity, List<TabularSectionDescriptor> sections, Map<String, Object> body,
                       ValidationErrors errors, Set<String> locked, boolean isNew) {
        for (TabularSectionDescriptor ts : sections) {
            if (!body.containsKey(ts.name())) continue;
            if (!(body.get(ts.name()) instanceof List<?> rows)) {
                errors.field(ts.name(), "Expected a list of rows");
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
            boolean invalidReplacement = false;
            for (int i = 0; i < rows.size(); i++) {
                String path = ts.name() + "[" + i + "]";
                if (!(rows.get(i) instanceof Map<?, ?> rowBody)) {
                    errors.field(path, "Expected a row object");
                    invalidReplacement = true;
                    continue;
                }
                TabularSectionRow row;
                try {
                    row = (TabularSectionRow) instantiate(ts.rowClass());
                } catch (IllegalStateException | ExceptionInInitializerError cannotBuild) {
                    throw new IllegalStateException(
                            "Cannot construct row for tabular section '" + ts.name() + "'", cannotBuild);
                }
                ValidationErrors rowErrors = new ValidationErrors();
                if (!isNew && !protectedColumns.isEmpty()) {
                    TabularSectionRow baseline = storedRow(rowBody, byId, matched, rowErrors);
                    invalidReplacement |= !rowErrors.isEmpty();
                    if (baseline != null) {
                        row.setId(baseline.getId());
                        for (AttributeDescriptor attr : ts.attributes()) {
                            if (!names.contains(attr.fieldName())
                                    && !isSecretSetMarker(attr, rowBody.get(attr.fieldName()))) continue;
                            Field field = requireField(ts.rowClass(), attr.fieldName());
                            set(field, row, get(field, baseline));
                        }
                        applyBody(row, protectedColumns, (Map<String, Object>) rowBody, rowErrors, names);
                    }
                }
                applyBody(row, writable, (Map<String, Object>) rowBody, rowErrors);
                rowErrors.fieldErrors().forEach((field, messages) ->
                        messages.forEach(message -> errors.field(path + "." + field, message)));
                rowErrors.formErrors().forEach(errors::form);
                built.add(row);
            }
            // A preview of an invalid replacement still validates against the stored section.
            if (!invalidReplacement) set(sectionField, entity, built);
        }
    }

    static boolean isSecretSetMarker(AttributeDescriptor attribute, Object value) {
        return attribute.secret() && SecretRedactor.SET.equals(value);
    }

    static List<AttributeDescriptor> writable(List<AttributeDescriptor> attributes, String prefix, Set<String> locked) {
        if (locked.isEmpty()) return attributes;
        return attributes.stream().filter(attr -> !locked.contains(prefix + attr.fieldName())).toList();
    }

    private static TabularSectionRow storedRow(Map<?, ?> body, Map<UUID, TabularSectionRow> byId,
                                                Set<UUID> matched, ValidationErrors errors) {
        boolean hasId = body.containsKey("id");
        boolean hasStorageId = body.containsKey("_id");
        if (!hasId && !hasStorageId) {
            if (!byId.isEmpty()) errors.field("id", "Row id is required when replacing a section with protected fields");
            return null;
        }
        Object id = hasId ? body.get("id") : body.get("_id");
        if (hasId && hasStorageId && !Objects.equals(Objects.toString(id, null),
                Objects.toString(body.get("_id"), null))) {
            errors.field("id", "Conflicting row id and _id");
            return null;
        }
        if (id == null) return null;
        TabularSectionRow baseline;
        try {
            baseline = byId.get(toUuid(id));
        } catch (IllegalArgumentException invalid) {
            baseline = null;
        }
        if (baseline == null) {
            errors.field("id", "Unknown row id");
            return null;
        }
        if (!matched.add(baseline.getId())) {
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

    /** Evaluate an interactive form, which may be half filled, without writing anything. */
    void dryRun(Object entity, List<TabularSectionDescriptor> sections, boolean isNew, ValidationErrors errors,
                BooleanSupplier numberingPending) {
        try {
            fill(entity, isNew);
            boolean awaitingNumber = numberingPending.getAsBoolean();
            prepare(entity, sections);
            if (!awaitingNumber || !(entity instanceof BeforeWriteHandler)) {
                attributeValidator.validateRequiredTabularFields(entity, sections, errors);
            }
            businessRuleValidator.collect(entity, errors);
        } catch (RuntimeException hookCrashedOnPartialInput) {
            // report what was collected; the actual write re-runs and surfaces this
        }
        try {
            BeanValidation.validate(entity, errors);
        } catch (RuntimeException validatorCrashedOnPartialInput) {
            // a custom ConstraintValidator failing on a half-filled form; the save re-runs it
        }
    }

    /**
     * Validate the final state for CSV dry runs. Return false when a generated identifier is still
     * needed to run the hooks/rules with the same inputs as the actual write.
     */
    boolean validateForImport(Object entity, List<AttributeDescriptor> attributes, List<TabularSectionDescriptor> sections,
                              boolean isNew, ValidationErrors errors, BooleanSupplier numberingPending) {
        errors.throwIfAny();
        fill(entity, isNew);
        boolean awaitingNumber = numberingPending.getAsBoolean();
        if (awaitingNumber && entity instanceof BeforeWriteHandler) {
            return false;
        }
        prepare(entity, sections);
        attributeValidator.validate(entity, attributes, errors);
        BeanValidation.validate(entity, errors);
        attributeValidator.validateRequiredTabularFields(entity, sections, errors);
        boolean rulesDeferred = awaitingNumber && entity instanceof HasBusinessRules;
        if (!rulesDeferred) businessRuleValidator.collect(entity, errors);
        errors.throwIfAny();
        return !rulesDeferred;
    }

    private static void fill(Object entity, boolean isNew) {
        if (isNew && entity instanceof OnFillingHandler handler) handler.onFilling();
    }

    private static void prepare(Object entity, List<TabularSectionDescriptor> sections) {
        TabularRowIds.assignMissing(entity, sections);
        if (entity instanceof BeforeWriteHandler handler) {
            handler.beforeWrite();
            TabularRowIds.assignMissing(entity, sections);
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
