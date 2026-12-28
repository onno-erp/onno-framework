package su.onno.error;

/** An infrastructure or configuration failure; its message is not public. */
public class FrameworkException extends OnnoException {
    public FrameworkException(String message) {
        super(Kind.INTERNAL, "internal_error", message);
    }

    public FrameworkException(String message, Throwable cause) {
        super(Kind.INTERNAL, "internal_error", message, cause);
    }
}
