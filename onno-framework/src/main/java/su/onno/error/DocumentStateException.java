package su.onno.error;

/** A posting/deletion command cannot run in the document's current state. */
public class DocumentStateException extends ConflictException {
    public DocumentStateException(String message) { super(message); }
    @Override public String code() { return "document_state"; }
}
