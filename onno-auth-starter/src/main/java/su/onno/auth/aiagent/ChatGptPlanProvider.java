package su.onno.auth.aiagent;

import jakarta.servlet.http.HttpSession;
import org.springframework.http.HttpStatus;

import java.util.List;
import java.util.function.Function;

import static su.onno.auth.aiagent.AiAgentHttp.failure;

final class ChatGptPlanProvider implements AiAgentProvider {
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
        return new Status("chatgpt", oauth.status(session, owner).connected());
    }

    @Override
    public List<Model> models(HttpSession session, String owner) {
        return withAccess(session, owner, responses::planModels);
    }

    @Override
    public String reply(HttpSession session, String owner, List<AiAgentController.Message> context,
                        AiAgentController.Send input, String instructions) {
        return withAccess(session, owner, token -> {
            var model = AiAgentProvider.chooseModel(responses.planModels(token), input.model());
            return responses.reply(token, context, model, input.effort(), instructions, null);
        });
    }

    private <T> T withAccess(HttpSession session, String owner, Function<String, T> operation) {
        if (session == null) throw failure(HttpStatus.CONFLICT, "chatgpt.error.reconnect");
        String token = oauth.accessToken(session, owner, null);
        try {
            return operation.apply(token);
        } catch (OpenAiResponses.RejectedToken rejected) {
            String renewed = oauth.accessToken(session, owner, token);
            try {
                return operation.apply(renewed);
            } catch (OpenAiResponses.RejectedToken rejectedAgain) {
                oauth.forgetRejectedToken(session, owner, renewed);
                throw failure(HttpStatus.CONFLICT, "chatgpt.error.reconnect");
            }
        }
    }
}
