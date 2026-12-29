package su.onno.agent.spi;

import su.onno.access.AccessSubject;

import java.util.Collection;

/**
 * Adds lookups to the default workspace and to explicitly configured background runs. Register
 * a Spring bean. Bind handlers to the supplied subject each time, checking entity grants and record
 * scope. Return an empty list when none apply. Neither a screen hint nor model input grants access.
 *
 * <p>Implementations are trusted application code. Only read data here. Use the application's
 * commands for mutations so authorization and confirmation apply.
 */
@FunctionalInterface
public interface AgentToolContributor {

    Collection<AgentTool> tools(Context context);

    /**
     * @param subject the caller, including the record identity and role grants
     * @param screen the untrusted chat screen, or {@link AgentWorkspace.Screen#UNKNOWN} for a job
     * @param automation the application-defined run name, or null in an interactive chat
     */
    record Context(AccessSubject.User subject, AgentWorkspace.Screen screen, String automation) {
        public boolean background() {
            return automation != null;
        }
    }
}
