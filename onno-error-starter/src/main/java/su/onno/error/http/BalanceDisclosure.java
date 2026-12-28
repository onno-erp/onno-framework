package su.onno.error.http;

import java.security.Principal;

import org.springframework.lang.Nullable;
import su.onno.error.InsufficientBalanceException;

/**
 * Whether the caller of the current request may see the register data of an
 * {@link InsufficientBalanceException}: the balance key ({@code dimensions}) and the
 * {@code shortfall}, from which the register's balance follows.
 *
 * <p>Posting a document needs no read right on the registers it moves, so the problem carries the
 * register's name, the resource and the message for everyone, and this data only for a caller this
 * bean admits. Without a bean nobody is admitted; {@code onno-web-starter} contributes one that
 * admits a caller who may read the whole register.</p>
 */
@FunctionalInterface
public interface BalanceDisclosure {

    /** Admits nobody: the default when no bean is declared. */
    BalanceDisclosure NONE = (failure, caller) -> false;

    /**
     * @param failure the refused posting's balance failure
     * @param caller  the request's principal, {@code null} for an anonymous request
     */
    boolean disclose(InsufficientBalanceException failure, @Nullable Principal caller);
}
