package su.onno.spring;

import su.onno.posting.PostingTransactions;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Spring transactions, which the repositories use and the framework's {@code Jdbi} bean joins. An
 * ambient transaction is refused: its isolation is already chosen, and {@code afterPost} and events
 * would run before it commits.
 */
public final class SpringPostingTransactions implements PostingTransactions {

    private static final Logger log = LoggerFactory.getLogger(SpringPostingTransactions.class);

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
        boolean[] committed = {false};
        try {
            (needsSerializable ? serializable : standard).executeWithoutResult(status -> {
                TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                    @Override
                    public void afterCompletion(int completion) {
                        committed[0] = completion == STATUS_COMMITTED;
                    }
                });
                work.run();
            });
        } catch (RuntimeException | Error e) {
            if (!committed[0]) throw e;
            // A listener of the save failed after the commit; the document and its movements are stored.
            log.error("A callback failed after a document was saved and reposted", e);
        }
    }
}
