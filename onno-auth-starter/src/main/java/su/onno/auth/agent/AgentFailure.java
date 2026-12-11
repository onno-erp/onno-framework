package su.onno.auth.agent;

import org.springframework.http.HttpStatus;

/** A failure reported to the UI as an HTTP status and a message key it translates. */
final class AgentFailure extends RuntimeException {
    final HttpStatus status;
    final String messageKey;

    AgentFailure(HttpStatus status, String messageKey) {
        super(messageKey, null, false, false);
        this.status = status;
        this.messageKey = messageKey;
    }
}
