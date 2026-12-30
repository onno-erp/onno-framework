package su.onno.metadata;

import su.onno.types.PolyRef;
import su.onno.types.Ref;

import java.nio.charset.StandardCharsets;
import java.util.UUID;

/** Shared conversions at the boundary between domain objects and stored column values. */
public final class ValueConverter {
    private ValueConverter() {}

    /** Convert a register field or query parameter, keeping the type tag of polymorphic references. */
    public static Object storedValue(Object value) {
        if (value instanceof Ref<?> ref) return ref.id();
        if (value instanceof PolyRef ref) return ref.externalForm();
        if (value instanceof Enum<?> constant) return enumId(constant.getDeclaringClass(), constant);
        return value;
    }

    /** Stable storage identity, also used when scanning enumeration metadata. */
    public static UUID enumId(Class<?> type, Enum<?> constant) {
        return UUID.nameUUIDFromBytes(
                (type.getName() + "." + constant.name()).getBytes(StandardCharsets.UTF_8));
    }

    /** Defaults and access rules must only use ids present in the application's metadata. */
    public static UUID registeredEnumId(MetadataRegistry registry, Enum<?> constant) {
        Class<?> type = constant.getDeclaringClass();
        if (!registry.isEnumeration(type)) return null;
        for (EnumerationValueDescriptor value : registry.getEnumerationDescriptor(type).values()) {
            if (value.name().equals(constant.name())) return value.id();
        }
        return null;
    }

    /** Parse a non-null UUID or its text representation. Callers decide how to handle blank input. */
    public static UUID toUuid(Object value) {
        return value instanceof UUID uuid ? uuid : UUID.fromString(String.valueOf(value));
    }

    /** Read an optional identity, treating malformed text as absent. */
    public static UUID uuidOrNull(Object value) {
        if (value == null) return null;
        try {
            return toUuid(value);
        } catch (IllegalArgumentException malformed) {
            return null;
        }
    }
}
