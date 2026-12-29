package su.onno.auth.agent;

import jakarta.servlet.http.HttpSession;
import org.springframework.http.HttpStatus;
import su.onno.agent.spi.AgentTool;

import java.util.List;
import java.util.function.Function;

import static su.onno.auth.agent.AgentHttp.failure;

final class OpenAiApiKeyProvider implements ServerAgentProvider {
    /** Reasoning counts too: a tighter cap would cut a thoughtful answer short. */
    private static final int MAX_OUTPUT_TOKENS = 16_384;

    private final String apiKey;
    private final List<Model> models;
    private final OpenAiResponses responses;

    OpenAiApiKeyProvider(String apiKey, String model, OpenAiResponses responses) {
        this.apiKey = apiKey;
        this.models = List.of(new Model(model, model, List.of(), null, true));
        this.responses = responses;
    }

    @Override
    public List<Model> models(HttpSession session, String owner) {
        return models;
    }

    @Override
    public Exchange open(List<Turn> context, String requested, String effort, String instructions, List<AgentTool> tools) {
        var model = AgentProvider.chooseModel(models, requested);
        return responses.open(this::withKey, context, model, effort, instructions, tools, MAX_OUTPUT_TOKENS);
    }

    private <T> T withKey(Function<String, T> request) {
        try {
            return request.apply(apiKey);
        } catch (OpenAiResponses.RejectedToken rejected) {
            throw failure(HttpStatus.BAD_GATEWAY, "agent.error.apiKeyRejected");
        }
    }
}
