package su.onno.auth.agent;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import su.onno.agent.spi.AgentTool;
import su.onno.auth.agent.AgentProvider.Model;
import su.onno.auth.agent.AgentProvider.ToolCall;

import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Function;

import static su.onno.auth.agent.AgentHttp.failure;

final class OpenAiResponses {
    static final String RESOURCE = "https://api.openai.com/v1";
    private static final String PREFERRED_MODEL = "gpt-6.2-sol";
    private final RestClient rest;
    private final ObjectMapper json = new ObjectMapper();

    OpenAiResponses(RestClient rest) {
        this.rest = rest;
    }

    /**
     * One reply of the Responses API. Nothing is stored at the provider, so every turn sends the whole
     * exchange again, the model's own output items (reasoning included) exactly as they came.
     *
     * @param access runs a request with a valid token, renewing it when the provider rejects it
     */
    AgentProvider.Exchange open(Access access, List<AgentProvider.Turn> context, Model model, String effort,
                                String instructions, List<AgentTool> tools, Integer maxOutputTokens) {
        if (effort != null && !effort.isBlank() && !model.efforts().contains(effort)) {
            throw failure(HttpStatus.BAD_REQUEST, "agent.error.effort");
        }
        var input = new ArrayList<Object>();
        for (var message : context) input.add(Map.of("role", message.role(), "content", content(message)));
        // Optional arguments stay optional; strict mode would make every one of them required.
        var functions = tools.stream().map(tool -> Map.of("type", "function", "name", tool.name(),
                "description", tool.description(), "parameters", tool.parameters(), "strict", false)).toList();
        return new AgentProvider.Exchange() {
            @Override
            public List<ToolCall> next(boolean toolsAllowed, Consumer<String> text) {
                var payload = new LinkedHashMap<String, Object>(Map.of(
                        "model", model.id(), "input", input, "instructions", instructions,
                        "store", false, "stream", true));
                if (maxOutputTokens != null) payload.put("max_output_tokens", maxOutputTokens);
                if (effort != null && !effort.isBlank()) payload.put("reasoning", Map.of("effort", effort));
                // Without it the model would lose its train of thought between tool calls. A model that
                // does not reason rejects the option.
                if (!model.efforts().isEmpty()) payload.put("include", List.of("reasoning.encrypted_content"));
                if (!functions.isEmpty()) {
                    payload.put("tools", functions);
                    if (!toolsAllowed) payload.put("tool_choice", "none");
                }
                var output = access.with(token -> send(token, payload, text, context));
                input.addAll(output);
                return output.stream().filter(item -> "function_call".equals(item.path("type").asText()))
                        .map(item -> new ToolCall(item.path("call_id").asText(), item.path("name").asText(),
                                item.path("arguments").asText())).toList();
            }

            @Override
            public void answer(ToolCall call, String content) {
                input.add(Map.of("type", "function_call_output", "call_id", call.id(), "output", content));
            }
        };
    }

    private static Object content(AgentProvider.Turn turn) {
        if (turn.files().isEmpty()) return turn.text();
        var parts = new ArrayList<Map<String, Object>>();
        if (!turn.text().isEmpty()) parts.add(Map.of("type", "input_text", "text", turn.text()));
        for (var file : turn.files()) {
            parts.add(file.image()
                    ? Map.of("type", "input_image", "image_url", file.dataUrl())
                    : Map.of("type", "input_file", "filename", file.name(), "file_data", file.dataUrl()));
        }
        return parts;
    }

    interface Access {
        <T> T with(Function<String, T> request);
    }

    private List<JsonNode> send(String token, Map<String, Object> payload, Consumer<String> text,
                                List<AgentProvider.Turn> context) {
        try {
            return rest.post().uri(RESOURCE + "/responses").headers(h -> h.setBearerAuth(token))
                    .accept(MediaType.TEXT_EVENT_STREAM).contentType(MediaType.APPLICATION_JSON)
                    .body(payload)
                    .exchange((request, response) -> {
                        HttpStatusCode status = response.getStatusCode();
                        if (!status.is2xxSuccessful()) {
                            if (AgentProvider.refusesFiles(status, context)) {
                                throw failure(HttpStatus.BAD_GATEWAY, "agent.error.fileRejected");
                            }
                            throw responseFailure(status, response.getBody());
                        }
                        return readOutput(response.getBody(), text);
                    });
        } catch (ResourceAccessException e) {
            throw failure(HttpStatus.BAD_GATEWAY, "agent.error.network");
        } catch (RestClientException e) {
            throw failure(HttpStatus.BAD_GATEWAY, "agent.error.reply");
        }
    }

    private RuntimeException responseFailure(HttpStatusCode status, InputStream body) {
        return switch (status.value()) {
            case 401 -> new RejectedToken();
            case 400 -> failure(HttpStatus.BAD_GATEWAY, "agent.error.invalidRequest");
            case 403 -> failure(HttpStatus.BAD_GATEWAY, "agent.error.forbidden");
            case 404 -> failure(HttpStatus.BAD_GATEWAY, "agent.error.modelAccess");
            case 429 -> failure(HttpStatus.TOO_MANY_REQUESTS,
                    quotaExceeded(body) ? "agent.error.quota" : "agent.error.rate");
            default -> failure(HttpStatus.BAD_GATEWAY, "agent.error.reply");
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
            throw failure(HttpStatus.TOO_MANY_REQUESTS, "agent.error.rate");
        } catch (RestClientException e) {
            throw failure(HttpStatus.BAD_GATEWAY, "agent.error.models");
        }
    }

    /** The turn's output items, once the provider says it is complete. */
    private static List<JsonNode> readOutput(InputStream stream, Consumer<String> text) throws IOException {
        var items = new ArrayList<JsonNode>();
        boolean completed = ServerSentEvents.read(stream, event -> {
            switch (event.path("type").asText()) {
                case "response.output_text.delta", "response.refusal.delta" -> {
                    String piece = event.path("delta").asText();
                    if (!piece.isEmpty()) text.accept(piece);
                    return false;
                }
                case "response.output_item.done" -> items.add(event.path("item"));
                case "response.completed" -> { return true; }
                case "response.incomplete" -> {
                    var reason = event.path("response").path("incomplete_details").path("reason").asText();
                    throw failure(HttpStatus.BAD_GATEWAY, "max_output_tokens".equals(reason)
                            ? "agent.error.outputLimit" : "agent.error.incomplete");
                }
                case "response.failed", "error" ->
                        throw failure(HttpStatus.BAD_GATEWAY, "agent.error.reply");
                default -> { }
            }
            text.accept("");
            return false;
        });
        if (!completed) throw failure(HttpStatus.BAD_GATEWAY, "agent.error.reply");
        return items;
    }

    static final class RejectedToken extends RuntimeException { }
}
