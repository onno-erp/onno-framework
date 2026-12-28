package su.onno.auth.agent;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpSession;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.util.StringUtils;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import su.onno.agent.spi.AgentTool;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.function.Consumer;

import static su.onno.auth.agent.AgentHttp.failure;

final class ChatCompletionsProvider implements AgentProvider {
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
        return Status.SERVER_KEY;
    }

    @Override
    public List<Model> models(HttpSession session, String owner) {
        return models;
    }

    @Override
    public Exchange open(HttpSession session, String owner, List<Turn> context,
                         AgentController.Send input, String instructions, List<AgentTool> tools) {
        var model = AgentProvider.chooseModel(models, input.model());
        if (StringUtils.hasText(input.effort())) {
            throw failure(HttpStatus.BAD_REQUEST, "agent.error.effort");
        }
        var messages = new ArrayList<Map<String, Object>>();
        messages.add(Map.of("role", "system", "content", instructions));
        for (var message : context) {
            messages.add(Map.of("role", message.role(), "content", content(message)));
        }
        var functions = tools.stream().map(tool -> Map.of("type", "function", "function",
                Map.of("name", tool.name(), "description", tool.description(), "parameters", tool.parameters()))).toList();
        return new Exchange() {
            @Override
            public List<ToolCall> next(boolean toolsAllowed, Consumer<String> text) {
                var payload = new LinkedHashMap<String, Object>(Map.of(
                        "model", model.id(), "messages", messages, "stream", true));
                if (!functions.isEmpty()) {
                    payload.put("tools", functions);
                    if (!toolsAllowed) payload.put("tool_choice", "none");
                }
                var turn = send(payload, text, context);
                if (!turn.calls().isEmpty()) messages.add(turn.message());
                return turn.calls();
            }

            @Override
            public void answer(ToolCall call, String content) {
                messages.add(Map.of("role", "tool", "tool_call_id", call.id(), "content", content));
            }
        };
    }

    /** Plain text stays a string: not every gateway knows content parts. */
    private static Object content(Turn turn) {
        if (turn.files().isEmpty()) return turn.text();
        var parts = new ArrayList<Map<String, Object>>();
        if (!turn.text().isEmpty()) parts.add(Map.of("type", "text", "text", turn.text()));
        for (var file : turn.files()) {
            parts.add(file.image()
                    ? Map.of("type", "image_url", "image_url", Map.of("url", file.dataUrl()))
                    : Map.of("type", "file", "file", Map.of("filename", file.name(), "file_data", file.dataUrl())));
        }
        return parts;
    }

    private Answer send(Map<String, Object> payload, Consumer<String> text, List<Turn> context) {
        try {
            return client.post().uri(endpoint)
                    .headers(headers -> headers.setBearerAuth(apiKey))
                    .accept(MediaType.TEXT_EVENT_STREAM).contentType(MediaType.APPLICATION_JSON)
                    .body(payload)
                    .exchange((request, response) -> {
                        if (!response.getStatusCode().is2xxSuccessful()) {
                            if (AgentProvider.refusesFiles(response.getStatusCode(), context)) {
                                throw failure(HttpStatus.BAD_GATEWAY, "agent.error.fileRejected");
                            }
                            throw rejected(response.getStatusCode());
                        }
                        return read(response.getBody(), text);
                    });
        } catch (ResourceAccessException e) {
            throw failure(HttpStatus.BAD_GATEWAY, "agent.error.network");
        } catch (RestClientException e) {
            throw failure(HttpStatus.BAD_GATEWAY, "agent.error.reply");
        }
    }

    private static AgentHttp.Failure rejected(HttpStatusCode status) {
        return switch (status.value()) {
            case 401, 403 -> failure(HttpStatus.BAD_GATEWAY, "agent.error.providerAccess");
            case 429 -> failure(HttpStatus.TOO_MANY_REQUESTS, "agent.error.rate");
            default -> failure(HttpStatus.BAD_GATEWAY, "agent.error.reply");
        };
    }

    private static Answer read(InputStream stream, Consumer<String> text) throws IOException {
        var said = new StringBuilder();
        // A call arrives in pieces: its id and name once, its arguments as fragments, keyed by index.
        var parts = new TreeMap<Integer, CallParts>();
        var finish = new String[1];
        ServerSentEvents.read(stream, event -> {
            if (event.hasNonNull("error")) throw failure(HttpStatus.BAD_GATEWAY, "agent.error.reply");
            JsonNode choice = event.at("/choices/0");
            String piece = choice.at("/delta/content").asText("");
            if (piece.isEmpty()) piece = choice.at("/delta/refusal").asText("");
            said.append(piece);
            text.accept(piece);
            for (JsonNode call : choice.at("/delta/tool_calls")) {
                parts.computeIfAbsent(index(call, parts), index -> new CallParts()).add(call);
            }
            if (choice.hasNonNull("finish_reason")) finish[0] = choice.path("finish_reason").asText();
            return false;
        });
        if ("length".equals(finish[0])) throw failure(HttpStatus.BAD_GATEWAY, "agent.error.outputLimit");
        // A stream that breaks off, or is cut off by a filter, is not a finished answer.
        if (finish[0] == null || "content_filter".equals(finish[0])) throw failure(HttpStatus.BAD_GATEWAY, "agent.error.incomplete");
        return new Answer(said.toString(), parts.values().stream().map(CallParts::call).toList());
    }

    /** Which call a fragment belongs to. Some gateways leave the index out; a new id then starts a new call. */
    private static int index(JsonNode piece, TreeMap<Integer, CallParts> parts) {
        if (piece.hasNonNull("index")) return piece.path("index").asInt();
        if (parts.isEmpty()) return 0;
        String id = piece.path("id").asText("");
        return id.isEmpty() || parts.lastEntry().getValue().id.toString().equals(id) ? parts.lastKey() : parts.lastKey() + 1;
    }

    private static final class CallParts {
        private final StringBuilder id = new StringBuilder();
        private final StringBuilder name = new StringBuilder();
        private final StringBuilder arguments = new StringBuilder();

        void add(JsonNode piece) {
            // Some gateways repeat the id and name on every fragment.
            if (id.isEmpty()) id.append(piece.path("id").asText(""));
            if (name.isEmpty()) name.append(piece.at("/function/name").asText(""));
            arguments.append(piece.at("/function/arguments").asText(""));
        }

        ToolCall call() {
            return new ToolCall(id.toString(), name.toString(), arguments.toString());
        }
    }

    private record Answer(String said, List<ToolCall> calls) {
        Map<String, Object> message() {
            return Map.of("role", "assistant", "content", said, "tool_calls", calls.stream()
                    .map(call -> Map.of("id", call.id(), "type", "function",
                            "function", Map.of("name", call.name(), "arguments", call.arguments()))).toList());
        }
    }
}
