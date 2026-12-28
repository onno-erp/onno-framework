package su.onno.auth.agent;

import su.onno.auth.agent.AgentProvider.Status;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpSession;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.util.UriComponentsBuilder;
import org.springframework.web.util.WebUtils;

import java.io.Serializable;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Base64;
import java.util.Objects;
import java.util.UUID;

import static su.onno.auth.agent.AgentHttp.failure;
import static su.onno.auth.agent.OpenAiResponses.RESOURCE;

final class OpenAiChatGptOAuth {

    static final String ISSUER = "https://auth.openai.com";
    private static final String REDIRECT_URI = "http://127.0.0.1:1455/auth/callback";
    private static final String PLAN_SCOPE = "chatgpt.tokens.use.direct";
    private static final String CLIENT = "dynamic_agent_client";
    private static final String ATTEMPT = OpenAiChatGptOAuth.class.getName() + ".attempt";
    private static final String CONNECTION = OpenAiChatGptOAuth.class.getName() + ".connection";
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final Base64.Encoder BASE64 = Base64.getUrlEncoder().withoutPadding();

    private final String hostId;
    private final RestClient rest;
    private final JwtDecoder decoder;

    OpenAiChatGptOAuth(UUID hostId, RestClient rest, JwtDecoder decoder) {
        this.hostId = "urn:uuid:" + Objects.requireNonNull(hostId);
        this.rest = rest;
        this.decoder = decoder;
    }

    private static Status status(boolean connected, String email) {
        return new Status("sign-in", connected, "ChatGPT", REDIRECT_URI, email);
    }

    Status status(HttpSession session, String owner) {
        var connection = session == null ? null : (Connection) session.getAttribute(CONNECTION);
        boolean connected = connection != null && connection.owner().equals(owner);
        return status(connected, connected ? connection.email() : null);
    }

    String start(HttpSession session, String owner) {
        var attempt = new Attempt(owner, random(), random(), random(), Instant.now().plusSeconds(300), false);
        synchronized (WebUtils.getSessionMutex(session)) {
            session.setAttribute(ATTEMPT, attempt);
        }
        String url = UriComponentsBuilder.fromUriString(ISSUER + "/api/accounts/authorize")
                .queryParam("client_id", CLIENT)
                .queryParam("agent_name_hint", "onno")
                .queryParam("ext_agent_host_id", hostId)
                .queryParam("response_type", "code")
                .queryParam("redirect_uri", REDIRECT_URI)
                .queryParam("scope", "openid profile email offline_access resource.invoke " + PLAN_SCOPE)
                .queryParam("resource", RESOURCE)
                .queryParam("state", attempt.state())
                .queryParam("nonce", attempt.nonce())
                .queryParam("code_challenge", challenge(attempt.verifier()))
                .queryParam("code_challenge_method", "S256")
                .build().encode().toUriString();
        return url;
    }

    Status finish(HttpSession session, String owner, String url) {
        var callback = parseCallback(url);
        if (session == null) {
            throw failure(HttpStatus.CONFLICT, "agent.error.attempt");
        }

        Attempt claimed;
        synchronized (WebUtils.getSessionMutex(session)) {
            var pending = (Attempt) session.getAttribute(ATTEMPT);
            if (pending == null || !pending.owner().equals(owner) || pending.exchanging()
                    || !pending.expiresAt().isAfter(Instant.now())) {
                throw failure(HttpStatus.CONFLICT, "agent.error.attempt");
            }
            if (!pending.state().equals(callback.getFirst("state"))) {
                throw failure(HttpStatus.BAD_REQUEST, "agent.error.state");
            }
            if (callback.containsKey("error")) {
                session.removeAttribute(ATTEMPT);
                throw failure(HttpStatus.BAD_REQUEST, "agent.error.denied");
            }
            String code = callback.getFirst("code");
            String clientId = callback.getFirst("client_id");
            if (code == null || code.isBlank() || clientId == null || !clientId.startsWith("oaiapp_")) {
                throw failure(HttpStatus.BAD_REQUEST, "agent.error.url");
            }
            claimed = new Attempt(owner, pending.state(), pending.nonce(), pending.verifier(), pending.expiresAt(), true);
            session.setAttribute(ATTEMPT, claimed);
        }

        try {
            var connection = exchange(claimed, callback.getFirst("code"), callback.getFirst("client_id"));
            synchronized (WebUtils.getSessionMutex(session)) {
                if (!claimed.equals(session.getAttribute(ATTEMPT))) {
                    throw failure(HttpStatus.CONFLICT, "agent.error.attempt");
                }
                session.setAttribute(CONNECTION, connection);
            }
            return status(true, connection.email());
        } finally {
            synchronized (WebUtils.getSessionMutex(session)) {
                if (claimed.equals(session.getAttribute(ATTEMPT))) {
                    session.removeAttribute(ATTEMPT);
                }
            }
        }
    }

