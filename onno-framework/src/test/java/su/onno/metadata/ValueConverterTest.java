package su.onno.metadata;

import org.junit.jupiter.api.Test;
import su.onno.types.PolyRef;
import su.onno.types.Ref;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ValueConverterTest {
    enum Status {
        OPEN {
            @Override public String toString() { return "Open"; }
        },
        CLOSED
    }

    @Test
    void keepsTypeTagOnlyForPolymorphicReferences() {
        UUID id = UUID.randomUUID();
        assertThat(ValueConverter.storedValue(Ref.of(String.class, id))).isEqualTo(id);
        assertThat(ValueConverter.storedValue(PolyRef.of(String.class, id))).isEqualTo("java.lang.String|" + id);
        assertThat(ValueConverter.storedValue(id)).isSameAs(id);
        assertThat(ValueConverter.storedValue(id.toString())).isEqualTo(id.toString());
        assertThat(ValueConverter.storedValue(null)).isNull();
    }

    @Test
    void constantSpecificClassAndLabelDoNotChangeStorageIdentity() {
        UUID expected = UUID.nameUUIDFromBytes((Status.class.getName() + ".OPEN").getBytes(StandardCharsets.UTF_8));
        assertThat(ValueConverter.storedValue(Status.OPEN)).isEqualTo(expected);
    }

    @Test
    void registeredIdsComeOnlyFromMetadata() {
        MetadataRegistry registry = new MetadataRegistry();
        assertThat(ValueConverter.registeredEnumId(registry, Status.OPEN)).isNull();
        UUID id = UUID.randomUUID();
        registry.registerEnumeration(new EnumerationDescriptor("Status", "Status", "statuses", Status.class,
                List.of(new EnumerationValueDescriptor("OPEN", "Open", "", id, 0))));
        assertThat(ValueConverter.registeredEnumId(registry, Status.OPEN)).isEqualTo(id);
        assertThat(ValueConverter.registeredEnumId(registry, Status.CLOSED)).isNull();
    }

    @Test
    void distinguishesStrictParsingFromOptionalLookup() {
        UUID id = UUID.randomUUID();
        assertThat(ValueConverter.toUuid(id)).isSameAs(id);
        assertThat(ValueConverter.toUuid(id.toString())).isEqualTo(id);
        assertThatThrownBy(() -> ValueConverter.toUuid("bad")).isInstanceOf(IllegalArgumentException.class);
        assertThat(ValueConverter.uuidOrNull(null)).isNull();
        assertThat(ValueConverter.uuidOrNull("")).isNull();
        assertThat(ValueConverter.uuidOrNull(" " + id)).isNull();
        assertThat(ValueConverter.uuidOrNull(id.toString())).isEqualTo(id);
    }
}
