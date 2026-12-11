package su.onno.auth.agent;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.util.UriComponentsBuilder;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * OpenAI as the agent's provider: the user signs in with their ChatGPT account, and replies use
 * the Responses API on that account's plan.
 */
final class OpenAiAgentProvider implements AgentProvider {

    static final String ISSUER = "https://auth.openai.com";
    static final String RESOURCE = "https://api.openai.com/v1";
    private static final String REDIRECT_URI = "http://127.0.0.1:1455/auth/callback";
    /** The scope that bills replies to the user's ChatGPT plan; a sign-in without it is useless. */
    private static final String PLAN_SCOPE = "chatgpt.tokens.use.direct";
    private static final String CLIENT = "dynamic_agent_client";
    private static final String PREFERRED_MODEL = "gpt-6.2-sol";

    private final String hostId;
    private final RestClient auth;
    private final RestClient api;
    private final JwtDecoder decoder;
    private final ObjectMapper json = new ObjectMapper();

    /**
     * @param auth client for the sign-in endpoints (short timeouts)
     * @param api  client for replies, which may take minutes
     */
    OpenAiAgentProvider(UUID hostId, RestClient auth, RestClient api, JwtDecoder decoder) {
        this.hostId = "urn:uuid:" + Objects.requireNonNull(hostId);
        this.auth = auth;
        this.api = api;
        this.decoder = decoder;
    }

    @Override
    public String name() {
        return "ChatGPT";
    }

    @Override
    public String redirectUri() {
        return REDIRECT_URI;
    }

    @Override
    public String authorizeUrl(String state, String nonce, String codeChallenge) {
        return UriComponentsBuilder.fromUriString(ISSUER + "/api/accounts/authorize")
                .queryParam("client_id", CLIENT)
                .queryParam("agent_name_hint", "onno")
                .queryParam("ext_agent_host_id", hostId)
                .queryParam("response_type", "code")
                .queryParam("redirect_uri", REDIRECT_URI)
                .queryParam("scope", "openid profile email offline_access resource.invoke " + PLAN_SCOPE)
                .queryParam("resource", RESOURCE)
                .queryParam("state", state)
                .queryParam("nonce", nonce)
                .queryParam("code_challenge", codeChallenge)
                .queryParam("code_challenge_method", "S256")
                .build().encode().toUriString();
    }

    @Override
    public Credentials connect(MultiValueMap<String, String> callback, String nonce, String codeVerifier) {
        String code = callback.getFirst("code");
        String clientId = callback.getFirst("client_id");
        if (code == null || code.isBlank() || clientId == null || !clientId.startsWith("oaiapp_")) {
            throw new AgentFailure(HttpStatus.BAD_REQUEST, "agent.error.url");
        }
        var form = new LinkedMultiValueMap<String, String>();
        form.add("grant_type", "authorization_code");
        form.add("client_id", clientId);
        form.add("code", code);
        form.add("code_verifier", codeVerifier);
        form.add("redirect_uri", REDIRECT_URI);
        form.add("resource", RESOURCE);

        JsonNode response;
        Jwt jwt;
        try {
            response = token(form);
            if (response == null || response.path("id_token").asText().isBlank()) {
                throw new AgentFailure(HttpStatus.BAD_GATEWAY, "agent.error.exchange");
            }
            jwt = decoder.decode(response.path("id_token").asText());
        } catch (RestClientException | JwtException e) {
            throw new AgentFailure(HttpStatus.BAD_GATEWAY, "agent.error.exchange");
        }
        var now = Instant.now();
        if (jwt.getAudience() == null || !jwt.getAudience().contains(clientId)
                || !nonce.equals(jwt.getClaimAsString("nonce"))
                || jwt.getSubject() == null || jwt.getSubject().isBlank()
                || jwt.getExpiresAt() == null || !jwt.getExpiresAt().isAfter(now)) {
            throw new AgentFailure(HttpStatus.BAD_GATEWAY, "agent.error.exchange");
        }
        return credentials(response, clientId, jwt.getClaimAsString("email"), now, false);
    }

    @Override
    public Credentials refresh(Credentials current) {
        var form = new LinkedMultiValueMap<String, String>();
        form.add("grant_type", "refresh_token");
        form.add("client_id", current.client());
        form.add("refresh_token", current.refreshToken());
        form.add("resource", RESOURCE);
        try {
            return credentials(token(form), current.client(), current.email(), Instant.now(), true);
        } catch (HttpClientErrorException.BadRequest | HttpClientErrorException.Unauthorized expired) {
            throw new Expired();
        } catch (RestClientException unavailable) {
            throw new AgentFailure(HttpStatus.BAD_GATEWAY, "agent.error.reply");
        }
    }

