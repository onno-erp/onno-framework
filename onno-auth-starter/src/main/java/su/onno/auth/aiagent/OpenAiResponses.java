package su.onno.auth.aiagent;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import su.onno.auth.aiagent.AiAgentProvider.Model;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static su.onno.auth.aiagent.AiAgentHttp.failure;

final class OpenAiResponses {
    static final String RESOURCE = "https://api.openai.com/v1";
    private static final String PREFERRED_MODEL = "gpt-6.2-sol";
    private final RestClient rest;
    private final ObjectMapper json = new ObjectMapper();

    OpenAiResponses(RestClient rest) {
        this.rest = rest;
    }

    String reply(String token, List<AiAgentController.Message> context, Model model,
                 String effort, String instructions, Integer maxOutputTokens) {
        var input = context.stream().map(message -> Map.of("role", message.role(), "content", message.text())).toList();
        try {
            var payload = new LinkedHashMap<String, Object>(Map.of(
                    "model", model.id(), "input", input, "instructions", instructions,
                    "store", false, "stream", true));
            if (maxOutputTokens != null) {
                payload.put("max_output_tokens", maxOutputTokens);
            }
            if (effort != null && !effort.isBlank()) {
                if (!model.efforts().contains(effort)) {
                    throw failure(HttpStatus.BAD_REQUEST, "aiagent.error.effort");
                }
                payload.put("reasoning", Map.of("effort", effort));
            }
            return rest.post().uri(RESOURCE + "/responses").headers(h -> h.setBearerAuth(token))
                    .accept(MediaType.TEXT_EVENT_STREAM).contentType(MediaType.APPLICATION_JSON)
                    .body(payload)
                    .exchange((request, response) -> {
                        HttpStatusCode status = response.getStatusCode();
                        if (!status.is2xxSuccessful()) {
                            throw responseFailure(status, response.getBody());
                        }
                        return readAnswer(response.getBody());
                    });
        } catch (ResourceAccessException e) {
            throw failure(HttpStatus.BAD_GATEWAY, "aiagent.error.network");
        } catch (RestClientException e) {
            throw failure(HttpStatus.BAD_GATEWAY, "aiagent.error.reply");
        }
    }

    private RuntimeException responseFailure(HttpStatusCode status, InputStream body) {
        return switch (status.value()) {
            case 401 -> new RejectedToken();
            case 400 -> failure(HttpStatus.BAD_GATEWAY, "aiagent.error.invalidRequest");
            case 403 -> failure(HttpStatus.BAD_GATEWAY, "aiagent.error.forbidden");
            case 404 -> failure(HttpStatus.BAD_GATEWAY, "aiagent.error.modelAccess");
            case 429 -> failure(HttpStatus.TOO_MANY_REQUESTS,
                    quotaExceeded(body) ? "aiagent.error.quota" : "aiagent.error.rate");
            default -> failure(HttpStatus.BAD_GATEWAY, "aiagent.error.reply");
        };
    }

    private boolean quotaExceeded(InputStream body) {
        try {
            var response = json.readTree(body.readNBytes(8192));
            if (response == null) return false;
            var error = response.path("error");
            if ("insufficient_quota".equals(error.path("type").asText())) return true;
            return switch (error.path("code").asText()) {
                case "insufficient_quota", "credit_balance_exhausted", "billing_hard_limit_reached",
                     "organization_spend_limit_exceeded", "project_spend_limit_exceeded",
                     "api_key_spend_limit_exceeded", "organization_usage_limit_exceeded" -> true;
                default -> false;
            };
        } catch (IOException e) {
            return false;
        }
    }

    List<Model> planModels(String token) {
        try {
            JsonNode response = rest.get().uri(RESOURCE + "/models").headers(h -> h.setBearerAuth(token))
                    .retrieve().body(JsonNode.class);
            if (response == null) return List.of();
            var models = new ArrayList<Model>();
            for (JsonNode value : response.path("models")) {
                String slug = value.path("slug").asText();
                if (slug.isBlank() || !"list".equals(value.path("visibility").asText())) continue;
                var efforts = new ArrayList<String>();
                for (JsonNode level : value.path("supported_reasoning_levels")) {
                    String effort = level.path("effort").asText();
                    if (!effort.isBlank()) efforts.add(effort);
                }
                String label = value.path("display_name").asText();
                String defaultEffort = value.path("default_reasoning_level").asText(null);
                models.add(new Model(slug, label.isBlank() ? slug : label, List.copyOf(efforts),
                        defaultEffort, PREFERRED_MODEL.equals(slug)));
            }
            return List.copyOf(models);
        } catch (HttpClientErrorException.Unauthorized e) {
            throw new RejectedToken();
        } catch (HttpClientErrorException.TooManyRequests e) {
            throw failure(HttpStatus.TOO_MANY_REQUESTS, "aiagent.error.rate");
        } catch (RestClientException e) {
            throw failure(HttpStatus.BAD_GATEWAY, "aiagent.error.models");
        }
    }

    static Model chooseModel(List<Model> models, String requested) {
        if (requested != null && !requested.isBlank()) {
            return models.stream().filter(model -> model.id().equals(requested)).findFirst()
                    .orElseThrow(() -> failure(HttpStatus.BAD_REQUEST, "aiagent.error.modelUnavailable"));
        }
        if (models.isEmpty()) throw failure(HttpStatus.BAD_GATEWAY, "aiagent.error.model");
        return models.stream().filter(Model::preferred).findFirst().orElse(models.getFirst());
    }

    private String readAnswer(InputStream stream) throws IOException {
        var answer = new StringBuilder();
        var data = new StringBuilder();
        try (var lines = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            for (String line; (line = lines.readLine()) != null; ) {
                if (line.startsWith("data:")) {
                    if (!data.isEmpty()) data.append('\n');
                    data.append(line.substring(5).stripLeading());
                }
                if (!line.isEmpty() || data.isEmpty()) continue;
                if ("[DONE]".contentEquals(data)) break;
                JsonNode event = json.readTree(data.toString());
                data.setLength(0);
                switch (event.path("type").asText()) {
                    case "response.output_text.delta", "response.refusal.delta" ->
                            answer.append(event.path("delta").asText());
                    case "response.completed" -> {
                        if (!answer.toString().isBlank()) return answer.toString();
                    }
                    case "response.incomplete" -> {
                        var reason = event.path("response").path("incomplete_details").path("reason").asText();
                        throw failure(HttpStatus.BAD_GATEWAY, "max_output_tokens".equals(reason)
                                ? "aiagent.error.outputLimit" : "aiagent.error.incomplete");
                    }
                    case "response.failed", "error" ->
                            throw failure(HttpStatus.BAD_GATEWAY, "aiagent.error.reply");
                    default -> { }
                }
            }
        }
        throw failure(HttpStatus.BAD_GATEWAY, "aiagent.error.reply");
    }

    static final class RejectedToken extends RuntimeException { }
}
