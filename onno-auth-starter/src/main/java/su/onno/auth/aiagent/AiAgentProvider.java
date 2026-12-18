package su.onno.auth.aiagent;

import jakarta.servlet.http.HttpSession;
import org.springframework.http.HttpStatus;

import java.util.List;

import static su.onno.auth.aiagent.AiAgentHttp.failure;

interface AiAgentProvider {
    /** Only server-key requests count toward optional per-user quotas. */
    default boolean usesServerKey() { return true; }

    Status status(HttpSession session, String owner);

    List<Model> models(HttpSession session, String owner);

    String reply(HttpSession session, String owner, List<AiAgentController.Message> context,
                 AiAgentController.Send input, String instructions);

    static Model chooseModel(List<Model> models, String requested) {
        if (requested != null && !requested.isBlank()) {
            return models.stream().filter(model -> model.id().equals(requested)).findFirst()
                    .orElseThrow(() -> failure(HttpStatus.BAD_REQUEST, "aiagent.error.modelUnavailable"));
        }
        if (models.isEmpty()) throw failure(HttpStatus.BAD_GATEWAY, "aiagent.error.model");
        return models.stream().filter(Model::preferred).findFirst().orElse(models.getFirst());
    }

    record Model(String id, String label, List<String> efforts, String defaultEffort, boolean preferred) {}
    record Status(String authentication, boolean ready) {}
}
