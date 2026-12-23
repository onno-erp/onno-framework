package su.onno.repository;

import su.onno.error.ConflictException;

public class OptimisticLockException extends ConflictException {

    public OptimisticLockException(String message) {
        super(message);
    }
    public OptimisticLockException(String message, Throwable cause) { super(message, cause); }

    @Override public String code() { return "optimistic_lock"; }
}
