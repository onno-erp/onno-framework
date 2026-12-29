package su.onno.metadata;

import su.onno.annotations.*;
import su.onno.model.AccumulationRecord;
import su.onno.model.AccumulationType;
import su.onno.model.CatalogObject;
import su.onno.model.HierarchicalCatalogObject;
import su.onno.model.DocumentObject;
import su.onno.model.InformationRecord;
import su.onno.model.Periodicity;
import su.onno.model.PostingOrder;
import su.onno.model.TabularSectionRow;
import su.onno.types.Ref;
import su.onno.types.PolyRef;
import su.onno.metadata.AttributeDescriptor.Constraints.Rule;
import su.onno.validation.BeanValidation;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;

import java.lang.reflect.Field;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Type;
import java.lang.reflect.TypeVariable;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;

public class MetadataScanner {

    private static final Set<String> HIERARCHY_ATTRIBUTE_NAMES = Set.of("parent", "folder");
    private static final Set<String> HIERARCHY_READ_NAMES = Set.of("parentrestricted", "haschildfolders");
    private static final Set<String> HIERARCHY_COLUMN_NAMES = Set.of(
            "_parent", "_is_folder", "_parent_restricted", "_has_child_folders");

    private final DefaultNamingStrategy naming;

    public MetadataScanner(DefaultNamingStrategy naming) {
        this.naming = naming;
    }

    static String humanize(String camelCase) {
        if (camelCase == null || camelCase.isEmpty()) return camelCase;
        StringBuilder sb = new StringBuilder();
        sb.append(Character.toUpperCase(camelCase.charAt(0)));
        for (int i = 1; i < camelCase.length(); i++) {
            char c = camelCase.charAt(i);
            if (Character.isUpperCase(c)) {
                sb.append(' ');
            }
            sb.append(c);
        }
        return sb.toString();
    }

    public CatalogDescriptor scan(Class<?> clazz) {
        Catalog catalog = clazz.getAnnotation(Catalog.class);
        if (catalog == null) {
            throw new IllegalArgumentException(clazz.getName() + " is not annotated with @Catalog");
        }
        if (!CatalogObject.class.isAssignableFrom(clazz)) {
            throw new IllegalArgumentException(clazz.getName() + " must extend CatalogObject");
        }

        boolean hierarchyBase = HierarchicalCatalogObject.class.isAssignableFrom(clazz);
        if (catalog.hierarchical() != hierarchyBase) {
            throw new IllegalArgumentException(clazz.getName() + (catalog.hierarchical()
                    ? " must extend HierarchicalCatalogObject<Self> when hierarchical = true"
                    : " must extend CatalogObject without HierarchicalCatalogObject when hierarchical = false"));
        }
        if (hierarchyBase && hierarchySelfType(clazz) != clazz) {
            throw new IllegalArgumentException(clazz.getName()
                    + " must use its own entity type in HierarchicalCatalogObject<Self>");
        }

        String logicalName = catalog.name();
        String displayTitle = catalog.title().isEmpty() ? logicalName : catalog.title();
        String storageKey = catalog.tableName().isEmpty() ? logicalName : catalog.tableName();
        String tableName = naming.catalogTable(storageKey);
        validatePreviousNames(catalog.previousNames(), naming::catalogTable);
        int codeLength = catalog.codeLength();

        List<AttributeDescriptor> attributes = scanAttributes(clazz, CatalogObject.class);
        List<TabularSectionDescriptor> tabularSections = scanTabularSections(clazz, storageKey);
        for (AttributeDescriptor attribute : attributes) {
            validateCatalogHierarchyName(clazz, attribute.fieldName(), attribute.fieldName(), hierarchyBase);
            validateCatalogHierarchyName(clazz, attribute.fieldName(), attribute.columnName(), hierarchyBase);
        }
        for (TabularSectionDescriptor section : tabularSections) {
            validateCatalogHierarchyName(clazz, section.fieldName(), section.fieldName(), hierarchyBase);
            validateCatalogHierarchyName(clazz, section.fieldName(), section.name(), hierarchyBase);
        }
        validateSidecarConflicts(clazz, attributes, tabularSections);

        return new CatalogDescriptor(logicalName, displayTitle, tableName, clazz, codeLength,
                catalog.hierarchical(), catalog.autoNumber(), catalog.codePrefix(),
                catalog.context(), attributes,
                List.of(catalog.previousNames()), tabularSections);
    }

