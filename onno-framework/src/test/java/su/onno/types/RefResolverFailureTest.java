package su.onno.types;

import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import su.onno.error.NotFoundException;
import su.onno.error.UnsupportedCapabilityException;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class RefResolverFailureTest {
    private final RefResolver resolver = new RefResolver() {
        public <T> Optional<T> resolve(Ref<T> ref) { return Optional.empty(); }
    };
    @Test void missingRecordHasADomainType() {
        assertThatThrownBy(() -> resolver.resolveOrThrow(Ref.of(String.class, UUID.randomUUID())))
                .isInstanceOf(NotFoundException.class);
    }
    @Test void unsupportedPolymorphicResolutionHasADistinctDomainType() {
        assertThatThrownBy(() -> resolver.resolve(PolyRef.of(String.class, UUID.randomUUID())))
                .isInstanceOf(UnsupportedCapabilityException.class);
    }
}
