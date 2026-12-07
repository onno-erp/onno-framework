package su.onno.process;

import java.util.Objects;
import java.util.Set;
import su.onno.access.AccessSubject;
import su.onno.access.CorePermissions;

/**
 * Authenticated actor performing a process operation.
 *
 * @param identity      the stable identity of the actor
 * @param roles         the actor's roles, normalized by {@link AccessSubject#normalizeRole}
 * @param administrator whether the actor may operate every task and instance; {@link #from} sets
 *                      it from an explicit {@link CorePermissions#ADMINISTER_PROCESSES} grant
 */
public record ProcessActor(ProcessIdentity identity, Set<String> roles, boolean administrator) {

    public ProcessActor {
        identity = Objects.requireNonNull(identity, "identity");
        roles = roles == null ? Set.of() : roles.stream()
                .map(AccessSubject::normalizeRole)
                .filter(role -> !role.isEmpty())
                .collect(java.util.stream.Collectors.toUnmodifiableSet());
    }

    /** An actor that is not a process administrator. */
    public ProcessActor(ProcessIdentity identity, Set<String> roles) {
        this(identity, roles, false);
    }

    /**
     * A login-based actor without process administration rights.
     * @deprecated Use {@link #from(AccessSubject)} with the resolved caller to preserve identity and grants.
     */
    @Deprecated
    public ProcessActor(String username, Set<String> roles) {
        this(ProcessIdentity.unlinked(username), roles, false);
    }

    /**
     * Convert a resolved signed-in user to a process actor. A linked catalog record supplies the
     * stable id; for an unlinked user the login supplies it. Trusted background work with no
     * signed-in user uses {@link #system()} or {@link #system(String)} instead.
     *
     * @throws IllegalArgumentException if {@code subject} is {@code null}, {@link AccessSubject#system()},
     *                                  or an anonymous user with no login
     */
    public static ProcessActor from(AccessSubject subject) {
        if (!(subject instanceof AccessSubject.User user) || !user.signedIn()) {
            throw new IllegalArgumentException(
                    "A signed-in user is required for ProcessActor.from(subject); use ProcessActor.system() for trusted background work");
        }
        String stableId = user.recordId() == null ? user.username() : user.recordId().toString();
        var identity = new ProcessIdentity(ProcessActorId.of(stableId), user.username(), user.displayName());
        return new ProcessActor(identity, user.roles(),
                user.grantedPermissions().contains(CorePermissions.ADMINISTER_PROCESSES));
    }

    /**
     * Trusted background actor ({@code "system"}) with process administration rights, for scheduled
     * jobs, listeners, and migrations running without a signed-in user.
     */
    public static ProcessActor system() {
        return system("system");
    }

    /**
     * Named trusted background actor (for example {@code ProcessActor.system("order-expiry")}) with
     * process administration rights, for background jobs and integrations running without a signed-in user.
     */
    public static ProcessActor system(String name) {
        if (name == null || name.isBlank()) {
            throw new IllegalArgumentException("system actor name must not be blank");
        }
        return new ProcessActor(ProcessIdentity.unlinked(name), Set.of(), true);
    }

    public ProcessActorId id() {
        return identity.id();
    }

    public String username() {
        return identity.username();
    }

    public String displayName() {
        return identity.displayName();
    }

    /** Whether the actor holds {@code role} (compared normalized). */
    public boolean hasRole(String role) {
        return roles.contains(AccessSubject.normalizeRole(Objects.requireNonNull(role, "role")));
    }
}