    private JsonNode token(MultiValueMap<String, String> form) {
        return auth.post().uri(ISSUER + "/api/accounts/oauth/token")
                .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .body(form).retrieve().body(JsonNode.class);
    }

    private static Credentials credentials(JsonNode response, String clientId, String email, Instant now, boolean refreshing) {
        if (response == null) {
            throw new AgentFailure(HttpStatus.BAD_GATEWAY, "agent.error.exchange");
        }
        if ((!refreshing || response.hasNonNull("scope"))
                && !Arrays.asList(response.path("scope").asText().split("\\s+")).contains(PLAN_SCOPE)) {
            throw new AgentFailure(HttpStatus.BAD_REQUEST, "agent.error.permission");
        }
        String token = response.path("access_token").asText();
        String refresh = response.path("refresh_token").asText();
        long expiresIn = response.path("expires_in").asLong();
        if (!"bearer".equalsIgnoreCase(response.path("token_type").asText())
                || token.isBlank() || refresh.isBlank() || expiresIn <= 0 || expiresIn > Integer.MAX_VALUE) {
            throw new AgentFailure(HttpStatus.BAD_GATEWAY, "agent.error.exchange");
        }
        return new Credentials(email, clientId, token, refresh, now.plusSeconds(expiresIn));
    }

    @Override
    public String reply(String token, List<Message> context, String requestedModel, String effort, String instructions) {
        var input = context.stream().map(message -> Map.of("role", message.role(), "content", message.text())).toList();
        try {
            Model model = chooseModel(models(token), requestedModel);
            var payload = new LinkedHashMap<String, Object>(Map.of(
                    "model", model.id(), "input", input, "instructions", instructions,
                    "store", false, "stream", true, "max_output_tokens", 2048));
            if (effort != null && !effort.isBlank()) {
                if (!model.efforts().contains(effort)) {
                    throw new AgentFailure(HttpStatus.BAD_REQUEST, "agent.error.effort");
                }
                payload.put("reasoning", Map.of("effort", effort));
            }
            return api.post().uri(RESOURCE + "/responses").headers(h -> h.setBearerAuth(token))
                    .accept(MediaType.TEXT_EVENT_STREAM).contentType(MediaType.APPLICATION_JSON)
                    .body(payload)
                    .exchange((request, response) -> {
                        HttpStatusCode status = response.getStatusCode();
                        if (status.value() == 401) throw new RejectedToken();
                        if (status.value() == 429) throw new AgentFailure(HttpStatus.TOO_MANY_REQUESTS, "agent.error.rate");
                        if (!status.is2xxSuccessful()) throw new AgentFailure(HttpStatus.BAD_GATEWAY, "agent.error.reply");
                        return readAnswer(response.getBody());
                    });
        } catch (HttpClientErrorException.Unauthorized e) {
            throw new RejectedToken();
        } catch (HttpClientErrorException.TooManyRequests e) {
            throw new AgentFailure(HttpStatus.TOO_MANY_REQUESTS, "agent.error.rate");
        } catch (RestClientException e) {
            throw new AgentFailure(HttpStatus.BAD_GATEWAY, "agent.error.reply");
        }
    }

    @Override
    public List<Model> models(String token) {
        try {
            JsonNode response = api.get().uri(RESOURCE + "/models").headers(h -> h.setBearerAuth(token))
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
            throw new AgentFailure(HttpStatus.TOO_MANY_REQUESTS, "agent.error.rate");
        } catch (RestClientException e) {
            throw new AgentFailure(HttpStatus.BAD_GATEWAY, "agent.error.models");
        }
    }

    private static Model chooseModel(List<Model> models, String requested) {
        if (requested != null && !requested.isBlank()) {
            return models.stream().filter(model -> model.id().equals(requested)).findFirst()
                    .orElseThrow(() -> new AgentFailure(HttpStatus.BAD_REQUEST, "agent.error.modelUnavailable"));
        }
        if (models.isEmpty()) throw new AgentFailure(HttpStatus.BAD_GATEWAY, "agent.error.model");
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
                    case "response.failed", "response.incomplete", "error" ->
                            throw new AgentFailure(HttpStatus.BAD_GATEWAY, "agent.error.reply");
                    default -> { }
                }
            }
        }
        throw new AgentFailure(HttpStatus.BAD_GATEWAY, "agent.error.reply");
    }
}