    void disconnect(HttpSession session, String owner) {
        if (session == null) return;
        Connection connection;
        synchronized (WebUtils.getSessionMutex(session)) {
            var attempt = (Attempt) session.getAttribute(ATTEMPT);
            if (attempt != null && attempt.owner().equals(owner)) session.removeAttribute(ATTEMPT);
            connection = (Connection) session.getAttribute(CONNECTION);
            if (connection == null || !connection.owner().equals(owner)) return;
            session.removeAttribute(CONNECTION);
        }
        revoke(connection);
    }

    private void revoke(Connection connection) {
        var form = new LinkedMultiValueMap<String, String>();
        form.add("token", connection.refreshToken());
        form.add("token_type_hint", "refresh_token");
        form.add("client_id", connection.clientId());
        for (int attempt = 0; attempt < 2; attempt++) {
            try {
                var metadata = rest.get().uri(ISSUER + "/.well-known/openid-configuration")
                        .retrieve().body(JsonNode.class);
                if (metadata == null || !ISSUER.equals(metadata.path("issuer").asText())) break;
                var endpoint = URI.create(metadata.path("revocation_endpoint").asText());
                if (!"https".equals(endpoint.getScheme()) || !"auth.openai.com".equals(endpoint.getRawAuthority())
                        || endpoint.getRawFragment() != null) break;
                var response = rest.post().uri(endpoint).contentType(MediaType.APPLICATION_FORM_URLENCODED)
                        .body(form).retrieve().toBodilessEntity();
                if (response.getStatusCode().value() == 200) return;
                break;
            } catch (HttpClientErrorException | IllegalArgumentException invalid) {
                break;
            } catch (RestClientException unavailable) {
                if (attempt > 0) break;
                try {
                    Thread.sleep(250);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    break;
                }
            }
        }
        throw failure(HttpStatus.BAD_GATEWAY, "agent.error.revocation");
    }

    private Connection exchange(Attempt attempt, String code, String clientId) {
        var form = new LinkedMultiValueMap<String, String>();
        form.add("grant_type", "authorization_code");
        form.add("client_id", clientId);
        form.add("code", code);
        form.add("code_verifier", attempt.verifier());
        form.add("redirect_uri", REDIRECT_URI);
        form.add("resource", RESOURCE);

        JsonNode response;
        Jwt jwt;
        try {
            response = rest.post().uri(ISSUER + "/api/accounts/oauth/token")
                    .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                    .body(form).retrieve().body(JsonNode.class);
            if (response == null || response.path("id_token").asText().isBlank()) {
                throw failure(HttpStatus.BAD_GATEWAY, "agent.error.exchange");
            }
            jwt = decoder.decode(response.path("id_token").asText());
        } catch (RestClientException | JwtException e) {
            throw failure(HttpStatus.BAD_GATEWAY, "agent.error.exchange");
        }
        var now = Instant.now();
        if (jwt.getAudience() == null || !jwt.getAudience().contains(clientId)
                || !attempt.nonce().equals(jwt.getClaimAsString("nonce"))
                || jwt.getSubject() == null || jwt.getSubject().isBlank()
                || jwt.getExpiresAt() == null || !jwt.getExpiresAt().isAfter(now)) {
            throw failure(HttpStatus.BAD_GATEWAY, "agent.error.exchange");
        }
        return tokens(response, attempt.owner(), clientId, jwt.getClaimAsString("email"), now, false);
    }

