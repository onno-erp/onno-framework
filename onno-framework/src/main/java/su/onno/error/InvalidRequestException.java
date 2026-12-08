package su.onno.error;

/** The request contains an invalid business value. */
public class InvalidRequestException extends OnnoException {
    public InvalidRequestException(String message) {
        super(Kind.INVALID_REQUEST, "invalid_request", message);
    }

    public InvalidRequestException(String message, Throwable cause) {
        super(Kind.INVALID_REQUEST, "invalid_request", message, cause);
    }
}
