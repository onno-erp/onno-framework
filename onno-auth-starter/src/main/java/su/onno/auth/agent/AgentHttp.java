package su.onno.auth.agent;

import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import su.onno.error.UnauthenticatedException;
import su.onno.error.http.OnnoProblems;

import java.security.Principal;

final class AgentHttp {
    private AgentHttp() {}

    static String owner(Principal principal) {
        if (principal == null) throw new UnauthenticatedException("Sign in to use the chat");
        return principal.getName();
    }

    static <T> ResponseEntity<T> noStore(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }

    static Failure failure(HttpStatus status, String code) {
        return new Failure(status, code);
    }

    /** The message key for the user; an unexpected failure says no more than that it happened. */
    static String code(RuntimeException e) {
        return e instanceof Failure failure ? failure.code() : "agent.error.generic";
    }

    /**
     * An expected failure, answered as problem+json. Its {@code code} is also the key of the
     * message the UI shows; there is no {@code detail}, so other clients get the status title.
     */
    static final class Failure extends RuntimeException {
        private final HttpStatus status;
        private final String code;

        private Failure(HttpStatus status, String code) {
            super(code, null, false, false);
            this.status = status;
            this.code = code;
        }

        String code() { return code; }

        ResponseEntity<ProblemDetail> response() {
            return ResponseEntity.status(status).cacheControl(CacheControl.noStore())
                    .body(OnnoProblems.create(status, code, null));
        }
    }
}