    /** Serialize token rotation for the current browser session. */
    String accessToken(HttpSession session, String owner, String rejectedToken) {
        synchronized (WebUtils.getSessionMutex(session)) {
            var current = (Connection) session.getAttribute(CONNECTION);
            if (current == null || !current.owner().equals(owner)) {
                throw failure(HttpStatus.CONFLICT, "agent.error.reconnect");
            }
            boolean active = current.expiresAt().isAfter(Instant.now().plusSeconds(30));
            if (active && !current.accessToken().equals(rejectedToken)) {
                return current.accessToken();
            }
            var form = new LinkedMultiValueMap<String, String>();
            form.add("grant_type", "refresh_token");
            form.add("client_id", current.clientId());
            form.add("refresh_token", current.refreshToken());
            form.add("resource", RESOURCE);
            try {
                var response = rest.post().uri(ISSUER + "/api/accounts/oauth/token")
                        .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                        .body(form).retrieve().body(JsonNode.class);
                var renewed = tokens(response, owner, current.clientId(), current.email(), Instant.now(), true);
                session.setAttribute(CONNECTION, renewed);
                return renewed.accessToken();
            } catch (HttpClientErrorException.BadRequest | HttpClientErrorException.Unauthorized expired) {
                session.removeAttribute(CONNECTION);
                throw failure(HttpStatus.CONFLICT, "agent.error.reconnect");
            } catch (RestClientException unavailable) {
                throw failure(HttpStatus.BAD_GATEWAY, "agent.error.reply");
            }
        }
    }

    void forgetRejectedToken(HttpSession session, String owner, String token) {
        synchronized (WebUtils.getSessionMutex(session)) {
            var current = (Connection) session.getAttribute(CONNECTION);
            if (current != null && current.owner().equals(owner) && current.accessToken().equals(token)) {
                session.removeAttribute(CONNECTION);
            }
        }
    }

    private static Connection tokens(JsonNode response, String owner, String clientId, String email, Instant now, boolean refreshing) {
        if (response == null) {
            throw failure(HttpStatus.BAD_GATEWAY, "agent.error.exchange");
        }
        if ((!refreshing || response.hasNonNull("scope"))
                && !java.util.Arrays.asList(response.path("scope").asText().split("\\s+")).contains(PLAN_SCOPE)) {
            throw failure(HttpStatus.BAD_REQUEST, "agent.error.permission");
        }
        String token = response.path("access_token").asText();
        String refresh = response.path("refresh_token").asText();
        long expiresIn = response.path("expires_in").asLong();
        if (!"bearer".equalsIgnoreCase(response.path("token_type").asText())
                || token.isBlank() || refresh.isBlank() || expiresIn <= 0 || expiresIn > Integer.MAX_VALUE) {
            throw failure(HttpStatus.BAD_GATEWAY, "agent.error.exchange");
        }
        return new Connection(owner, clientId, email, token, refresh, now.plusSeconds(expiresIn));
    }

    private static org.springframework.util.MultiValueMap<String, String> parseCallback(String value) {
        if (value == null || value.length() > 8192) {
            throw failure(HttpStatus.BAD_REQUEST, "agent.error.url");
        }
        String url = value.strip();
        if (url.startsWith("127.0.0.1:")) {
            url = "http://" + url;
        }
        // Match the exact loopback origin, port and path for this client. Never fetch the pasted URL.
        if (!url.startsWith(REDIRECT_URI + "?")) {
            throw failure(HttpStatus.BAD_REQUEST, "agent.error.url");
        }
        try {
            URI uri = URI.create(url);
            if (uri.getRawFragment() == null) {
                var query = new LinkedMultiValueMap<String, String>();
                for (String pair : uri.getRawQuery().split("&")) {
                    int split = pair.indexOf('=');
                    if (split < 0) continue;
                    String key = java.net.URLDecoder.decode(pair.substring(0, split), StandardCharsets.UTF_8);
                    String item = java.net.URLDecoder.decode(pair.substring(split + 1), StandardCharsets.UTF_8);
                    if (query.containsKey(key)) {
                        throw failure(HttpStatus.BAD_REQUEST, "agent.error.url");
                    }
                    query.add(key, item);
                }
                return query;
            }
        } catch (IllegalArgumentException e) {
            throw failure(HttpStatus.BAD_REQUEST, "agent.error.url");
        }
        throw failure(HttpStatus.BAD_REQUEST, "agent.error.url");
    }

    private static String random() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return BASE64.encodeToString(bytes);
    }

    private static String challenge(String verifier) {
        try {
            return BASE64.encodeToString(MessageDigest.getInstance("SHA-256")
                    .digest(verifier.getBytes(StandardCharsets.US_ASCII)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private record Attempt(String owner, String state, String nonce, String verifier, Instant expiresAt,
                           boolean exchanging) implements Serializable {}
    private record Connection(String owner, String clientId, String email, String accessToken,
                              String refreshToken, Instant expiresAt) implements Serializable {}
}
