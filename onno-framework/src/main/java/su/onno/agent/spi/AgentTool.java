package su.onno.agent.spi;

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
     */
    public record Result(String content, String openLink) {
        public static Result of(String content) {
            return new Result(content, null);
        }
    }
}
