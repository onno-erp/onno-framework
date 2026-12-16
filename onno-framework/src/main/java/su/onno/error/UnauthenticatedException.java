package su.onno.error;

/** An authenticated identity is required. */
public class UnauthenticatedException extends OnnoException {
    public UnauthenticatedException(String message) {
        super(Kind.UNAUTHENTICATED, "unauthenticated", message);
    }

    public UnauthenticatedException(String message, Throwable cause) {
        super(Kind.UNAUTHENTICATED, "unauthenticated", message, cause);
    }
}
