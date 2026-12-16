package su.onno.error;

import java.util.Objects;

/**
 * Base for transport-independent framework failures. Service and SPI code throws a subclass, never
 * an HTTP type; an adapter (the problem+json boundary of {@code onno-error-starter}, MCP, CSV
 * import) turns {@link #kind()} into its own status. Only expected failures have public messages:
 * the message of an {@link Kind#INTERNAL} failure is logged, never sent to a client.
 */
public class OnnoException extends RuntimeException {

    /** Business failure categories; HTTP adapters own their status mapping. */
    public enum Kind {
        /** Malformed or invalid input (HTTP 400). */
        INVALID_REQUEST,
        /** No such business object (404). */
        NOT_FOUND,
        /** The caller may not do this (403). */
        ACCESS_DENIED,
        /** An authenticated identity is required (401). */
        UNAUTHENTICATED,
        /** Conflicts with current business state (409). */
        CONFLICT,
        /** The request is too large to accept (413). */
        TOO_LARGE,
        /** Understood, but the operation does not apply; the message tells the user why (422). */
        REJECTED,
        /** The configured provider does not implement this capability (501). */
        UNSUPPORTED,
        /** An infrastructure or programming failure; its message is not public (500). */
        INTERNAL
    }

    private final Kind kind;
    private final String code;

    public OnnoException(Kind kind, String code, String message) {
        this(kind, code, message, null);
    }

    public OnnoException(Kind kind, String code, String message, Throwable cause) {
        super(message, cause);
        this.kind = Objects.requireNonNull(kind);
        this.code = Objects.requireNonNull(code);
    }

    /** The failure category. */
    public Kind kind() {
        return kind;
    }

    /** A stable machine-readable identifier, such as {@code not_found}; clients match this, not the message. */
    public String code() {
        return code;
    }
}
