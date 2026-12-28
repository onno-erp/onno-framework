package su.onno.error;

/** The requested operation is not applicable. */
public class OperationRejectedException extends OnnoException {
    public OperationRejectedException(String message) {
        super(Kind.REJECTED, "operation_rejected", message);
    }

    public OperationRejectedException(String message, Throwable cause) {
        super(Kind.REJECTED, "operation_rejected", message, cause);
    }
}
