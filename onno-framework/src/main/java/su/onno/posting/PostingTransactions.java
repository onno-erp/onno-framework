package su.onno.posting;

/**
 * Transactions that document saves and the {@link PostingEngine} take part in together: inside
 * {@link #run} both the application's repositories and the engine's {@code Jdbi} use its connection.
 * The Spring starter provides one over the application's transaction manager.
 */
@FunctionalInterface
public interface PostingTransactions {

    /**
     * Runs {@code work} in a new transaction, committing when it returns and rolling back when it
     * throws. Must refuse to join a transaction the caller already opened. Returns normally once the
     * transaction has committed, also when something that ran after the commit failed: an exception
     * tells the engine that nothing was stored.
     *
     * @param serializable whether the transaction needs SERIALIZABLE isolation, else the default one
     */
    void run(boolean serializable, Runnable work);
}
