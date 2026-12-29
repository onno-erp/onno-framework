package su.onno.agent.spi;

import su.onno.access.AccessSubject;
import su.onno.error.UnsupportedCapabilityException;

import java.security.Principal;
import java.util.Collection;
import java.util.List;

/**
 * Lets the agent chat (in {@code onno-auth-starter}) see the application for one user. The contract
 * between the chat and {@code onno-web-starter}, which implements it over the record-scoped query
 * services; without an implementation the chat is a plain text assistant.
 */
public interface AgentWorkspace {

    /**
     * What the user has in front of them, as their browser reports it. Untrusted: a hint about what
     * "this order" means, never a permission.
     *
     * @param path  route of the screen the user looks at ({@code /documents/orders/<id>}), or {@code null}
     * @param pages the application's own pages the user's navigation reaches
     */
    record Screen(String path, List<Page> pages) {
        public static final Screen UNKNOWN = new Screen(null, List.of());

        public Screen {
            pages = pages == null ? List.of() : List.copyOf(pages);
        }
    }

    /** A page the user can open: its route ({@code /ops}) and its navigation label. */
    record Page(String path, String title) {
    }

    /**
     * What the model gets to work with for one message.
     *
     * @param instructions the application's map and how to use the tools, added to the system prompt
     * @param tools        tools that act as this user; to change something, one returns {@link AgentTool.Result#changes()}
     */
    record Session(String instructions, List<AgentTool> tools) {
        public Session {
            tools = List.copyOf(tools);
        }
    }

    Session open(Principal user, Screen screen);

    /**
     * Built-in, read-only tools eligible for a background run. The runtime adds contributors and
     * filters the result by the run's explicit allowlist. No chat instructions, navigation or writes.
     */
    default Collection<AgentTool> lookups(AccessSubject.User subject) {
        return List.of();
    }

    /**
     * The same for a user who chose what the model may do. A workspace that does not override this
     * proposes everything it wants changed.
     */
    default Session open(Principal user, Screen screen, AgentPermissions permissions) {
        return open(user, screen);
    }

    /**
     * Carries out what a tool proposed after the user agreed to it, or an {@linkplain AgentChange#undo undo},
     * in the given order. The user's rights are checked now, not when the changes were proposed. Changes that can
     * share a transaction are done together or not at all; the others one by one, and one that is refused does not
     * stop the rest.
     *
     * @return the same changes in the same order: {@linkplain AgentChange#done done}, or
     *         {@linkplain AgentChange#refused refused} with the reason
     * @throws su.onno.error.OnnoException when the first of them is refused together with those it shares a
     *         transaction with; nothing has been done then
     */
    default List<AgentChange> apply(Principal user, List<AgentChange> changes) {
        throw new UnsupportedCapabilityException("This workspace cannot change records");
    }
}
