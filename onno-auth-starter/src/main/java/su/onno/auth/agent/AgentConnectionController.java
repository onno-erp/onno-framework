package su.onno.auth.agent;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.util.WebUtils;

import java.io.Serializable;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.Principal;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Base64;
import java.util.Map;

/**
 * Connects the signed-in Onno user to the agent's provider for this browser session. The
 * credentials live only in the session and never reach the browser.
 */
@RestController
@RequestMapping("/api/agent/connection")
final class AgentConnectionController {

    private static final String ATTEMPT = AgentConnectionController.class.getName() + ".attempt";
    private static final String CONNECTION = AgentConnectionController.class.getName() + ".connection";
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final Base64.Encoder BASE64 = Base64.getUrlEncoder().withoutPadding();

    private final AgentProvider provider;

    AgentConnectionController(AgentProvider provider) {
        this.provider = provider;
    }

    @GetMapping
    ResponseEntity<Status> status(HttpServletRequest request, Principal principal) {
        String owner = owner(principal);
        HttpSession session = request.getSession(false);
        var connection = session == null ? null : (Connection) session.getAttribute(CONNECTION);
        boolean connected = connection != null && connection.owner().equals(owner);
        return noStore(status(connected, connected ? connection.credentials().email() : null));
    }

    @PostMapping("/attempt")
    ResponseEntity<Start> start(Principal principal, HttpServletRequest request) {
        String owner = owner(principal);
        HttpSession session = request.getSession();
        var attempt = new Attempt(owner, random(), random(), random(), Instant.now().plusSeconds(300), false);
        synchronized (WebUtils.getSessionMutex(session)) {
            session.setAttribute(ATTEMPT, attempt);
        }
        return noStore(new Start(provider.authorizeUrl(attempt.state(), attempt.nonce(), challenge(attempt.verifier()))));
    }

    @PostMapping("/callback")
    ResponseEntity<Status> finish(Principal principal, HttpServletRequest request, @RequestBody Callback input) {
        String owner = owner(principal);
        HttpSession session = request.getSession(false);
        var callback = parseCallback(input.url());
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
            claimed = new Attempt(owner, pending.state(), pending.nonce(), pending.verifier(), pending.expiresAt(), true);
            session.setAttribute(ATTEMPT, claimed);
        }

        try {
            var connection = new Connection(owner, provider.connect(callback, claimed.nonce(), claimed.verifier()));
            synchronized (WebUtils.getSessionMutex(session)) {
                if (!claimed.equals(session.getAttribute(ATTEMPT))) {
                    throw failure(HttpStatus.CONFLICT, "agent.error.attempt");
                }
                session.setAttribute(CONNECTION, connection);
            }
            return noStore(status(true, connection.credentials().email()));
        } finally {
            synchronized (WebUtils.getSessionMutex(session)) {
                if (claimed.equals(session.getAttribute(ATTEMPT))) {
                    session.removeAttribute(ATTEMPT);
                }
            }
        }
    }

    @DeleteMapping
    ResponseEntity<Void> disconnect(HttpServletRequest request, Principal principal) {
        owner(principal);
        HttpSession session = request.getSession(false);
        if (session != null) {
            synchronized (WebUtils.getSessionMutex(session)) {
                session.removeAttribute(ATTEMPT);
                session.removeAttribute(CONNECTION);
            }
        }
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @ExceptionHandler(AgentFailure.class)
    ResponseEntity<Map<String, String>> reportFailure(AgentFailure failure) {
        return report(failure);
    }

    static ResponseEntity<Map<String, String>> report(AgentFailure failure) {
        return ResponseEntity.status(failure.status).cacheControl(CacheControl.noStore())
                .body(Map.of("message", failure.messageKey));
    }

    /** Serialize token rotation for the current browser session. */
    String accessToken(HttpSession session, String owner, String rejectedToken) {
        synchronized (WebUtils.getSessionMutex(session)) {
            var current = (Connection) session.getAttribute(CONNECTION);
            if (current == null || !current.owner().equals(owner)) {
                throw failure(HttpStatus.CONFLICT, "agent.error.reconnect");
            }
            var credentials = current.credentials();
            boolean active = credentials.expiresAt().isAfter(Instant.now().plusSeconds(30));
            if (active && !credentials.accessToken().equals(rejectedToken)) {
                return credentials.accessToken();
            }
            try {
                var renewed = new Connection(owner, provider.refresh(credentials));
                session.setAttribute(CONNECTION, renewed);
                return renewed.credentials().accessToken();
            } catch (AgentProvider.Expired expired) {
                session.removeAttribute(CONNECTION);
                throw failure(HttpStatus.CONFLICT, "agent.error.reconnect");
            }
        }
    }

    void forgetRejectedToken(HttpSession session, String owner, String token) {
        synchronized (WebUtils.getSessionMutex(session)) {
            var current = (Connection) session.getAttribute(CONNECTION);
            if (current != null && current.owner().equals(owner) && current.credentials().accessToken().equals(token)) {
                session.removeAttribute(CONNECTION);
            }
        }
    }

    private Status status(boolean connected, String email) {
        return new Status(connected, email, provider.name(), provider.redirectUri());
    }

    private MultiValueMap<String, String> parseCallback(String value) {
        if (value == null || value.length() > 8192) {
            throw failure(HttpStatus.BAD_REQUEST, "agent.error.url");
        }
        String redirect = provider.redirectUri();
        String url = value.strip();
        // Browsers hide the scheme of a loopback address in the location bar; accept it without.
        int scheme = redirect.indexOf("://");
        if (scheme > 0 && url.startsWith(redirect.substring(scheme + 3))) {
            url = redirect.substring(0, scheme + 3) + url;
        }
        // Match the exact origin, port and path for this provider. Never fetch the pasted URL.
        if (!url.startsWith(redirect + "?")) {
            throw failure(HttpStatus.BAD_REQUEST, "agent.error.url");
        }
        try {
            URI uri = URI.create(url);
            if (uri.getRawFragment() == null) {
                var query = new LinkedMultiValueMap<String, String>();
                for (String pair : uri.getRawQuery().split("&")) {
                    int split = pair.indexOf('=');
                    if (split < 0) continue;
                    String key = URLDecoder.decode(pair.substring(0, split), StandardCharsets.UTF_8);
                    String item = URLDecoder.decode(pair.substring(split + 1), StandardCharsets.UTF_8);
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

    static String owner(Principal principal) {
        if (principal == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        return principal.getName();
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

    static <T> ResponseEntity<T> noStore(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }

    static AgentFailure failure(HttpStatus status, String messageKey) {
        return new AgentFailure(status, messageKey);
    }

    private record Attempt(String owner, String state, String nonce, String verifier, Instant expiresAt,
                           boolean exchanging) implements Serializable {}
    private record Connection(String owner, AgentProvider.Credentials credentials) implements Serializable {}
    record Callback(String url) {}
    record Start(String authorizeUrl) {}
    /** {@code redirectUri} is the start of the address the user pastes back after signing in. */
    record Status(boolean connected, String email, String provider, String redirectUri) {}
}
