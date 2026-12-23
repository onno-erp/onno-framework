package su.onno.service;

import su.onno.error.OnnoException;

/**
 * A request the generic query/command services refused: unknown entity or record, a caller without
 * access, malformed input, a conflicting state. The services are transport-neutral — REST, MCP, CSV
 * import and application code all call them — so they report the refusal as a {@link Status} rather
 * than an HTTP response. It is an {@link OnnoException}: the shared problem+json boundary answers it
 * with the matching HTTP status; other callers read {@link #status()} or {@link #kind()} and
 * {@link #getMessage()} directly.
 */
public class ServiceException extends OnnoException {

    /** Why the request was refused. Each kind carries the HTTP status the web layer answers with. */
    public enum Status {
        BAD_REQUEST(400, Kind.INVALID_REQUEST, "invalid_request"),
        UNAUTHORIZED(401, Kind.UNAUTHENTICATED, "unauthenticated"),
        FORBIDDEN(403, Kind.ACCESS_DENIED, "access_denied"),
        NOT_FOUND(404, Kind.NOT_FOUND, "not_found"),
        CONFLICT(409, Kind.CONFLICT, "conflict"),
        PAYLOAD_TOO_LARGE(413, Kind.TOO_LARGE, "payload_too_large"),
        UNPROCESSABLE_ENTITY(422, Kind.REJECTED, "operation_rejected"),
        INTERNAL_SERVER_ERROR(500, Kind.INTERNAL, "internal_error");

        private final int code;
        private final Kind kind;
        private final String errorCode;

        Status(int code, Kind kind, String errorCode) {
            this.code = code;
            this.kind = kind;
            this.errorCode = errorCode;
        }

        /** The HTTP status code for this refusal. */
        public int code() {
            return code;
        }

        /** The transport-independent category of this refusal. */
        public Kind kind() {
            return kind;
        }
    }

    private final Status status;

    public ServiceException(Status status) {
        this(status, null, null);
    }

    public ServiceException(Status status, String message) {
        this(status, message, null);
    }

    public ServiceException(Status status, String message, Throwable cause) {
        super(status.kind, status.errorCode, message, cause);
        this.status = status;
    }

    /** Why the request was refused. */
    public Status status() {
        return status;
    }

    /** The refusal's message, or {@code null} when it has none (the status alone explains it). */
    public String getReason() {
        return getMessage();
    }
}