    private static void validateCatalogHierarchyName(Class<?> catalog, String field, String name, boolean hierarchical) {
        String key = name.toLowerCase(Locale.ROOT);
        if (HIERARCHY_ATTRIBUTE_NAMES.contains(key) || HIERARCHY_COLUMN_NAMES.contains(key)
                || (hierarchical && HIERARCHY_READ_NAMES.contains(key))) {
            throw reservedHierarchyName(catalog, field, name);
        }
    }

    private static IllegalArgumentException reservedHierarchyName(Class<?> catalog, String field, String name) {
        return new IllegalArgumentException(catalog.getName() + "." + field
                + " uses a reserved catalog hierarchy name '" + name + "'");
    }

    /** Resolve Self through intermediate generic bases without a Spring runtime dependency. */
    private static Type hierarchySelfType(Class<?> clazz) {
        var arguments = new HashMap<TypeVariable<?>, Type>();
        for (Class<?> current = clazz; current != null; current = current.getSuperclass()) {
            if (!(current.getGenericSuperclass() instanceof ParameterizedType base)) continue;
            Class<?> raw = (Class<?>) base.getRawType();
            TypeVariable<?>[] variables = raw.getTypeParameters();
            Type[] values = base.getActualTypeArguments();
            for (int i = 0; i < variables.length; i++) {
                Type value = values[i];
                while (value instanceof TypeVariable<?> variable && arguments.containsKey(variable)) {
                    value = arguments.get(variable);
                }
                arguments.put(variables[i], value);
            }
            if (raw == HierarchicalCatalogObject.class) return arguments.get(variables[0]);
        }
        return null;
    }

    public DocumentDescriptor scanDocument(Class<?> clazz) {
        Document document = clazz.getAnnotation(Document.class);
        if (document == null) {
            throw new IllegalArgumentException(clazz.getName() + " is not annotated with @Document");
        }
        if (!DocumentObject.class.isAssignableFrom(clazz)) {
            throw new IllegalArgumentException(clazz.getName() + " must extend DocumentObject");
        }

        String logicalName = document.name();
        String displayTitle = document.title().isEmpty() ? logicalName : document.title();
        String storageKey = document.tableName().isEmpty() ? logicalName : document.tableName();
        String tableName = naming.documentTable(storageKey);
        validatePreviousNames(document.previousNames(), naming::documentTable);
        int numberLength = document.numberLength();

        List<AttributeDescriptor> attributes = scanAttributes(clazz, DocumentObject.class);
        List<TabularSectionDescriptor> tabularSections = scanTabularSections(clazz, storageKey);
        validateSidecarConflicts(clazz, attributes, tabularSections);

        return new DocumentDescriptor(logicalName, displayTitle, tableName, clazz, numberLength,
                document.autoNumber(), document.numberPrefix(), document.context(),
                attributes, tabularSections,
                List.of(document.previousNames()));
    }

