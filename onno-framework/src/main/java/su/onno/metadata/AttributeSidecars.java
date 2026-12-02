package su.onno.metadata;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Canonical mapping from storage-level sidecar suffixes (appended by {@code RefResolver}) to the
 * logical JSON property suffixes (exposed by {@code EntityJsonRepresentation}).
 *
 * <p>Shared between metadata validation ({@link MetadataScanner}) and JSON translation so the set of
 * reserved sidecar suffixes has a single source of truth.
 */
public final class AttributeSidecars {

    /** Sidecar suffixes generated for {@code Ref<>} and {@code PolyRef} attributes. */
    public static final Map<String, String> REF = Map.of(
            "_display", "Display",
            "_ref", "Ref",
            "_code", "Code",
            "_avatar", "Avatar",
            "_color", "Color",
            "_restricted", "Restricted"
    );

    /** Sidecar suffixes generated for {@code @Enumeration} enum attributes. */
    public static final Map<String, String> ENUM = Map.of(
            "_display", "Display",
            "_color", "Color",
            "_name", "Name"
    );

    /** Combined map of every known attribute sidecar suffix (storage suffix to logical suffix). */
    public static final Map<String, String> ALL;

    static {
        Map<String, String> combined = new LinkedHashMap<>();
        combined.putAll(REF);
        combined.putAll(ENUM);
        ALL = Collections.unmodifiableMap(combined);
    }

    private AttributeSidecars() {
    }

    /**
     * Sidecars emitted for {@code attribute}, or an empty map when the attribute is neither a
     * reference nor an enum.
     */
    public static Map<String, String> forAttribute(AttributeDescriptor attribute) {
        if (attribute.isRef() || attribute.isPolymorphicRef()) {
            return REF;
        }
        if (attribute.javaType() != null && attribute.javaType().isEnum()) {
            return ENUM;
        }
        return Map.of();
    }
}
