package su.onno.auth.aiagent;

import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.server.ResponseStatusException;

import java.security.Principal;
import java.util.Map;

final class AiAgentHttp {
    private AiAgentHttp() {}

    static String owner(Principal principal) {
        if (principal == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        return principal.getName();
    }

    static <T> ResponseEntity<T> noStore(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }

    static Failure failure(HttpStatus status, String messageKey) {
        return new Failure(status, messageKey);
    }

    static final class Failure extends RuntimeException {
        private final HttpStatus status;
        private final String messageKey;

        private Failure(HttpStatus status, String messageKey) {
            this.status = status;
            this.messageKey = messageKey;
        }

        ResponseEntity<Map<String, String>> response() {
            return ResponseEntity.status(status).cacheControl(CacheControl.noStore())
                    .body(Map.of("message", messageKey));
        }
    }
}