    public AccumulationRegisterDescriptor scanRegister(Class<?> clazz) {
        AccumulationRegister reg = clazz.getAnnotation(AccumulationRegister.class);
        if (reg == null) {
            throw new IllegalArgumentException(clazz.getName() + " is not annotated with @AccumulationRegister");
        }
        if (!AccumulationRecord.class.isAssignableFrom(clazz)) {
            throw new IllegalArgumentException(clazz.getName() + " must extend AccumulationRecord");
        }

        String logicalName = reg.name();
        String displayTitle = reg.title().isEmpty() ? logicalName : reg.title();
        String storageKey = reg.tableName().isEmpty() ? logicalName : reg.tableName();
        String tableName = naming.registerTable(storageKey);
        String totalsTableName = naming.registerTotalsTable(storageKey);
        AccumulationType type = reg.type();

        List<AttributeDescriptor> dimensions = scanDimensions(clazz, AccumulationRecord.class);
        List<AttributeDescriptor> resources = scanResources(clazz, AccumulationRecord.class);
        List<AttributeDescriptor> allFields = new ArrayList<>(dimensions);
        allFields.addAll(resources);
        validateSidecarConflicts(clazz, allFields);

        Set<String> keyFields = sequenceKeyFields(clazz, AccumulationRecord.class);
        if (!keyFields.isEmpty() && reg.postingOrder() != PostingOrder.CHRONOLOGICAL) {
            throw new IllegalArgumentException(clazz.getName() + " declares @Dimension(sequenceKey = true) on "
                    + keyFields + ", which only applies to postingOrder = PostingOrder.CHRONOLOGICAL");
        }

        return new AccumulationRegisterDescriptor(
                logicalName, displayTitle, tableName, totalsTableName, clazz, type,
                reg.allowNegative(), reg.postingOrder(), reg.context(),
                dimensions, resources,
                dimensions.stream().filter(dimension -> keyFields.contains(dimension.fieldName())).toList());
    }

    private static Set<String> sequenceKeyFields(Class<?> clazz, Class<?> stopClass) {
        Set<String> fields = new TreeSet<>();
        for (Class<?> c = clazz; c != null && c != stopClass && c != Object.class; c = c.getSuperclass()) {
            for (Field field : c.getDeclaredFields()) {
                Dimension dimension = field.getAnnotation(Dimension.class);
                if (dimension != null && dimension.sequenceKey()) fields.add(field.getName());
            }
        }
        return fields;
    }

    @SuppressWarnings("unchecked")
    public EnumerationDescriptor scanEnumeration(Class<?> clazz) {
        Enumeration enumAnnotation = clazz.getAnnotation(Enumeration.class);
        if (enumAnnotation == null) {
            throw new IllegalArgumentException(clazz.getName() + " is not annotated with @Enumeration");
        }
        if (!clazz.isEnum()) {
            throw new IllegalArgumentException(clazz.getName() + " must be a Java enum");
        }

        String logicalName = enumAnnotation.name();
        String displayTitle = enumAnnotation.title().isEmpty() ? logicalName : enumAnnotation.title();
        String storageKey = enumAnnotation.tableName().isEmpty() ? logicalName : enumAnnotation.tableName();
        String tableName = naming.enumerationTable(storageKey);

        Object[] constants = clazz.getEnumConstants();
        List<EnumerationValueDescriptor> values = new ArrayList<>();
        for (int i = 0; i < constants.length; i++) {
            Enum<?> enumValue = (Enum<?>) constants[i];
            UUID id = UUID.nameUUIDFromBytes(
                    (clazz.getName() + "." + enumValue.name()).getBytes(StandardCharsets.UTF_8));
            values.add(new EnumerationValueDescriptor(
                    enumValue.name(), enumLabel(clazz, enumValue), enumColor(clazz, enumValue), id, i));
        }

        return new EnumerationDescriptor(
                logicalName, displayTitle, tableName, (Class<? extends Enum<?>>) clazz, values);
    }

    /**
     * Display label for an enum constant: the {@code @EnumLabel} value when present and non-empty,
     * otherwise the constant name. The constant's field always exists (it is the enum constant),
     * so the lookup never legitimately misses.
     */
    private static String enumLabel(Class<?> enumClass, Enum<?> value) {
        try {
            EnumLabel label = enumClass.getField(value.name()).getAnnotation(EnumLabel.class);
            if (label != null && !label.value().isEmpty()) {
                return label.value();
            }
        } catch (NoSuchFieldException ignored) {
            // unreachable for a real enum constant; fall through to the name
        }
        return value.name();
    }

    /**
     * Badge colour for an enum constant: the {@code @EnumLabel(color = …)} value when present and
     * non-empty, otherwise {@code ""} (the value renders as plain text). Like {@link #enumLabel}, the
     * constant's field always exists, so the lookup never legitimately misses.
     */
    private static String enumColor(Class<?> enumClass, Enum<?> value) {
        try {
            EnumLabel label = enumClass.getField(value.name()).getAnnotation(EnumLabel.class);
            if (label != null) {
                return label.color();
            }
        } catch (NoSuchFieldException ignored) {
            // unreachable for a real enum constant; fall through to no colour
        }
        return "";
    }

