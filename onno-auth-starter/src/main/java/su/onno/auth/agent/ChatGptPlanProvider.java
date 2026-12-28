package su.onno.auth.agent;

import jakarta.servlet.http.HttpSession;
import org.springframework.http.HttpStatus;

import java.util.List;
import java.util.function.Function;

import static su.onno.auth.agent.AgentHttp.failure;

final class ChatGptPlanProvider implements AgentProvider {
    private final OpenAiChatGptOAuth oauth;
    private final OpenAiResponses responses;

    ChatGptPlanProvider(OpenAiChatGptOAuth oauth, OpenAiResponses responses) {
        this.oauth = oauth;
        this.responses = responses;
    }

    @Override
    public boolean usesServerKey() { return false; }

    @Override
    public Status status(HttpSession session, String owner) {
        return oauth.status(session, owner);
    }

    @Override
    public List<Model> models(HttpSession session, String owner) {
        return withAccess(session, owner, responses::planModels);
    }

    @Override
    public String reply(HttpSession session, String owner, List<AgentController.Message> context,
                        AgentController.Send input, String instructions) {
        return withAccess(session, owner, token -> {
            var model = AgentProvider.chooseModel(responses.planModels(token), input.model());
            return responses.reply(token, context, model, input.effort(), instructions, null);
        });
    }

    private <T> T withAccess(HttpSession session, String owner, Function<String, T> operation) {
        if (session == null) throw failure(HttpStatus.CONFLICT, "agent.error.reconnect");
        String token = oauth.accessToken(session, owner, null);
        try {
            return operation.apply(token);
        } catch (OpenAiResponses.RejectedToken rejected) {
            String renewed = oauth.accessToken(session, owner, token);
            try {
                return operation.apply(renewed);
            } catch (OpenAiResponses.RejectedToken rejectedAgain) {
                oauth.forgetRejectedToken(session, owner, renewed);
                throw failure(HttpStatus.CONFLICT, "agent.error.reconnect");
            }
        }
    }
}
