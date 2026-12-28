package su.onno.access;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Who is asking for data — the value every record-scoped read and write is evaluated against.
 *
 * <p>A {@link User} is a signed-in person: their login, normalized roles, the identity-linked
 * catalog record and display name (from the {@code IdentityLink}), explicitly granted permissions,
 * and app-defined attributes contributed by {@link AccessSubjectContributor} beans. {@link System}
 * is trusted framework or application code (posting, jobs, processes, migrations, connectors)
 * and is never scoped.
 *
 * <p>{@code System} is never <em>inferred</em> from a missing security context: every trusted entry
 * point passes it explicitly, so forgetting to resolve a user is a compile error rather than a
 * silent unscoped read. A subject is an immutable value, safe to capture into background tasks,
 * SSE subscriptions and MCP exchanges instead of relying on thread-local propagation.
 */
public sealed interface AccessSubject permits AccessSubject.User, AccessSubject.System {

    /** The normalized roles this subject holds (empty for {@link System}). */
    Set<String> roles();

    /**
     * Whether this subject is trusted code ({@link System}) that no entity grant or record policy
     * applies to. A signed-in user is never trusted, whatever roles they hold: what a user may do
     * comes from {@link RoleGrants}.
     */
    boolean trusted();

    /** The trusted, unscoped subject for background work, posting, migrations and connectors. */
    static AccessSubject system() {
        return System.INSTANCE;
    }

    /** A signed-in user with no identity record and no contributed attributes. */
    static User user(String username, Set<String> roles) {
        return new User(username, roles, null, Map.of());
    }

    /**
     * A signed-in user.
     *
     * @param username   the login (principal name)
     * @param roles      the granted roles, normalized to upper case without a {@code ROLE_} prefix
     * @param recordId   the identity-linked catalog record id, or {@code null} when no
     *                   {@code IdentityLink} is configured or no record matches
     * @param attributes app-defined attributes from {@link AccessSubjectContributor} beans
     * @param displayName the resolved display name, falling back to the login
     * @param grantedPermissions permissions explicitly granted by the application's roles
     */
    record User(String username, Set<String> roles, UUID recordId, Map<String, Object> attributes,
                String displayName, Set<Permission> grantedPermissions) implements AccessSubject {

        public User {
            Set<String> normalized = new LinkedHashSet<>();
            if (roles != null) {
                for (String role : roles) {
                    String n = normalizeRole(role);
                    if (!n.isEmpty()) normalized.add(n);
                }
            }
            roles = Collections.unmodifiableSet(normalized);
            attributes = attributes == null
                    ? Map.of()
                    : Collections.unmodifiableMap(new LinkedHashMap<>(attributes));
            displayName = displayName == null || displayName.isBlank() ? username : displayName;
            grantedPermissions = grantedPermissions == null ? Set.of() : Set.copyOf(grantedPermissions);
        }

        /** A user with the login as display name and no resolved permission grants. */
        public User(String username, Set<String> roles, UUID recordId, Map<String, Object> attributes) {
            this(username, roles, recordId, attributes, username, Set.of());
        }

        /** Whether this subject represents a signed-in user (non-blank {@link #username()}). */
        public boolean signedIn() {
            return username != null && !username.isBlank();
        }

        /** Whether the user holds {@code role} (compared normalized). */
        public boolean hasRole(String role) {
            return roles.contains(normalizeRole(role));
        }

        /** The contributed attribute {@code name}, or {@code null} when absent. */
        public Object attribute(String name) {
            return attributes.get(name);
        }

        /** A copy with {@code recordId} replaced. */
        public User withRecordId(UUID id) {
            return new User(username, roles, id, attributes, displayName, grantedPermissions);
        }

        /** A copy with {@code displayName} replaced (falls back to {@link #username()} when blank). */
        public User withDisplayName(String name) {
            return new User(username, roles, recordId, attributes, name, grantedPermissions);
        }

        /** A copy with {@code permissions} as its explicit permission grants. */
        public User withPermissions(Set<Permission> permissions) {
            return new User(username, roles, recordId, attributes, displayName, permissions);
        }

        /** A copy with {@code permissions} as its explicit permission grants. */
        public User withPermissions(Permission... permissions) {
            return withPermissions(permissions == null ? Set.of() : Set.of(permissions));
        }

        /** A copy with {@code extra} merged over the existing attributes. */
        public User withAttributes(Map<String, ?> extra) {
            Map<String, Object> merged = new LinkedHashMap<>(attributes);
            if (extra != null) merged.putAll(extra);
            return new User(username, roles, recordId, merged, displayName, grantedPermissions);
        }

        @Override
        public boolean trusted() {
            return false;
        }
    }

    /** Trusted code: posting, processes, jobs, migrations, connectors. Never record-scoped. */
    enum System implements AccessSubject {
        INSTANCE;

        @Override
        public Set<String> roles() {
            return Set.of();
        }

        @Override
        public boolean trusted() {
            return true;
        }
    }

    /**
     * The one role-name normalization of the framework: trim, upper-case and strip a {@code ROLE_}
     * prefix ({@code "ROLE_manager"} → {@code "MANAGER"}). Every comparison of role names — account
     * and identity-provider roles, {@link RoleGrants} role names and {@code fromIdp} aliases, command,
     * print-form, MCP-tool and workspace role lists — goes through it. Returns {@code ""} for
     * {@code null} or blank input.
     */
    static String normalizeRole(String role) {
        String normalized = role == null ? "" : role.trim().toUpperCase(Locale.ROOT);
        return normalized.startsWith("ROLE_") ? normalized.substring("ROLE_".length()) : normalized;
    }
}
