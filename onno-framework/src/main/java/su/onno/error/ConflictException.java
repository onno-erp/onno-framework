package su.onno.error;

/** The operation conflicts with current business state. */
public class ConflictException extends OnnoException {
    public ConflictException(String message) {
        super(Kind.CONFLICT, "conflict", message);
    }

    public ConflictException(String message, Throwable cause) {
        super(Kind.CONFLICT, "conflict", message, cause);
    }
}
