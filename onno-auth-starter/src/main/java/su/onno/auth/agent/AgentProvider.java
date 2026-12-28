package su.onno.auth.agent;

import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.servlet.http.HttpSession;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import su.onno.agent.spi.AgentPermissions;
import su.onno.agent.spi.AgentTool;

import java.io.Serializable;
import java.util.List;
import java.util.function.Consumer;

import static su.onno.auth.agent.AgentHttp.failure;

interface AgentProvider {
    /** Only server-key requests count toward optional per-user quotas. */
    default boolean usesServerKey() { return true; }

    Status status(HttpSession session, String owner);

    List<Model> models(HttpSession session, String owner);

    /** Prepares one reply; nothing is generated until {@link Exchange#next}. */
    Exchange open(HttpSession session, String owner, List<Turn> context,
                  AgentController.Send input, String instructions, List<AgentTool> tools);

    /** @param files images and PDFs; a text file is already part of {@code text} */
    record Turn(String role, String text, List<AgentFiles.Attached> files) {}

    /** Whether the provider refused a request because of what is attached: most often a model that cannot see. */
    static boolean refusesFiles(HttpStatusCode status, List<Turn> context) {
        return switch (status.value()) {
            case 400, 413, 415, 422 -> context.stream().anyMatch(turn -> !turn.files().isEmpty());
            default -> false;
        };
    }

    /** The conversation with the model behind one reply, in the provider's own wire format. */
    interface Exchange {
        /**
         * Runs the model once, handing over its text as it arrives.
         *
         * @param text receives each piece of text; an empty one means the model is still working
         * @param toolsAllowed false to make the model answer with what it already knows
         * @return the tools it wants called before it goes on; empty when it is done
         */
        List<ToolCall> next(boolean toolsAllowed, Consumer<String> text);

        /** Records what a requested call returned, for the next turn. */
        void answer(ToolCall call, String content);
    }

    /** @param arguments the JSON text the model wrote; it may be malformed */
    record ToolCall(String id, String name, String arguments) {}

    static Model chooseModel(List<Model> models, String requested) {
        if (requested != null && !requested.isBlank()) {
            return models.stream().filter(model -> model.id().equals(requested)).findFirst()
                    .orElseThrow(() -> failure(HttpStatus.BAD_REQUEST, "agent.error.modelUnavailable"));
        }
        if (models.isEmpty()) throw failure(HttpStatus.BAD_GATEWAY, "agent.error.model");
        return models.stream().filter(Model::preferred).findFirst().orElse(models.getFirst());
    }

    record Model(String id, String label, List<String> efforts, String defaultEffort, boolean preferred) implements Serializable {}

    /**
     * What the browser needs to offer the chat. With a server key the chat is ready for everyone. A
     * sign-in provider names itself, the address its sign-in ends on and, once connected, the account.
     *
     * @param workspace whether the assistant can look things up in the application
     * @param permissions the most a user can let it do there, or {@code null} without a workspace
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Status(String authentication, boolean ready, String provider, String redirectUri, String email, Boolean workspace,
                  AgentPermissions permissions) {
        static final Status SERVER_KEY = new Status("api-key", true, null, null, null);

        Status(String authentication, boolean ready, String provider, String redirectUri, String email) {
            this(authentication, ready, provider, redirectUri, email, null, null);
        }

        /** @param permissions the limit, or {@code null} when there is no workspace */
        Status withWorkspace(AgentPermissions permissions) {
            return new Status(authentication, ready, provider, redirectUri, email, permissions != null, permissions);
        }
    }
}
