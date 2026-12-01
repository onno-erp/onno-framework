package su.onno.error;

/** Base for transport-independent framework failures. Only expected failures have public messages. */
public class OnnoException extends RuntimeException {
    /** Business failure categories; HTTP adapters own their status mapping. */
    public enum Kind { INVALID_REQUEST, NOT_FOUND, ACCESS_DENIED, UNAUTHENTICATED, CONFLICT,
        REJECTED, UNSUPPORTED, INTERNAL }

    private final Kind kind;
    private final String code;

    public OnnoException(Kind kind, String code, String message) {
        this(kind, code, message, null);
    }

    public OnnoException(Kind kind, String code, String message, Throwable cause) {
        super(message, cause);
        this.kind = java.util.Objects.requireNonNull(kind);
        this.code = java.util.Objects.requireNonNull(code);
    }

    public Kind kind() { return kind; }
    public String code() { return code; }
}