    public InformationRegisterDescriptor scanInformationRegister(Class<?> clazz) {
        InformationRegister reg = clazz.getAnnotation(InformationRegister.class);
        if (reg == null) {
            throw new IllegalArgumentException(clazz.getName() + " is not annotated with @InformationRegister");
        }
        if (!InformationRecord.class.isAssignableFrom(clazz)) {
            throw new IllegalArgumentException(clazz.getName() + " must extend InformationRecord");
        }
        if (!sequenceKeyFields(clazz, InformationRecord.class).isEmpty()) {
            throw new IllegalArgumentException(clazz.getName() + " declares @Dimension(sequenceKey = true),"
                    + " which only applies to chronological accumulation registers");
        }

        String logicalName = reg.name();
        String displayTitle = reg.title().isEmpty() ? logicalName : reg.title();
        String storageKey = reg.tableName().isEmpty() ? logicalName : reg.tableName();
        String tableName = naming.infoRegisterTable(storageKey);
        Periodicity periodicity = reg.periodicity();

        List<AttributeDescriptor> dimensions = scanDimensions(clazz, InformationRecord.class);
        List<AttributeDescriptor> resources = scanResources(clazz, InformationRecord.class);
        List<AttributeDescriptor> attributes = scanAttributes(clazz, InformationRecord.class);
        List<AttributeDescriptor> allFields = new ArrayList<>(dimensions);
        allFields.addAll(resources);
        allFields.addAll(attributes);
        validateSidecarConflicts(clazz, allFields);

        return new InformationRegisterDescriptor(
                logicalName, displayTitle, tableName, clazz, periodicity, reg.context(),
                dimensions, resources, attributes);
    }

    public ConstantDescriptor scanConstant(Class<?> clazz) {
        Constant constant = clazz.getAnnotation(Constant.class);
        if (constant == null) {
            throw new IllegalArgumentException(clazz.getName() + " is not annotated with @Constant");
        }

        String logicalName = constant.name();

        Field[] fields = clazz.getDeclaredFields();
        if (fields.length != 1) {
            throw new IllegalArgumentException(
                    clazz.getName() + " must have exactly one field, found " + fields.length);
        }

        Field field = fields[0];
        return new ConstantDescriptor(logicalName, clazz, field.getType(), field.getName());
    }

    private List<AttributeDescriptor> scanDimensions(Class<?> clazz, Class<?> stopClass) {
        List<AttributeDescriptor> result = new ArrayList<>();
        Class<?> current = clazz;

        while (current != null && current != stopClass && current != Object.class) {
            for (Field field : current.getDeclaredFields()) {
                Dimension dim = field.getAnnotation(Dimension.class);
                if (dim == null) continue;

                String fieldName = field.getName();
                String displayName = dim.displayName().isEmpty()
                        ? humanize(fieldName) : dim.displayName();
                String columnName = naming.column(dim.name().isEmpty() ? fieldName : dim.name());
                Class<?> javaType = field.getType();
                boolean isRef = Ref.class.isAssignableFrom(javaType)
                        || PolyRef.class.isAssignableFrom(javaType);
                List<ReferenceTargetDescriptor> refTargets = scanRefTargets(field, javaType);

                result.add(new AttributeDescriptor(
                        fieldName, displayName, columnName, javaType,
                        PolyRef.class.isAssignableFrom(javaType) ? 512 : 255, false, isRef,
                        isRef ? extractRefTargetName(field) : null, refTargets, 0, 0,
                        AttributeDescriptor.Constraints.NONE,
                        false, List.of(), false));
            }
            current = current.getSuperclass();
        }

        return result;
    }

