package su.onno.auth.aiagent;

import jakarta.servlet.http.HttpSession;

import java.util.List;

interface AiAgentProvider {
    Status status(HttpSession session, String owner);

    List<Model> models(HttpSession session, String owner);

    String reply(HttpSession session, String owner, List<AiAgentController.Message> context,
                 AiAgentController.Send input, String instructions);

    record Model(String id, String label, List<String> efforts, String defaultEffort, boolean preferred) {}
    record Status(String authentication, boolean ready) {}
}
