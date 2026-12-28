package su.onno.error;

/** Requested business object does not exist. */
public class NotFoundException extends OnnoException {
    public NotFoundException(String message) {
        super(Kind.NOT_FOUND, "not_found", message);
    }

    public NotFoundException(String message, Throwable cause) {
        super(Kind.NOT_FOUND, "not_found", message, cause);
    }
}
