package su.onno.auth.aiagent;

import jakarta.servlet.http.HttpSession;
import org.springframework.http.HttpStatus;

import java.util.List;

import static su.onno.auth.aiagent.AiAgentHttp.failure;

final class OpenAiApiKeyProvider implements AiAgentProvider {
    private static final int MAX_OUTPUT_TOKENS = 2048;

    private final String apiKey;
    private final List<Model> models;
    private final OpenAiResponses responses;

    OpenAiApiKeyProvider(String apiKey, String model, OpenAiResponses responses) {
        this.apiKey = apiKey;
        this.models = List.of(new Model(model, model, List.of(), null, true));
        this.responses = responses;
    }

    @Override
    public Status status(HttpSession session, String owner) {
        return new Status("api-key", true);
    }

    @Override
    public List<Model> models(HttpSession session, String owner) {
        return models;
    }

    @Override
    public String reply(HttpSession session, String owner, List<AiAgentController.Message> context,
                        AiAgentController.Send input, String instructions) {
        var model = OpenAiResponses.chooseModel(models, input.model());
        try {
            return responses.reply(apiKey, context, model, input.effort(), instructions, MAX_OUTPUT_TOKENS);
        } catch (OpenAiResponses.RejectedToken rejected) {
            throw failure(HttpStatus.BAD_GATEWAY, "aiagent.error.apiKeyRejected");
        }
    }
}