    private List<AttributeDescriptor> scanResources(Class<?> clazz, Class<?> stopClass) {
        List<AttributeDescriptor> result = new ArrayList<>();
        Class<?> current = clazz;

        while (current != null && current != stopClass && current != Object.class) {
            for (Field field : current.getDeclaredFields()) {
                Resource res = field.getAnnotation(Resource.class);
                if (res == null) continue;

                String fieldName = field.getName();
                String displayName = res.displayName().isEmpty()
                        ? humanize(fieldName) : res.displayName();
                String columnName = naming.column(res.name().isEmpty() ? fieldName : res.name());

                result.add(new AttributeDescriptor(
                        fieldName, displayName, columnName, BigDecimal.class, 0, false, false,
                        null, res.precision(), res.scale(),
                        AttributeDescriptor.Constraints.NONE,
                        false));
            }
            current = current.getSuperclass();
        }

        return result;
    }

    private List<AttributeDescriptor> scanAttributes(Class<?> clazz, Class<?> stopClass) {
        List<AttributeDescriptor> result = new ArrayList<>();
        Class<?> current = clazz;

        while (current != null && current != stopClass && current != Object.class) {
            for (Field field : current.getDeclaredFields()) {
                Attribute attr = field.getAnnotation(Attribute.class);
                if (attr == null) {
                    continue;
                }

                String fieldName = field.getName();
                String displayName = attr.displayName().isEmpty()
                        ? humanize(fieldName) : attr.displayName();
                String columnName = naming.column(
                        attr.name().isEmpty() ? fieldName : attr.name()
                );
                validatePreviousNames(attr.previousNames(), naming::column);
                Class<?> javaType = field.getType();
                if (attr.searchIndex() && (javaType != String.class || attr.secret())) {
                    throw new IllegalStateException(clazz.getName() + "." + fieldName
                            + ": @Attribute(searchIndex = true) requires a non-secret String attribute");
                }
                boolean isRef = Ref.class.isAssignableFrom(javaType)
                        || PolyRef.class.isAssignableFrom(javaType);
                List<ReferenceTargetDescriptor> refTargets = scanRefTargets(field, javaType);
                int length = PolyRef.class.isAssignableFrom(javaType) ? Math.max(attr.length(), 512) : attr.length();
                FieldConstraints constraints = constraintsOf(clazz, field, attr, length);

                result.add(new AttributeDescriptor(
                        fieldName,
                        displayName,
                        columnName,
                        javaType,
                        length,
                        constraints.required(),
                        isRef,
                        isRef ? extractRefTargetName(field) : null,
                        refTargets,
                        attr.precision(),
                        attr.scale(),
                        constraints.constraints(),
                        attr.secret(),
                        List.of(attr.previousNames()),
                        attr.searchIndex(),
                        constraints.notNull(),
                        attr.readOnly()
                ));
            }
            current = current.getSuperclass();
        }

        return result;
    }

    /** Above this a String column is TEXT (unbounded), so its length is no limit to compare against. */
    private static final int MAX_VARCHAR = 65_535;

    /**
     * {@code required}: a value must be present (the flag or a Jakarta annotation). {@code notNull}:
     * the column is {@code NOT NULL}, from the flag only — Jakarta constraints validate writes and
     * never change the schema.
     */
    private record FieldConstraints(boolean required, boolean notNull, AttributeDescriptor.Constraints constraints) {
    }

