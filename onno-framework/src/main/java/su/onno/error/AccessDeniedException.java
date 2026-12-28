package su.onno.error;

/** The caller cannot perform this operation. */
public class AccessDeniedException extends OnnoException {
    public AccessDeniedException(String message) {
        super(Kind.ACCESS_DENIED, "access_denied", message);
    }

    public AccessDeniedException(String message, Throwable cause) {
        super(Kind.ACCESS_DENIED, "access_denied", message, cause);
    }
}
