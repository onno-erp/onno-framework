package su.onno.auth.users;

import su.onno.error.OnnoException;

/** A {@link UserAccounts} command was refused. The message is safe to show an administrator. */
public class UserAccountException extends OnnoException {

    /** Why the command was refused. */
    public enum Reason {
        /** No such account. */
        NOT_FOUND,
        /** The request itself is malformed (bad username, bad role, wrong current password). */
        INVALID,
        /** The request conflicts with existing state (duplicate username, last administrator). */
        CONFLICT
    }

    private final Reason reason;

    public UserAccountException(Reason reason, String message) {
        super(switch (reason) {
            case NOT_FOUND -> Kind.NOT_FOUND;
            case INVALID -> Kind.INVALID_REQUEST;
            case CONFLICT -> Kind.CONFLICT;
        }, reason.name().toLowerCase(java.util.Locale.ROOT), message);
        this.reason = reason;
    }

    public Reason reason() {
        return reason;
    }
}
