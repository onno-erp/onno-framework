package su.onno.process;

import org.junit.jupiter.api.Test;
import su.onno.access.AccessSubject;
import su.onno.access.CorePermissions;

import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;

class ProcessActorTest {

    @Test
    void linkedUserUsesRecordIdDisplayNameAndExplicitAdministrationGrant() {
        UUID employeeId = UUID.randomUUID();
        var user = AccessSubject.user("mara@example.test", Set.of("role_manager"))
                .withRecordId(employeeId)
                .withDisplayName("Mara Ivanova")
                .withPermissions(CorePermissions.EDIT_SETTINGS);

        var regular = ProcessActor.from(user);
        assertThat(regular.id()).isEqualTo(ProcessActorId.of(employeeId.toString()));
        assertThat(regular.username()).isEqualTo("mara@example.test");
        assertThat(regular.displayName()).isEqualTo("Mara Ivanova");
        assertThat(regular.hasRole("MANAGER")).isTrue();
        assertThat(regular.administrator()).isFalse();

        var supervisor = ProcessActor.from(user.withPermissions(CorePermissions.ADMINISTER_PROCESSES));
        assertThat(supervisor.id()).isEqualTo(ProcessActorId.of(employeeId.toString()));
        assertThat(supervisor.displayName()).isEqualTo("Mara Ivanova");
        assertThat(supervisor.administrator()).isTrue();
        assertThat(new TaskAssignment(Set.of(), Set.of()).allows(supervisor)).isTrue();
    }

    @Test
    void anUnlinkedUserUsesTheirLoginAndKeepsTheirRoles() {
        var actor = ProcessActor.from(AccessSubject.user("mara@example.test", Set.of("role_manager", "ADMIN")));

        assertThat(actor.id()).isEqualTo(ProcessActorId.of("mara@example.test"));
        assertThat(actor.displayName()).isEqualTo("mara@example.test");
        assertThat(actor.hasRole("manager")).isTrue();
        assertThat(actor.hasRole("admin")).isTrue();
        assertThat(actor.administrator()).isFalse();
        assertThat(TaskAssignment.roles("ADMIN").allows(actor)).isTrue();
        assertThat(new TaskAssignment(Set.of(), Set.of()).allows(actor)).isFalse();
    }

    @Test
    void systemActorsHaveExplicitIdentityAndAdministrationRights() {
        var system = ProcessActor.system();
        assertThat(system.id()).isEqualTo(ProcessActorId.of("system"));
        assertThat(system.displayName()).isEqualTo("system");
        assertThat(system.roles()).isEmpty();
        assertThat(system.administrator()).isTrue();
        assertThat(new TaskAssignment(Set.of(), Set.of()).allows(system)).isTrue();

        var named = ProcessActor.system("  order-expiry  ");
        assertThat(named.id()).isEqualTo(ProcessActorId.of("order-expiry"));
        assertThat(named.displayName()).isEqualTo("order-expiry");
        assertThat(named.administrator()).isTrue();

        assertThatIllegalArgumentException().isThrownBy(() -> ProcessActor.system(null));
        assertThatIllegalArgumentException().isThrownBy(() -> ProcessActor.system("   "));
    }

    @Test
    @SuppressWarnings("deprecation")
    void theLegacyConstructorKeepsAUsernameBasedActorWithoutAdministration() {
        var actor = new ProcessActor("mara@example.test", Set.of("ADMIN"));

        assertThat(actor.id()).isEqualTo(ProcessActorId.of("mara@example.test"));
        assertThat(actor.administrator()).isFalse();
    }

    @Test
    void convertingASubjectRequiresASignedInUser() {
        assertThatIllegalArgumentException().isThrownBy(() -> ProcessActor.from(null));
        assertThatIllegalArgumentException().isThrownBy(() -> ProcessActor.from(AccessSubject.system()));
        assertThatIllegalArgumentException().isThrownBy(() -> ProcessActor.from(AccessSubject.user(null, Set.of())));
        assertThatIllegalArgumentException().isThrownBy(() -> ProcessActor.from(AccessSubject.user("   ", Set.of())));
    }
}
