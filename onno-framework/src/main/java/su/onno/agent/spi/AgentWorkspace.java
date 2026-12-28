package su.onno.agent.spi;

import java.security.Principal;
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
     * @param tools        tools that read as this user, and can change nothing
     */
    record Session(String instructions, List<AgentTool> tools) {
        public Session {
            tools = List.copyOf(tools);
        }
    }

    Session open(Principal user, Screen screen);
}
