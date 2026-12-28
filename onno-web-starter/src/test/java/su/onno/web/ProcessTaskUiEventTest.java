package su.onno.web;

import su.onno.access.AccessSubject;
import su.onno.access.CorePermissions;
import su.onno.access.RoleGrants;
import su.onno.access.RoleKey;
import su.onno.service.AccessService;
import su.onno.service.AccessSubjectResolver;
import org.junit.jupiter.api.Test;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import su.onno.metadata.MetadataRegistry;
import su.onno.process.ProcessTasksChangedEvent;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class ProcessTaskUiEventTest {

    enum TestRole implements RoleKey { ADMIN, SUPERVISOR }

    @Test
    void routesOnlyToCandidatesAndProcessAdministrators() {
        Set<String> users = Set.of("alex");
        Set<String> roles = Set.of("MANAGER");

        assertThat(EventPublisher.canReceiveProcessTasks(
                false, Set.of("VIEWER"), "alex", users, roles)).isTrue();
        assertThat(EventPublisher.canReceiveProcessTasks(
                false, Set.of("MANAGER"), "mara", users, roles)).isTrue();
        // processes.administer, not a role name, widens the audience.
        assertThat(EventPublisher.canReceiveProcessTasks(
                true, Set.of("VIEWER"), "root", users, roles)).isTrue();
        assertThat(EventPublisher.canReceiveProcessTasks(
                false, Set.of("ADMIN"), "root", users, roles)).isFalse();
        assertThat(EventPublisher.canReceiveProcessTasks(
                false, Set.of("VIEWER"), "olivia", users, roles)).isFalse();
        assertThat(EventPublisher.canReceiveProcessTasks(
                false, Set.of(), null, users, roles)).isFalse();
    }

    @Test
    void springEventUsesTheTaskInvalidationSink() {
        CapturingPublisher publisher = new CapturingPublisher();
        UUID instanceId = UUID.randomUUID();

        publisher.onProcessTasksChanged(new ProcessTasksChangedEvent(
                instanceId, Set.of("alex"), Set.of("MANAGER")));

        assertThat(publisher.instanceId).isEqualTo(instanceId.toString());
        assertThat(publisher.users).containsExactly("alex");
        assertThat(publisher.roles).containsExactly("MANAGER");
    }

    @Test
    void sseSubscriptionHonorsSubjectPermissionsAndLinkedIdentity() {
        var grants = RoleGrants.of(TestRole.class)
                .role(TestRole.SUPERVISOR, r -> r.permit(CorePermissions.ADMINISTER_PROCESSES));
        var access = new AccessService(new MetadataRegistry(), grants);
        var resolver = new AccessSubjectResolver(access, null, List::of);
        var publisher = new EventPublisher(access, false, RecordingEmitter::new);
        try {
            var adminByRole = resolver.build("admin", Set.of("ADMIN"));
            var supervisor = resolver.build("supervisor", Set.of("SUPERVISOR"));
            var linkedUserId = UUID.randomUUID();
            var linked = AccessSubject.user("author@example.test", Set.of()).withRecordId(linkedUserId);

            var controller = new EventController(publisher);
            var adminStream = (RecordingEmitter) controller.events(null, adminByRole);
            var supervisorStream = (RecordingEmitter) controller.events(null, supervisor);
            var linkedStream = (RecordingEmitter) controller.events(null, linked);
            var nullSubjectStream = (RecordingEmitter) controller.events(null, null);

            publisher.publishProcessTasksChanged(UUID.randomUUID().toString(),
                    Set.of(linkedUserId.toString()), Set.of("MANAGER"));

            assertThat(adminStream.events).hasSize(1); // ready only
            assertThat(supervisorStream.events).hasSize(2); // ready + tasks-changed
            assertThat(linkedStream.events).hasSize(2); // ready + tasks-changed via linked recordId
            assertThat(nullSubjectStream.events).hasSize(1); // ready only, no NPE
        } finally {
            publisher.shutdown();
        }
    }

    private static final class RecordingEmitter extends SseEmitter {
        private final List<SseEventBuilder> events = new ArrayList<>();

        @Override
        public void send(SseEventBuilder builder) {
            events.add(builder);
        }
    }

    private static final class CapturingPublisher extends EventPublisher {
        private String instanceId;
        private Set<String> users;
        private Set<String> roles;

        private CapturingPublisher() {
            super(new AccessService(new MetadataRegistry()));
        }

        @Override
        public void publishProcessTasksChanged(
                String instanceId, Set<String> audienceUsers, Set<String> audienceRoles) {
            this.instanceId = instanceId;
            this.users = audienceUsers;
            this.roles = audienceRoles;
        }
    }
}