    /**
     * The field's single-field rules: the Jakarta Bean Validation annotations merged with the
     * deprecated {@code @Attribute} validation flags. Declaring a rule in both places is allowed only
     * when they agree (the Jakarta one is then enforced); disagreeing declarations fail startup.
     */
    @SuppressWarnings("deprecation") // reads the deprecated @Attribute validation flags on purpose
    private static FieldConstraints constraintsOf(Class<?> owner, Field field, Attribute attr, int length) {
        AttributeDescriptor.Constraints onno = new AttributeDescriptor.Constraints(
                attr.min(), attr.max(), attr.minLength(), attr.pattern(), attr.email());
        BeanValidation.FieldRules jakarta = BeanValidation.rulesOf(field).orElse(null);
        if (jakarta == null) {
            return new FieldConstraints(attr.required(), attr.required(), onno);
        }
        String where = owner.getName() + "." + field.getName();
        if (attr.required() && jakarta.mustBeNull()) {
            throw conflict(where, "@Attribute(required = true) contradicts @Null");
        }
        if (attr.required() && jakarta.required() && !jakarta.notBlank()
                && CharSequence.class.isAssignableFrom(field.getType())) {
            // The flag rejects whitespace-only text; @NotNull/@NotEmpty accept it, and the provider
            // enforcing them would silently let "   " through where the flag used to reject it.
            throw conflict(where, "@Attribute(required = true) rejects blank text, @NotNull/@NotEmpty accept it;"
                    + " replace them with @NotBlank");
        }
        if (onno.hasMin() && jakarta.min() != null && onno.min() != jakarta.min()) {
            throw conflict(where, "@Attribute(min = " + onno.min() + ") contradicts the Jakarta minimum "
                    + jakarta.min() + "; keep only the Jakarta annotation");
        }
        if (onno.hasMax() && jakarta.max() != null && onno.max() != jakarta.max()) {
            throw conflict(where, "@Attribute(max = " + onno.max() + ") contradicts the Jakarta maximum "
                    + jakarta.max() + "; keep only the Jakarta annotation");
        }
        if (onno.minLength() > 0 && jakarta.minLength() != null && onno.minLength() != jakarta.minLength()) {
            throw conflict(where, "@Attribute(minLength = " + onno.minLength() + ") contradicts @Size(min = "
                    + jakarta.minLength() + "); keep only @Size");
        }
        if (!onno.pattern().isBlank() && jakarta.pattern() != null && !onno.pattern().equals(jakarta.pattern())) {
            throw conflict(where, "@Attribute(pattern) contradicts @Pattern(regexp); keep only @Pattern");
        }
        if (jakarta.maxLength() != null && length > 0 && length <= MAX_VARCHAR && jakarta.maxLength() > length) {
            throw conflict(where, "@Size(max = " + jakarta.maxLength() + ") exceeds the column length " + length
                    + "; set @Attribute(length = " + jakarta.maxLength() + ") so the value fits");
        }

        Set<Rule> beanValidated = EnumSet.noneOf(Rule.class);
        if (jakarta.required()) beanValidated.add(Rule.REQUIRED);
        double min = onno.min();
        if (jakarta.min() != null) { min = jakarta.min(); beanValidated.add(Rule.MIN); }
        double max = onno.max();
        if (jakarta.max() != null) { max = jakarta.max(); beanValidated.add(Rule.MAX); }
        int minLength = onno.minLength();
        if (jakarta.minLength() != null) { minLength = jakarta.minLength(); beanValidated.add(Rule.MIN_LENGTH); }
        int maxLength = 0;
        if (jakarta.maxLength() != null) { maxLength = jakarta.maxLength(); beanValidated.add(Rule.MAX_LENGTH); }
        String pattern = onno.pattern();
        if (jakarta.pattern() != null) { pattern = jakarta.pattern(); beanValidated.add(Rule.PATTERN); }
        if (jakarta.email()) beanValidated.add(Rule.EMAIL);
        return new FieldConstraints(attr.required() || jakarta.required(), attr.required(),
                new AttributeDescriptor.Constraints(
                        min, max, minLength, maxLength, pattern, onno.email() || jakarta.email(), beanValidated));
    }

    private static IllegalStateException conflict(String where, String detail) {
        return new IllegalStateException("Conflicting validation on " + where + ": " + detail);
    }

