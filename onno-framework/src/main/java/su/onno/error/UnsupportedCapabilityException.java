package su.onno.error;

/** The configured provider does not implement this capability. */
public class UnsupportedCapabilityException extends OnnoException {
    public UnsupportedCapabilityException(String message) {
        super(Kind.UNSUPPORTED, "unsupported_capability", message);
    }

    public UnsupportedCapabilityException(String message, Throwable cause) {
        super(Kind.UNSUPPORTED, "unsupported_capability", message, cause);
    }
}
