package su.onno.agent.spi;

import java.util.List;
import java.util.Map;
import java.util.function.Function;

/**
 * One thing the agent chat's model may do for the signed-in user, already bound to that user's access.
 *
 * @param name        function name the model calls ({@code find_records})
 * @param description what it does and when to use it, written for the model
 * @param parameters  JSON Schema of the arguments object
 * @param handler     runs the call; an {@code IllegalArgumentException} or a typed onno exception is
 *                    told to the model, which may correct itself, and anything else stays hidden
 */
public record AgentTool(String name, String description, Map<String, Object> parameters,
                        Function<Map<String, Object>, Result> handler) {

    /**
     * What a call produced.
     *
     * @param content  text for the model, usually JSON
     * @param openLink an {@code onno://} link the user's screen should now show, or {@code null}
     * @param changes  what to do once the user agrees, or what the call has done because the user's
     *                 {@link AgentPermissions} let it
     */
    public record Result(String content, String openLink, List<AgentChange> changes) {
        public Result {
            changes = List.copyOf(changes);
        }

        public Result(String content, String openLink) {
            this(content, openLink, List.of());
        }

        public static Result of(String content) {
            return new Result(content, null);
        }
    }
}
