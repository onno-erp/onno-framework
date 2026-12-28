package su.onno.auth.agent;

import jakarta.servlet.http.HttpSession;
import com.fasterxml.jackson.annotation.JsonInclude;
import org.springframework.http.HttpStatus;

import java.util.List;

import static su.onno.auth.agent.AgentHttp.failure;

interface AgentProvider {
    /** Only server-key requests count toward optional per-user quotas. */
    default boolean usesServerKey() { return true; }

    Status status(HttpSession session, String owner);

    List<Model> models(HttpSession session, String owner);

    String reply(HttpSession session, String owner, List<AgentController.Message> context,
                 AgentController.Send input, String instructions);

    static Model chooseModel(List<Model> models, String requested) {
        if (requested != null && !requested.isBlank()) {
            return models.stream().filter(model -> model.id().equals(requested)).findFirst()
                    .orElseThrow(() -> failure(HttpStatus.BAD_REQUEST, "agent.error.modelUnavailable"));
        }
        if (models.isEmpty()) throw failure(HttpStatus.BAD_GATEWAY, "agent.error.model");
        return models.stream().filter(Model::preferred).findFirst().orElse(models.getFirst());
    }

    record Model(String id, String label, List<String> efforts, String defaultEffort, boolean preferred) {}
    /**
     * What the browser needs to offer the chat. With a server key the chat is ready for everyone. A
     * sign-in provider names itself, the address its sign-in ends on and, once connected, the account.
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Status(String authentication, boolean ready, String provider, String redirectUri, String email) {
        static final Status SERVER_KEY = new Status("api-key", true, null, null, null);
    }
}
