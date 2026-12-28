package su.onno.spring;

import su.onno.posting.PostingTransactions;

import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Spring transactions, which the repositories use and the framework's {@code Jdbi} bean joins. An
 * ambient transaction is refused: its isolation is already chosen, and {@code afterPost} and events
 * would run before it commits.
 */
public final class SpringPostingTransactions implements PostingTransactions {

    private final TransactionTemplate standard;
    private final TransactionTemplate serializable;

    public SpringPostingTransactions(PlatformTransactionManager manager) {
        standard = template(manager, TransactionDefinition.ISOLATION_DEFAULT);
        serializable = template(manager, TransactionDefinition.ISOLATION_SERIALIZABLE);
    }

    private static TransactionTemplate template(PlatformTransactionManager manager, int isolation) {
        TransactionTemplate template = new TransactionTemplate(manager);
        template.setIsolationLevel(isolation);
        return template;
    }

    @Override
    public void run(boolean needsSerializable, Runnable work) {
        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException(
                    "A document cannot be saved and reposted inside another transaction; call it without one");
        }
        (needsSerializable ? serializable : standard).executeWithoutResult(status -> work.run());
    }
}
