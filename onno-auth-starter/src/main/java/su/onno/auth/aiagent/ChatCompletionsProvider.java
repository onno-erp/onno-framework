package su.onno.auth.aiagent;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpSession;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.util.StringUtils;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static su.onno.auth.aiagent.AiAgentHttp.failure;

final class ChatCompletionsProvider implements AiAgentProvider {
    private final URI endpoint;
    private final String apiKey;
    private final List<Model> models;
    private final RestClient client;

    ChatCompletionsProvider(URI endpoint, String apiKey, String model, RestClient client) {
        this.endpoint = endpoint;
        this.apiKey = apiKey;
        this.models = List.of(new Model(model, model, List.of(), null, true));
        this.client = client;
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
        var model = AiAgentProvider.chooseModel(models, input.model());
        if (StringUtils.hasText(input.effort())) {
            throw failure(HttpStatus.BAD_REQUEST, "aiagent.error.effort");
        }
        var messages = new ArrayList<Map<String, String>>(context.size() + 1);
        messages.add(Map.of("role", "system", "content", instructions));
        for (var message : context) {
            messages.add(Map.of("role", message.role(), "content", message.text()));
        }

        try {
            var response = client.post().uri(endpoint)
                    .headers(headers -> headers.setBearerAuth(apiKey))
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(Map.of("model", model.id(), "messages", messages, "stream", false))
                    .retrieve().body(JsonNode.class);
            var answer = response == null ? null : response.at("/choices/0/message/content").textValue();
            if (!StringUtils.hasText(answer)) {
                throw failure(HttpStatus.BAD_GATEWAY, "aiagent.error.reply");
            }
            return answer;
        } catch (RestClientResponseException e) {
            throw switch (e.getStatusCode().value()) {
                case 401, 403 -> failure(HttpStatus.BAD_GATEWAY, "aiagent.error.providerAccess");
                case 429 -> failure(HttpStatus.TOO_MANY_REQUESTS, "aiagent.error.rate");
                default -> failure(HttpStatus.BAD_GATEWAY, "aiagent.error.reply");
            };
        } catch (RestClientException e) {
            throw failure(HttpStatus.BAD_GATEWAY, "aiagent.error.reply");
        }
    }
}