    private List<TabularSectionDescriptor> scanTabularSections(Class<?> clazz, String documentName) {
        List<TabularSectionDescriptor> result = new ArrayList<>();
        Class<?> current = clazz;

        while (current != null && current != DocumentObject.class && current != CatalogObject.class && current != Object.class) {
            for (Field field : current.getDeclaredFields()) {
                TabularSection ts = field.getAnnotation(TabularSection.class);
                if (ts == null) {
                    continue;
                }

                if (!List.class.isAssignableFrom(field.getType())) {
                    throw new IllegalArgumentException(
                            "@TabularSection field " + field.getName() + " must be of type List");
                }

                Class<?> rowClass = extractRowClass(field);
                if (!TabularSectionRow.class.isAssignableFrom(rowClass)) {
                    throw new IllegalArgumentException(
                            "Row class " + rowClass.getName() + " must extend TabularSectionRow");
                }

                String sectionName = ts.name().isEmpty() ? field.getName() : ts.name();
                String tableName = CatalogObject.class.isAssignableFrom(clazz)
                        ? naming.catalogTabularSectionTable(documentName, sectionName)
                        : naming.tabularSectionTable(documentName, sectionName);
                List<AttributeDescriptor> rowAttributes = scanAttributes(rowClass, TabularSectionRow.class);
                validateSidecarConflicts(rowClass, rowAttributes);

                result.add(new TabularSectionDescriptor(
                        sectionName,
                        field.getName(),
                        tableName,
                        rowClass,
                        rowAttributes
                ));
            }
            current = current.getSuperclass();
        }

        return result;
    }

    private static void validateSidecarConflicts(Class<?> entityClass,
                                                 List<AttributeDescriptor> attributes) {
        validateSidecarConflicts(entityClass, attributes, List.of());
    }

    /**
     * Reject attribute or tabular-section names that would collide with the sidecar keys the read
     * path adds to ref and enum columns (see {@link AttributeSidecars}). A collision silently
     * overwrites one or the other, so it must fail fast at startup.
     *
     * <p>The check covers both storage column names ({@code snake_case}) and logical JSON keys
     * ({@code camelCase}), so custom {@code @Attribute(name = "...")} mappings cannot mask a
     * logical collision either.
     */
    private static void validateSidecarConflicts(Class<?> entityClass,
                                                 List<AttributeDescriptor> attributes,
                                                 List<TabularSectionDescriptor> tabularSections) {
        Map<String, AttributeDescriptor> byColumn = new HashMap<>();
        Map<String, AttributeDescriptor> byField = new HashMap<>();
        for (AttributeDescriptor attr : attributes) {
            byColumn.put(attr.columnName().toLowerCase(Locale.ROOT), attr);
            byField.put(attr.fieldName(), attr);
        }
        Map<String, TabularSectionDescriptor> sectionsByName = new HashMap<>();
        for (TabularSectionDescriptor section : tabularSections) {
            sectionsByName.put(section.name().toLowerCase(Locale.ROOT), section);
        }

        for (AttributeDescriptor attr : attributes) {
            Map<String, String> sidecars = AttributeSidecars.forAttribute(attr);
            if (sidecars.isEmpty()) {
                continue;
            }
            String kind = attr.javaType().isEnum() ? "enum" : "ref";
            String baseColumn = attr.columnName().toLowerCase(Locale.ROOT);
            for (Map.Entry<String, String> entry : sidecars.entrySet()) {
                String storageSidecar = baseColumn + entry.getKey();
                AttributeDescriptor storageConflict = byColumn.get(storageSidecar);
                if (storageConflict != null) {
                    throw new IllegalStateException(
                            entityClass.getName() + ": attribute '" + storageConflict.fieldName()
                                    + "' (column '" + storageSidecar + "') conflicts with the generated"
                                    + " sidecar key '" + storageSidecar + "' of " + kind
                                    + " attribute '" + attr.fieldName() + "'. Rename '"
                                    + storageConflict.fieldName() + "' to avoid the collision.");
                }
                String logicalSidecar = attr.fieldName() + entry.getValue();
                AttributeDescriptor logicalConflict = byField.get(logicalSidecar);
                if (logicalConflict != null) {
                    throw new IllegalStateException(
                            entityClass.getName() + ": attribute '" + logicalConflict.fieldName()
                                    + "' conflicts with the generated sidecar key '" + logicalSidecar
                                    + "' of " + kind + " attribute '" + attr.fieldName()
                                    + "'. Rename '" + logicalConflict.fieldName()
                                    + "' to avoid the collision.");
                }
                TabularSectionDescriptor sectionConflict = sectionsByName.get(logicalSidecar.toLowerCase(Locale.ROOT));
                if (sectionConflict == null) {
                    sectionConflict = sectionsByName.get(storageSidecar);
                }
                if (sectionConflict != null) {
                    throw new IllegalStateException(
                            entityClass.getName() + ": tabular section '" + sectionConflict.name()
                                    + "' conflicts with the generated sidecar key '" + logicalSidecar
                                    + "' of " + kind + " attribute '" + attr.fieldName()
                                    + "'. Rename the tabular section to avoid the collision.");
                }
            }
        }
    }

    private String extractRefTargetName(Field field) {
        if (PolyRef.class.isAssignableFrom(field.getType())) return null;
        Type genericType = field.getGenericType();
        if (!(genericType instanceof ParameterizedType paramType)) return null;
        Type[] typeArgs = paramType.getActualTypeArguments();
        if (typeArgs.length != 1 || !(typeArgs[0] instanceof Class<?> targetClass)) return null;
        // Resolve to the target's registered logical name so the UI can look it up
        // (catalog or document). A Ref<SomeDocument> must carry the @Document name —
        // not the Java simple name — or the document ref picker/display can't find it.
        Catalog catalog = targetClass.getAnnotation(Catalog.class);
        if (catalog != null) return catalog.name();
        Document document = targetClass.getAnnotation(Document.class);
        if (document != null) return document.name();
        return targetClass.getSimpleName();
    }

    private List<ReferenceTargetDescriptor> scanRefTargets(Field field, Class<?> javaType) {
        RefTargets declared = field.getAnnotation(RefTargets.class);
        boolean polymorphic = PolyRef.class.isAssignableFrom(javaType);
        if (!polymorphic) {
            if (declared != null) {
                throw new IllegalArgumentException(
                        "@RefTargets requires PolyRef field " + field.getDeclaringClass().getName()
                                + "." + field.getName());
            }
            return List.of();
        }
        if (declared == null || declared.value().length == 0) {
            throw new IllegalArgumentException(
                    "PolyRef field " + field.getDeclaringClass().getName() + "." + field.getName()
                            + " must declare @RefTargets");
        }
        List<ReferenceTargetDescriptor> targets = new ArrayList<>();
        for (Class<?> target : declared.value()) {
            Catalog catalog = target.getAnnotation(Catalog.class);
            if (catalog != null) {
                targets.add(new ReferenceTargetDescriptor(
                        "catalog", catalog.name(),
                        catalog.title().isEmpty() ? catalog.name() : catalog.title(),
                        target.getName()));
                continue;
            }
            Document document = target.getAnnotation(Document.class);
            if (document != null) {
                targets.add(new ReferenceTargetDescriptor(
                        "document", document.name(),
                        document.title().isEmpty() ? document.name() : document.title(),
                        target.getName()));
                continue;
            }
            throw new IllegalArgumentException(
                    "@RefTargets type " + target.getName()
                            + " must be annotated with @Catalog or @Document");
        }
        long distinct = targets.stream()
                .map(ReferenceTargetDescriptor::javaTypeName)
                .distinct()
                .count();
        if (distinct != targets.size()) {
            throw new IllegalArgumentException(
                    "PolyRef field " + field.getDeclaringClass().getName() + "." + field.getName()
                            + " declares duplicate @RefTargets");
        }
        return List.copyOf(targets);
    }

    private Class<?> extractRowClass(Field field) {
        Type genericType = field.getGenericType();
        if (!(genericType instanceof ParameterizedType paramType)) {
            throw new IllegalArgumentException(
                    "@TabularSection field " + field.getName() + " must have a generic type parameter (e.g. List<InvoiceLine>)");
        }
        Type[] typeArgs = paramType.getActualTypeArguments();
        if (typeArgs.length != 1 || !(typeArgs[0] instanceof Class<?>)) {
            throw new IllegalArgumentException(
                    "@TabularSection field " + field.getName() + " must have a concrete type parameter");
        }
        return (Class<?>) typeArgs[0];
    }

    private static void validatePreviousNames(String[] previousNames,
                                              java.util.function.Function<String, String> normalizer) {
        for (String previousName : previousNames) {
            DefaultNamingStrategy.requireSqlIdentifier(previousName);
            normalizer.apply(previousName);
        }
    }
}
