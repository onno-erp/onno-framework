package su.onno.posting;

import su.onno.error.DocumentStateException;
import su.onno.error.FrameworkException;
import su.onno.events.EntityChangedEvent;
import su.onno.lifecycle.AfterPostHandler;
import su.onno.lifecycle.BeforePostHandler;
import su.onno.lifecycle.BeforeUnpostHandler;
import su.onno.lifecycle.Postable;
import su.onno.annotations.DomainEvent;
import su.onno.annotations.EventTiming;
import su.onno.metadata.AccumulationRegisterDescriptor;
import su.onno.metadata.AttributeDescriptor;
import su.onno.metadata.DocumentDescriptor;
import su.onno.metadata.MetadataRegistry;
import su.onno.messaging.OutboxWriter;
import su.onno.model.AccumulationRecord;
import su.onno.model.DocumentObject;
import su.onno.model.PostingOrder;
import su.onno.performance.OnnoPerformance;
import su.onno.period.PeriodCloseService;
import su.onno.period.PeriodOperation;
import su.onno.repository.OptimisticLockException;
import su.onno.repository.RegisterRepositoryImpl;
import su.onno.rules.BusinessRuleValidator;
import su.onno.types.Ref;
import su.onno.types.PolyRef;

import org.jdbi.v3.core.Handle;
import org.jdbi.v3.core.Jdbi;
import org.jdbi.v3.core.transaction.TransactionIsolationLevel;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.lang.reflect.Field;
import java.sql.SQLException;
import java.time.LocalDateTime;
import java.util.List;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.concurrent.locks.LockSupport;
import java.util.stream.Stream;

/**
 * Posts documents: runs their {@link Postable} logic, writes the resulting register movements and
 * totals, enforces non-negative balances, then flips {@code _posted}.
 * Posting, re-posting, preview and chronological restoration do not call
 * {@code BeforeWriteHandler.beforeWrite()} or save document attributes or tabular-section rows.
 * Save derived document fields through the ordinary write pipeline before posting; keep
 * movement calculations in local variables (or non-persisted helper fields) inside
 * {@code handlePosting()} rather than mutating persistent document fields, as posting hooks may
 * be replayed and the same instance flows to {@code AfterPostHandler}/{@code DocumentPostedEvent}.
 *
 * <h2>Concurrency</h2>
 * An operation changes every register total it touches in one pass, ordered by totals table and
 * dimension values, so documents listing the same products in different orders wait for each other
 * instead of deadlocking. What the database still aborts (SQLSTATE 40P01 and 40001) is repeated
 * from the start a bounded number of times, see {@link PostingRetryPolicy}. Repeated and replayed:
 * {@code handlePosting()}, on the document as {@code beforePost()} left it, and everything written
 * in the transaction, including outbox and history rows, which roll back with the failed attempt.
 * Run once: the document's own {@code beforePost()}/{@code beforeUnpost()} and business rules before
 * the first attempt, and {@code afterPost()} and application events after the commit.
 *
 * <h2>Transaction boundary — important</h2>
 * Posting runs inside its <em>own</em> JDBI transaction ({@link Jdbi#useTransaction}) on a connection
 * obtained directly from the {@code DataSource}. It is <strong>not</strong> enlisted in any ambient
 * Spring {@code @Transactional} that the caller may have opened. Three consequences follow:
 * <ul>
 *   <li>Do <strong>not</strong> wrap "save the document, then post it" in a single
 *       {@code @Transactional} method. The {@code save()} row is not yet committed, so JDBI — on a
 *       separate connection — cannot see it, the {@code UPDATE ... SET _posted = TRUE} matches zero
 *       rows, and you silently get register movements with {@code _posted} still {@code false}.
 *       Save (and let it commit) first, then call {@link PostingService}/{@code post(...)}.</li>
 *   <li>Post and repost require the stored version to be the one the instance carries, and throw
 *       {@link OptimisticLockException} when another save committed after it was loaded: the movements
 *       must match the stored document. Load the document again and retry.</li>
 *   <li>Posting is atomic in itself (movements, totals, balance checks and the {@code _posted} flag
 *       all commit or roll back together), but it is a distinct transaction from the document write.</li>
 * </ul>
 */
public class PostingEngine {

    private enum PostingMutation {
        POST,
        REPOST,
        UNPOST
    }

    /** Rolls a plain unpost or repost back so that it runs again as a chronological restoration. */
    private static final class ChronologicalMovementsFound extends RuntimeException {
        private final transient Set<Class<?>> registers;

        private ChronologicalMovementsFound(Set<Class<?>> registers) {
            super(null, null, false, false);
            this.registers = registers;
        }
    }

    private static final Logger log = LoggerFactory.getLogger(PostingEngine.class);

    /** Keeps {@code IN} lists far below the protocol's 65,535 parameters. */
    private static final int DOCUMENTS_PER_STATEMENT = 1000;

    private final Jdbi jdbi;
    private final MetadataRegistry registry;
    private final Map<Class<?>, RegisterRepositoryImpl<?>> repositoryMap;
    private final BusinessRuleValidator businessRuleValidator = new BusinessRuleValidator();
    private final OutboxWriter outboxWriter;
    private final PostEventPublisher eventPublisher;
    private final PostedDocumentLoader documentLoader;
    private PostingTransactions transactions;
    private PostingRetryPolicy retryPolicy = PostingRetryPolicy.ofAttempts(PostingRetryPolicy.DEFAULT_MAX_ATTEMPTS);
    private PeriodCloseService periodClose;
    private su.onno.history.RecordHistory history = su.onno.history.RecordHistory.disabled();

    public PostingEngine(Jdbi jdbi, MetadataRegistry registry,
                         Map<Class<?>, RegisterRepositoryImpl<?>> repositoryMap) {
        this(jdbi, registry, repositoryMap, null);
    }

    public PostingEngine(Jdbi jdbi, MetadataRegistry registry,
                         Map<Class<?>, RegisterRepositoryImpl<?>> repositoryMap,
                         OutboxWriter outboxWriter) {
        this(jdbi, registry, repositoryMap, outboxWriter, null);
    }

    public PostingEngine(Jdbi jdbi, MetadataRegistry registry,
                         Map<Class<?>, RegisterRepositoryImpl<?>> repositoryMap,
                         OutboxWriter outboxWriter,
                         PostEventPublisher eventPublisher) {
        this(jdbi, registry, repositoryMap, outboxWriter, eventPublisher, null);
    }

    public PostingEngine(Jdbi jdbi, MetadataRegistry registry,
                         Map<Class<?>, RegisterRepositoryImpl<?>> repositoryMap,
                         OutboxWriter outboxWriter,
                         PostEventPublisher eventPublisher,
                         PostedDocumentLoader documentLoader) {
        this.jdbi = jdbi;
        this.registry = registry;
        this.repositoryMap = repositoryMap;
        this.outboxWriter = outboxWriter;
        this.eventPublisher = eventPublisher;
        this.documentLoader = documentLoader;
    }

    /**
     * Enables period-close enforcement: post, repost, unpost and every document a chronological
     * restoration would repost are rejected inside a closed period.
     */
    public void setPeriodCloseService(PeriodCloseService periodClose) {
        this.periodClose = periodClose;
    }

    /** Enables {@link #repost(DocumentObject, Runnable)}, which saves the document as well. */
    public void setTransactions(PostingTransactions transactions) {
        this.transactions = transactions;
    }

    /** How deadlocks and serialization failures are repeated; {@link PostingRetryPolicy} has the default. */
    public void setRetryPolicy(PostingRetryPolicy retryPolicy) {
        this.retryPolicy = retryPolicy;
    }

    /**
     * The change-history recorder: documents with {@code @Document(history = true)} get a
     * {@code POSTED}/{@code UNPOSTED} entry written inside the posting transaction, so the entry and
     * the {@code _posted} flip commit or roll back together.
     */
    public void setHistory(su.onno.history.RecordHistory history) {
        this.history = history == null ? su.onno.history.RecordHistory.disabled() : history;
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    public void post(DocumentObject document) {
        try {
            OnnoPerformance.record("onno.document.post", 1, () -> doPost(document));
            log.debug("Posted {} {}", document.getClass().getSimpleName(), document.getId());
        } catch (RuntimeException e) {
            log.warn("Posting failed for {} {}: {}",
                    document.getClass().getSimpleName(), document.getId(), e.getMessage());
            throw e;
        }
    }

    /**
     * Replaces the active movements of an already-posted document and writes the
     * freshly calculated movements in one database transaction.
     */
    public void repost(DocumentObject document) {
        try {
            OnnoPerformance.record("onno.document.repost", 1, () -> doRepost(document));
            log.debug("Re-posted {} {}", document.getClass().getSimpleName(), document.getId());
        } catch (RuntimeException e) {
            log.warn("Re-posting failed for {} {}: {}",
                    document.getClass().getSimpleName(), document.getId(), e.getMessage());
            throw e;
        }
    }

    /**
     * Saves changed content of a posted document and replaces its movements, both or neither, in one
     * transaction: when the new content cannot be posted, the stored document keeps its old content,
     * version and movements. {@code save} writes {@code document}, for example
     * {@code () -> orders.save(order)}.
     *
     * <p>The save, {@code beforePost}, the business rules and {@code handlePosting} all run inside the
     * transaction, and all of them again when it is repeated after a deadlock or a serialization
     * failure, or once when the new content is the first to move a chronological register: keep save
     * hooks free of external effects. {@code beforePost}, the rules, {@code handlePosting}, {@code afterPost} and the posting
     * events get the document as it was stored, loaded again after the save, not {@code document}
     * itself. {@code afterPost} and events run once, after the commit. After a failure the instance is
     * back as it was passed in, so it can be corrected and passed again. A transaction or a Jdbi handle
     * the caller opened is refused.</p>
     */
    public void repost(DocumentObject document, Runnable save) {
        try {
            OnnoPerformance.record("onno.document.save-and-repost", 1, () -> doRepost(document, save));
            log.debug("Saved and re-posted {} {}", document.getClass().getSimpleName(), document.getId());
        } catch (RuntimeException e) {
            log.warn("Saving and re-posting failed for {} {}: {}",
                    document.getClass().getSimpleName(), document.getId(), e.getMessage());
            throw e;
        }
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private void doPost(DocumentObject document) {
        DocumentState state = beforePosting(document);
        withRetry(document, () -> {
            state.restore();
            PostingContext context = buildPostingContext(document);
            Set<Class<?>> chronologicalRegisters = chronologicalRegisters(context.touchedRepositories());
            if (!chronologicalRegisters.isEmpty()) {
                restoreChronologically(document, state, context, chronologicalRegisters, PostingMutation.POST);
                return;
            }
            DocumentDescriptor descriptor = registry.getDocumentDescriptor(document.getClass());
            OnnoPerformance.record("onno.document.post.transaction", 1, () -> jdbi.useTransaction(handle -> {
                claimUnpostedDocument(handle, descriptor, document);
                requirePeriodOpen(handle, document, context, PeriodOperation.POST);
                persistPosting(handle, document, context, new TotalsChanges());
                publishDomainEvents(handle, document, EventTiming.AFTER_POST);
            }));
        });
        afterSuccessfulPost(document);
    }

    private void doRepost(DocumentObject document) {
        DocumentState state = beforePosting(document);
        withRetry(document, () -> {
            state.restore();
            repostOnce(document, state, true);
        });
        afterSuccessfulPost(document);
    }

    private void doRepost(DocumentObject document, Runnable save) {
        if (transactions == null) {
            throw new FrameworkException(
                    "Saving and reposting together needs PostingTransactions, and none is configured");
        }
        // On a handle the caller holds, the engine would wait for the row lock of a save on another connection.
        if (jdbi.withHandle(Handle::isInTransaction)) throw insideAnotherTransaction();
        DocumentState changed = DocumentState.capture(document);
        DocumentObject[] posted = new DocumentObject[1];
        // The new content decides which registers are involved, and it is known only after the save.
        boolean[] serializable = {!chronologicalRegistersForDocument(document.getId()).isEmpty()};
        Runnable attempt = () -> {
            changed.restore();
            transactions.run(serializable[0], () -> {
                if (!jdbi.withHandle(Handle::isInTransaction)) throw insideAnotherTransaction();
                save.run();
                // Movements follow what is stored: a column may have rounded a value of the instance.
                posted[0] = loadStored(document);
                repostOnce(posted[0], beforePosting(posted[0]), serializable[0]);
            });
        };
        try {
            withRetry(document, () -> {
                try {
                    attempt.run();
                } catch (ChronologicalMovementsFound found) {
                    serializable[0] = true;
                    attempt.run();
                }
            });
        } catch (RuntimeException | Error e) {
            changed.restore(); // the version and ids the rolled-back save assigned are not stored
            throw e;
        }
        afterSuccessfulPost(posted[0]);
    }

    private static IllegalStateException insideAnotherTransaction() {
        return new IllegalStateException("A document cannot be saved and reposted inside another transaction "
                + "or an open Jdbi handle; call it without one");
    }

    private DocumentObject loadStored(DocumentObject document) {
        if (documentLoader == null) {
            throw new FrameworkException(
                    "Saving and reposting together needs a PostedDocumentLoader, and none is configured");
        }
        return jdbi.withHandle(handle -> documentLoader.load(handle, document.getClass(), document.getId()))
                .orElseThrow(() -> new DocumentStateException("Document " + document.getId() + " does not exist"));
    }

    /** @param mayRestore whether a chronological restoration can run here, or needs another transaction */
    private void repostOnce(DocumentObject document, DocumentState state, boolean mayRestore) {
        PostingContext context = buildPostingContext(document);
        Set<Class<?>> chronologicalRegisters = new LinkedHashSet<>(
                chronologicalRegistersForDocument(document.getId()));
        chronologicalRegisters.addAll(chronologicalRegisters(context.touchedRepositories()));
        if (!chronologicalRegisters.isEmpty()) {
            if (!mayRestore) throw new ChronologicalMovementsFound(chronologicalRegisters);
            restoreChronologically(document, state, context, chronologicalRegisters, PostingMutation.REPOST);
            return;
        }
        DocumentDescriptor descriptor = registry.getDocumentDescriptor(document.getClass());
        OnnoPerformance.record("onno.document.repost.transaction", 1, () -> jdbi.useTransaction(handle -> {
            claimPostedDocument(handle, descriptor, document, false);
            requirePeriodOpen(handle, document, context, PeriodOperation.REPOST);
            // One pass over old and new totals together: reversing first and adding second would
            // visit the rows twice, in an order of its own.
            TotalsChanges changes = new TotalsChanges();
            deactivateMovements(handle, List.of(document.getId()), changes);
            persistPosting(handle, document, context, changes);
            // The new movements need not touch the rows the old ones leave short.
            requireNonNegative(handle, changes.loweredRows());
            publishDomainEvents(handle, document, EventTiming.AFTER_POST);
        }));
    }

    /**
     * Runs one posting attempt, and runs it again when the database aborted it because of a
     * concurrent transaction. Such an abort rolled back everything the attempt wrote, so the next
     * one starts over: it recomputes the movements from current balances in a new transaction.
     * Refusals and every other failure are final.
     *
     * <p>Inside a transaction the caller opened (a JDBI one, or a Spring one the connection factory
     * joins) nothing is repeated: the abort ended that transaction, and only its owner can start it
     * again.</p>
     */
    private void withRetry(DocumentObject document, Runnable attempt) {
        for (int number = 1; ; number++) {
            try {
                attempt.run();
                return;
            } catch (RuntimeException e) {
                int failed = number;
                if (failed >= retryPolicy.maxAttempts() || !isConcurrencyAbort(e) || inCallerTransaction()) throw e;
                log.debug("Attempt {} for {} {} lost to a concurrent transaction; trying again",
                        number, document.getClass().getSimpleName(), document.getId(), e);
                OnnoPerformance.record("onno.document.posting.retry-wait", number,
                        () -> LockSupport.parkNanos(retryPolicy.delayNanos(failed)));
                if (Thread.currentThread().isInterrupted()) throw e;
            }
        }
    }

    /** Deadlock (40P01) or serialization failure (40001): the transaction was rolled back and may succeed if repeated. */
    static boolean isConcurrencyAbort(Throwable failure) {
        return sqlFailures(failure).anyMatch(sql ->
                "40P01".equals(sql.getSQLState()) || "40001".equals(sql.getSQLState()));
    }

    private static Stream<SQLException> sqlFailures(Throwable failure) {
        List<SQLException> found = new ArrayList<>();
        Set<Throwable> seen = Collections.newSetFromMap(new IdentityHashMap<>());
        for (Throwable t = failure; t != null && seen.add(t); t = t.getCause()) {
            // A failed batch reports the statement's own error as the next exception.
            for (SQLException sql = t instanceof SQLException first ? first : null; sql != null;
                 sql = sql.getNextException()) {
                found.add(sql);
                seen.add(sql);
            }
        }
        return found.stream();
    }

    private boolean inCallerTransaction() {
        try {
            return jdbi.withHandle(Handle::isInTransaction);
        } catch (RuntimeException unavailable) {
            log.debug("Could not check for a surrounding transaction; not retrying", unavailable);
            return true;
        }
    }

    public PostingPreview preview(DocumentObject document) {
        return OnnoPerformance.record("onno.document.post.preview", 1, () -> doPreview(document));
    }

    private PostingPreview doPreview(DocumentObject document) {
        if (!(document instanceof Postable)) {
            throw new DocumentStateException("Documents of this type cannot be posted");
        }
        if (document instanceof BeforePostHandler handler) {
            OnnoPerformance.record("onno.document.before-post", 1, handler::beforePost);
        }
        OnnoPerformance.record("onno.document.validate", 1, () -> businessRuleValidator.validate(document));

        DocumentDescriptor docDescriptor = registry.getDocumentDescriptor(document.getClass());
        PostingContext context = buildPostingContext(document);
        requirePeriodOpenForPreview(document, context);

        List<PostingPreview.RegisterPreview> registers = context.touchedRepositories().stream()
                .map(repo -> {
                    AccumulationRegisterDescriptor desc = repo.getPersistence().getDescriptor();
                    @SuppressWarnings("unchecked")
                    List<AccumulationRecord> movements = (List<AccumulationRecord>) (List<?>) repo.getPendingMovements();
                    List<Map<String, Object>> rows = movements.stream()
                            .map(record -> movementMap(desc, record))
                            .toList();
                    return new PostingPreview.RegisterPreview(
                            desc.logicalName(),
                            desc.tableName(),
                            desc.accumulationType().name(),
                            rows);
                })
                .toList();

        clearPending(context);
        return new PostingPreview(
                docDescriptor.logicalName(),
                document.getId() == null ? null : document.getId().toString(),
                registers);
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    public void unpost(DocumentObject document) {
        try {
            OnnoPerformance.record("onno.document.unpost", 1, () -> doUnpost(document));
            log.debug("Unposted {} {}", document.getClass().getSimpleName(), document.getId());
        } catch (RuntimeException e) {
            log.warn("Unposting failed for {} {}: {}",
                    document.getClass().getSimpleName(), document.getId(), e.getMessage());
            throw e;
        }
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private void doUnpost(DocumentObject document) {
        if (document instanceof BeforeUnpostHandler handler) {
            OnnoPerformance.record("onno.document.before-unpost", 1, handler::beforeUnpost);
        }
        DocumentDescriptor docDescriptor = registry.getDocumentDescriptor(document.getClass());
        withRetry(document, () -> {
            Set<Class<?>> chronologicalRegisters = chronologicalRegistersForDocument(document.getId());
            if (!chronologicalRegisters.isEmpty()) {
                restoreChronologically(document, null, null, chronologicalRegisters, PostingMutation.UNPOST);
                return;
            }
            try {
                OnnoPerformance.record("onno.document.unpost.transaction", 1, () -> jdbi.useTransaction(handle ->
                        unpostInTransaction(handle, docDescriptor, document)));
            } catch (ChronologicalMovementsFound overtaken) {
                restoreChronologically(document, null, null, overtaken.registers, PostingMutation.UNPOST);
            }
        });

        afterSuccessfulUnpost(document);
    }

    /*
     * Everything below runs after the posting transaction has committed. The post is done and
     * cannot be rolled back, so a failing callback (an AfterPostHandler, or an @EventListener
     * behind the publisher) must not surface as a posting failure: the caller would report
     * "posting failed" for a posted document, and the remaining callbacks would be skipped.
     * Each callback is isolated and a failure is logged at ERROR. Work that must not be lost
     * belongs in a @DomainEvent outbox row, which commits with the posting.
     */
    private void afterSuccessfulPost(DocumentObject document) {
        document.setPosted(true);
        publishChangeEvents(document, EntityChangedEvent.POSTED);
        if (document instanceof AfterPostHandler handler) {
            afterCommit(document, "AfterPostHandler.afterPost()", () ->
                    OnnoPerformance.record("onno.document.after-post", 1, handler::afterPost));
        }
        afterCommit(document, "DocumentPostedEvent listener", () ->
                publishApplicationEvent(new DocumentPostedEvent(document)));
    }

    private void afterSuccessfulUnpost(DocumentObject document) {
        document.setPosted(false);
        publishChangeEvents(document, EntityChangedEvent.UNPOSTED);
        afterCommit(document, "DocumentUnpostedEvent listener", () ->
                publishApplicationEvent(new DocumentUnpostedEvent(document)));
    }

    /**
     * The document change ({@code POSTED}/{@code UNPOSTED}) plus a wildcard register change: posting
     * rewrote register movements, so open register views (balances, turnovers, movements) refresh
     * whichever entry point posted — UI, REST, MCP, import, a job or direct Java.
     */
    private void publishChangeEvents(DocumentObject document, String changeType) {
        afterCommit(document, "EntityChangedEvent listener", () -> {
            publishApplicationEvent(new EntityChangedEvent(
                    changeType,
                    EntityChangedEvent.DOCUMENT,
                    registry.getDocumentDescriptor(document.getClass()).logicalName(),
                    document.getId(),
                    document.getNumber()));
        });
        afterCommit(document, "EntityChangedEvent listener", () ->
                publishApplicationEvent(new EntityChangedEvent(
                        EntityChangedEvent.CHANGED,
                        EntityChangedEvent.REGISTER,
                        "*",
                        document.getId(),
                        null)));
    }

    private void afterCommit(DocumentObject document, String callback, Runnable action) {
        try {
            action.run();
        } catch (RuntimeException e) {
            log.error("{} failed after {} {} was committed; the posting stands",
                    callback, document.getClass().getSimpleName(), document.getId(), e);
        }
    }

    private void restoreChronologically(DocumentObject requested,
                                        DocumentState requestedState,
                                        PostingContext requestedContext,
                                        Set<Class<?>> chronologicalRegisters,
                                        PostingMutation mutation) {
        OnnoPerformance.record("onno.document.restore-sequence", 1,
                () -> jdbi.useTransaction(TransactionIsolationLevel.SERIALIZABLE, handle ->
                        withBoundRegisterReads(handle, () -> {
                            DocumentDescriptor requestedDescriptor =
                                    registry.getDocumentDescriptor(requested.getClass());
                            switch (mutation) {
                                case POST -> claimUnpostedDocument(
                                        handle, requestedDescriptor, requested);
                                case REPOST -> claimPostedDocument(
                                        handle, requestedDescriptor, requested, false);
                                case UNPOST -> claimPostedDocument(
                                        handle, requestedDescriptor, requested, true);
                            }
                            requirePeriodOpen(handle, requested, requestedContext, switch (mutation) {
                                case POST -> PeriodOperation.POST;
                                case REPOST -> PeriodOperation.REPOST;
                                case UNPOST -> PeriodOperation.UNPOST;
                            });
                            new Restoration(handle, requested, requestedState).run(
                                    requestedContext, chronologicalRegisters, mutation);
                            if (mutation != PostingMutation.UNPOST) {
                                publishDomainEvents(
                                        handle, requested, EventTiming.AFTER_POST);
                            }
                        })));
    }

    /**
     * One backdated change: takes back the later documents and posts them again in date order, with
     * the changed document in its place. It covers every later document of the registers involved, or,
     * when all of those declare a sequence key, only the documents the change can reach (see
     * {@link SequenceScope}).
     */
    private final class Restoration {

        private final Handle handle;
        private final DocumentObject requested;
        private final DocumentState requestedState;
        /** Taken back and still to be posted again. */
        private final TreeSet<DocumentObject> pending = new TreeSet<>(documentOrder());
        /** Where the change begins; documents after it are affected. See {@link #earliestPosition}. */
        private LocalDateTime start;
        /** Null when every later document is replayed. */
        private SequenceScope scope;
        private final Map<RegisterPersistence<?>, Set<StoredKey>> takenBack = new LinkedHashMap<>();

        Restoration(Handle handle, DocumentObject requested, DocumentState requestedState) {
            this.handle = handle;
            this.requested = requested;
            this.requestedState = requestedState;
        }

        void run(PostingContext staged, Set<Class<?>> chronologicalRegisters, PostingMutation mutation) {
            start = earliestPosition(handle, requested, chronologicalRegisters);
            List<DocumentObject> later = affectedDocuments(staged);
            if (later == null) {
                scope = null;
                later = loadLaterDocuments(handle, requested, start, chronologicalRegisters);
            }
            takeBack(later, mutation != PostingMutation.POST, staged);

            if (mutation != PostingMutation.UNPOST) {
                // The caller staged these movements before this transaction, from balances that still
                // included every later-dated document. Recompute them in date order instead: a
                // backdated post must see what a date-ordered post would have seen. After a date
                // change some of the affected documents come before the requested one.
                clearPending(staged);
                pending.add(requested);
            }
            for (DocumentObject next = pending.pollFirst(); next != null; next = pending.pollFirst()) {
                if (next == requested) {
                    PostingContext asOfDate = compute(requested, requestedState,
                            new SequenceScope.Position(requested.getDate(), null));
                    persistPosting(handle, requested, asOfDate, new TotalsChanges());
                    continue;
                }
                PostingContext context = compute(next, beforePosting(next),
                        new SequenceScope.Position(next.getDate(), next.getId()));
                persistPosting(handle, next, context, new TotalsChanges());
                next.setPosted(true);
            }
            // The requested document may not touch a row again that it moved before, and documents left
            // alone may share rows with the ones posted again: they are not there to notice when the
            // change leaves a row short.
            requireNonNegative(handle, takenBack);
        }

        /** The later documents the change reaches, or null when that cannot be told from sequence keys. */
        private List<DocumentObject> affectedDocuments(PostingContext staged) {
            if (registry.allRegisters().stream().allMatch(register -> register.sequenceKey().isEmpty())) return null;
            scope = new SequenceScope(handle, registry, requested.getId());
            Set<RegisterReads.Sequence> changed = new LinkedHashSet<>(
                    scope.sequencesOf(List.of(requested.getId())).getOrDefault(requested.getId(), List.of()));
            if (staged != null) changed.addAll(writtenSequences(staged));
            Map<UUID, LocalDateTime> dates = scope.affect(changed, new SequenceScope.Position(start, null));
            if (scope.reachesUnkeyedRegister()) return null;
            List<DocumentObject> documents = loadPosted(handle, start, dates.keySet());
            // A document whose saved date moved before it was reposted is not where its movements are.
            boolean moved = documents.stream().anyMatch(document -> !document.getDate().equals(dates.get(document.getId())));
            return moved ? null : documents;
        }

        private void takeBack(List<DocumentObject> documents, boolean withRequested, PostingContext staged) {
            if (periodClose != null && !documents.isEmpty() && periodClose.hasCloses(handle)) {
                for (DocumentObject document : documents) {
                    requirePeriodOpen(handle, document, null, PeriodOperation.RESTORE);
                }
            }
            List<UUID> ids = new ArrayList<>(documents.stream().map(DocumentObject::getId).toList());
            if (withRequested) ids.add(requested.getId());
            TotalsChanges changes = new TotalsChanges();
            deactivateMovements(handle, ids, changes);
            changes.rows().forEach((register, keys) ->
                    takenBack.computeIfAbsent(register, ignored -> new HashSet<>()).addAll(keys));
            if (staged != null) lockStagedTotals(staged, changes);
            changes.write(handle, false);
            pending.addAll(documents);
        }

        /**
         * Computes a document's movements from balances as of its place in the order. A document may
         * reach a sequence it did not move before; then the documents after it there are taken back
         * as well and it is computed again, because it has seen their balances.
         */
        private PostingContext compute(DocumentObject document, DocumentState state, SequenceScope.Position position) {
            while (true) {
                state.restore();
                PostingContext context = new PostingContext(repositoryMap);
                RegisterReads reads = new RegisterReads();
                RuntimeException failure = null;
                try {
                    runHandlePosting(document, context, reads);
                } catch (RuntimeException e) {
                    if (scope == null || sqlFailures(e).findAny().isPresent()) throw e;
                    failure = e;
                }
                if (scope != null) {
                    Set<RegisterReads.Sequence> touched = new LinkedHashSet<>(reads.sequences());
                    touched.addAll(writtenSequences(context));
                    Map<UUID, LocalDateTime> added = scope.affect(touched, position);
                    if (!added.isEmpty()) {
                        takeBack(loadPosted(handle, start, added.keySet()), false, null);
                        continue;
                    }
                }
                if (failure != null) throw failure;
                return context;
            }
        }
    }

    /** The chronological sequences the staged movements belong to. */
    @SuppressWarnings({"rawtypes", "unchecked"})
    private static Set<RegisterReads.Sequence> writtenSequences(PostingContext context) {
        Set<RegisterReads.Sequence> sequences = new LinkedHashSet<>();
        for (RegisterRepositoryImpl<?> repo : context.touchedRepositories()) {
            RegisterPersistence persistence = repo.getPersistence();
            if (!RegisterReads.isChronological(persistence.getDescriptor())) continue;
            for (AccumulationRecord movement : repo.getPendingMovements()) {
                sequences.add(new RegisterReads.Sequence(persistence.getDescriptor().javaClass(),
                        persistence.sequenceKey(movement)));
            }
        }
        return sequences;
    }

    /**
     * Runs {@code beforePost} and the business rules, once per operation however often the rest is
     * repeated, and remembers the document as they left it for {@code handlePosting}.
     */
    private DocumentState beforePosting(DocumentObject document) {
        if (!(document instanceof Postable)) {
            throw new DocumentStateException("Documents of this type cannot be posted");
        }
        if (document instanceof BeforePostHandler handler) {
            OnnoPerformance.record("onno.document.before-post", 1, handler::beforePost);
        }
        OnnoPerformance.record("onno.document.validate", 1,
                () -> businessRuleValidator.validate(document));
        return DocumentState.capture(document);
    }

    /**
     * Writes the staged movements and the totals. Contended totals rows are locked last and in one
     * order for the whole operation.
     *
     * @param changes totals changes to write in the same pass, such as the reversal of the
     *                movements a repost replaces
     */
    @SuppressWarnings({"rawtypes", "unchecked"})
    private void persistPosting(Handle handle,
                                DocumentObject document,
                                PostingContext context,
                                TotalsChanges changes) {
        for (RegisterRepositoryImpl<?> repo : context.touchedRepositories()) {
            RegisterPersistence persistence = repo.getPersistence();
            persistence.insertRecords(handle, repo.getPendingMovements(),
                    document.getId(), document.getDate());
            changes.addMovements(persistence, repo.getPendingMovements());
        }
        changes.write(handle, true);
        for (RegisterRepositoryImpl<?> repo : context.touchedRepositories()) {
            repo.getPersistence().requireNonNegative(handle, document.getId());
            repo.clearPending();
        }
    }

    private static void requireNonNegative(Handle handle, Map<RegisterPersistence<?>, Set<StoredKey>> rows) {
        rows.forEach((register, keys) -> register.findNegative(handle, keys).ifPresent(failure -> {
            throw failure;
        }));
    }

    /**
     * The rows the requested document is expected to write join the ordered pass that reverses the
     * later documents, so they are not locked out of order afterwards.
     */
    @SuppressWarnings({"rawtypes", "unchecked"})
    private void lockStagedTotals(PostingContext staged, TotalsChanges changes) {
        for (RegisterRepositoryImpl<?> repo : staged.touchedRepositories()) {
            RegisterPersistence persistence = repo.getPersistence();
            changes.lockMovements(persistence, repo.getPendingMovements());
        }
    }

    private void claimUnpostedDocument(Handle handle,
                                       DocumentDescriptor descriptor,
                                       DocumentObject document) {
        UUID documentId = document.getId();
        if (!claim(handle, descriptor, document, false, true, true)) {
            throw new DocumentStateException(
                    "Document " + documentId +
                            " does not exist, is deleted, or is already posted");
        }
        history.recordEvent(handle, descriptor.javaClass(), documentId, su.onno.history.RecordHistory.POSTED, null);
    }

    private void claimPostedDocument(Handle handle,
                                     DocumentDescriptor descriptor,
                                     DocumentObject document,
                                     boolean clearPosted) {
        UUID documentId = document.getId();
        // Unposting writes nothing derived from the content, so it accepts an older instance.
        if (!claim(handle, descriptor, document, true, !clearPosted, !clearPosted)) {
            throw new DocumentStateException(
                    "Document " + documentId +
                            " does not exist, is deleted, or is not posted");
        }
        // A repost (clearPosted = false) re-applies the posting, so it is recorded as POSTED again.
        history.recordEvent(handle, descriptor.javaClass(), documentId,
                clearPosted ? su.onno.history.RecordHistory.UNPOSTED : su.onno.history.RecordHistory.POSTED, null);
    }

    /**
     * Locks the live document row in the expected posting state and sets the new one. With
     * {@code matchContent} the stored version must still be the instance's own: the movements were
     * computed from that instance, so a save that committed after it was loaded would otherwise leave
     * movements that do not match the stored document. An instance without a version is not checked.
     * The version itself stays as it is; a save re-checks {@code _posted} instead.
     */
    private boolean claim(Handle handle, DocumentDescriptor descriptor, DocumentObject document,
                          boolean from, boolean to, boolean matchContent) {
        String live = " WHERE _id = :id AND _posted = :from AND _deletion_mark = FALSE";
        Integer version = matchContent ? document.getVersion() : null;
        var update = handle.createUpdate("UPDATE " + descriptor.tableName() + " SET _posted = :to" + live
                        + (version == null ? "" : " AND _version = :version"))
                .bind("to", to)
                .bind("from", from)
                .bind("id", document.getId());
        if (version != null) update.bind("version", version);
        if (update.execute() == 1) return true;
        if (version != null && handle.createQuery("SELECT COUNT(*) FROM " + descriptor.tableName() + live)
                .bind("from", from)
                .bind("id", document.getId())
                .mapTo(Integer.class)
                .one() == 1) {
            throw new OptimisticLockException(
                    "Document was changed by another transaction: " + document.getId());
        }
        return false;
    }

    private void unpostInTransaction(Handle handle,
                                     DocumentDescriptor descriptor,
                                     DocumentObject document) {
        UUID documentId = document.getId();
        claimPostedDocument(handle, descriptor, document, true);
        // A post may have committed after doUnpost looked. The row is locked now, so this is final.
        Set<Class<?>> chronologicalRegisters = chronologicalRegistersForDocument(handle, documentId);
        if (!chronologicalRegisters.isEmpty()) throw new ChronologicalMovementsFound(chronologicalRegisters);
        if (periodClose != null) {
            periodClose.requirePostingOpen(handle, descriptor, documentId, null, List.of(),
                    PeriodOperation.UNPOST, true);
        }
        TotalsChanges changes = new TotalsChanges();
        List<RegisterPersistence<?>> moved = new ArrayList<>();
        for (RegisterRepositoryImpl<?> repo : repositoryMap.values()) {
            RegisterPersistence<?> persistence = repo.getPersistence();
            if (persistence.collectReversal(handle, List.of(documentId), changes)) moved.add(persistence);
        }
        changes.write(handle, false);
        // Unlike a repost, standalone unposting has no replacement movements to restore a
        // constrained balance. Check while the original rows still identify the touched keys.
        for (RegisterPersistence<?> persistence : moved) {
            persistence.requireNonNegative(handle, documentId);
        }
        for (RegisterRepositoryImpl<?> repo : repositoryMap.values()) {
            RegisterPersistence<?> persistence = repo.getPersistence();
            if (!persistence.keepsTotals() || moved.contains(persistence)) {
                persistence.deactivateRecords(handle, List.of(documentId));
            }
        }
    }

    /**
     * Period-close guard for {@code document} on the posting transaction: its own and stored date
     * against the closes of its context and of every register it stages or already moved.
     */
    private void requirePeriodOpen(Handle handle, DocumentObject document, PostingContext context,
                                   PeriodOperation operation) {
        if (periodClose == null) return;
        periodClose.requirePostingOpen(handle, registry.getDocumentDescriptor(document.getClass()),
                document.getId(), document.getDate(), periodClose.organizationOf(document),
                stagedRegisters(context), operation, true);
    }

    /** A preview changes nothing, so a granted override is not audited. */
    private void requirePeriodOpenForPreview(DocumentObject document, PostingContext context) {
        if (periodClose == null) return;
        jdbi.useHandle(handle -> periodClose.requirePostingOpen(handle,
                registry.getDocumentDescriptor(document.getClass()), document.getId(),
                document.getDate(), periodClose.organizationOf(document), stagedRegisters(context),
                document.isPosted() ? PeriodOperation.REPOST : PeriodOperation.POST, false));
    }

    private static List<AccumulationRegisterDescriptor> stagedRegisters(PostingContext context) {
        if (context == null) return List.of();
        List<AccumulationRegisterDescriptor> staged = new ArrayList<>();
        for (RegisterRepositoryImpl<?> repository : context.touchedRepositories()) {
            staged.add(repository.getPersistence().getDescriptor());
        }
        return staged;
    }

    /**
     * Deactivates the documents' movements and adds their reversal to {@code changes}, which the
     * caller writes.
     */
    private void deactivateMovements(Handle handle, List<UUID> documentIds, TotalsChanges changes) {
        for (int from = 0; from < documentIds.size(); from += DOCUMENTS_PER_STATEMENT) {
            List<UUID> ids = documentIds.subList(from,
                    Math.min(documentIds.size(), from + DOCUMENTS_PER_STATEMENT));
            for (RegisterRepositoryImpl<?> repo : repositoryMap.values()) {
                RegisterPersistence<?> persistence = repo.getPersistence();
                if (!persistence.keepsTotals() || persistence.collectReversal(handle, ids, changes)) {
                    persistence.deactivateRecords(handle, ids);
                }
            }
        }
    }

    private Set<Class<?>> chronologicalRegisters(
            Collection<RegisterRepositoryImpl<?>> repositories) {
        Set<Class<?>> result = new LinkedHashSet<>();
        for (RegisterRepositoryImpl<?> repository : repositories) {
            AccumulationRegisterDescriptor descriptor =
                    repository.getPersistence().getDescriptor();
            if (descriptor.postingOrder() == PostingOrder.CHRONOLOGICAL) {
                result.add(descriptor.javaClass());
            }
        }
        return result;
    }

    private Set<Class<?>> chronologicalRegistersForDocument(UUID documentId) {
        return jdbi.withHandle(handle -> chronologicalRegistersForDocument(handle, documentId));
    }

    private Set<Class<?>> chronologicalRegistersForDocument(Handle handle, UUID documentId) {
        Set<Class<?>> result = new LinkedHashSet<>();
        for (AccumulationRegisterDescriptor descriptor : registry.allRegisters()) {
            if (descriptor.postingOrder() != PostingOrder.CHRONOLOGICAL) continue;
            boolean touched = handle.createQuery(
                            "SELECT COUNT(*) FROM " + descriptor.tableName() +
                                    " WHERE _document_ref = :documentId AND _active = TRUE")
                    .bind("documentId", documentId)
                    .mapTo(Integer.class)
                    .one() > 0;
            if (touched) result.add(descriptor.javaClass());
        }
        return result;
    }

    /**
     * Where the restoration starts: the document's date or, when a repost or unpost follows a date
     * change, the earlier date its movements still stand on. Documents between the two were costed
     * with those movements before them, so they are affected as well.
     */
    private LocalDateTime earliestPosition(Handle handle, DocumentObject requested,
                                           Set<Class<?>> chronologicalRegisters) {
        LocalDateTime earliest = requested.getDate();
        for (Class<?> registerClass : chronologicalRegisters) {
            LocalDateTime period = handle.createQuery("SELECT MIN(_period) FROM "
                            + registry.getRegisterDescriptor(registerClass).tableName()
                            + " WHERE _document_ref = :documentId AND _active = TRUE")
                    .bind("documentId", requested.getId())
                    .mapTo(LocalDateTime.class)
                    .findOne()
                    .orElse(null);
            if (period != null && (earliest == null || period.isBefore(earliest))) earliest = period;
        }
        return earliest;
    }

    private List<DocumentObject> loadLaterDocuments(Handle handle,
                                                     DocumentObject requested,
                                                     LocalDateTime cutoff,
                                                     Set<Class<?>> initialRegisters) {
        if (initialRegisters.isEmpty()) return List.of();
        Set<Class<?>> affectedRegisters = new LinkedHashSet<>(initialRegisters);
        Set<UUID> documentIds = new LinkedHashSet<>();

        boolean changed;
        do {
            changed = false;
            for (Class<?> registerClass : List.copyOf(affectedRegisters)) {
                AccumulationRegisterDescriptor descriptor =
                        registry.getRegisterDescriptor(registerClass);
                List<UUID> ids = handle.createQuery(
                                "SELECT DISTINCT _document_ref FROM " + descriptor.tableName()
                                        + " WHERE _active = TRUE AND _period > :cutoff"
                                        + " AND _document_ref <> :requestedId")
                        .bind("cutoff", cutoff)
                        .bind("requestedId", requested.getId())
                        .mapTo(UUID.class)
                        .list();
                if (documentIds.addAll(ids)) changed = true;
            }
            if (!documentIds.isEmpty()) {
                for (AccumulationRegisterDescriptor descriptor : registry.allRegisters()) {
                    if (descriptor.postingOrder() != PostingOrder.CHRONOLOGICAL
                            || affectedRegisters.contains(descriptor.javaClass())) {
                        continue;
                    }
                    boolean linked = handle.createQuery(
                                    "SELECT COUNT(*) FROM " + descriptor.tableName()
                                            + " WHERE _active = TRUE AND _document_ref IN (<ids>)")
                            .bindList("ids", documentIds)
                            .mapTo(Integer.class)
                            .one() > 0;
                    if (linked && affectedRegisters.add(descriptor.javaClass())) changed = true;
                }
            }
        } while (changed);

        return loadPosted(handle, cutoff, documentIds);
    }

    private List<DocumentObject> loadPosted(Handle handle, LocalDateTime cutoff, Set<UUID> documentIds) {
        if (documentIds.isEmpty()) return List.of();
        if (documentLoader == null) {
            throw new FrameworkException(
                    "Chronological posting found later documents, but no PostedDocumentLoader is configured");
        }
        List<DocumentObject> loaded = documentLoader.load(handle, documentIds);
        Set<UUID> loadedIds = new HashSet<>();
        List<DocumentObject> result = loaded.stream()
                .filter(doc -> documentIds.contains(doc.getId()))
                .filter(DocumentObject::isPosted)
                .filter(doc -> !doc.isDeletionMark())
                .filter(doc -> doc.getDate() != null && doc.getDate().isAfter(cutoff))
                .sorted(documentOrder())
                .peek(doc -> loadedIds.add(doc.getId()))
                .toList();
        Set<UUID> missing = new LinkedHashSet<>(documentIds);
        missing.removeAll(loadedIds);
        if (!missing.isEmpty()) {
            throw new FrameworkException(
                    "Could not load posted documents required for chronological restoration: " + missing);
        }
        return result;
    }

    private Comparator<DocumentObject> documentOrder() {
        return Comparator.comparing(DocumentObject::getDate)
                .thenComparing(DocumentObject::getId);
    }

    private void withBoundRegisterReads(Handle handle, Runnable action) {
        Map<RegisterPersistence<?>, Handle> previous = new HashMap<>();
        try {
            for (RegisterRepositoryImpl<?> repository : repositoryMap.values()) {
                RegisterPersistence<?> persistence = repository.getPersistence();
                previous.put(persistence, persistence.bindHandle(handle));
            }
            action.run();
        } finally {
            for (Map.Entry<RegisterPersistence<?>, Handle> entry : previous.entrySet()) {
                entry.getKey().restoreHandle(entry.getValue());
            }
        }
    }

    private PostingContext buildPostingContext(DocumentObject document) {
        PostingContext context = new PostingContext(repositoryMap);
        runHandlePosting(document, context, new RegisterReads());
        return context;
    }

    private void runHandlePosting(DocumentObject document, PostingContext context, RegisterReads reads) {
        if (!(document instanceof Postable postable)) return;
        OnnoPerformance.record("onno.document.handle-posting", 1,
                () -> reads.during(() -> postable.handlePosting(context)));
        Set<Class<?>> keyed = new HashSet<>();
        for (AccumulationRegisterDescriptor register : registry.allRegisters()) {
            if (!register.sequenceKey().isEmpty()) keyed.add(register.javaClass());
        }
        if (!keyed.isEmpty()) reads.verify(document, writtenSequences(context), keyed);
    }

    private Map<String, Object> movementMap(AccumulationRegisterDescriptor desc, AccumulationRecord record) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("movementType", record.getMovementType().name());
        for (AttributeDescriptor dim : desc.dimensions()) {
            map.put(dim.fieldName(), convertForDb(getFieldValue(record, dim.fieldName())));
        }
        for (AttributeDescriptor res : desc.resources()) {
            map.put(res.fieldName(), convertForDb(getFieldValue(record, res.fieldName())));
        }
        return map;
    }

    private void clearPending(PostingContext context) {
        for (RegisterRepositoryImpl<?> repo : context.touchedRepositories()) {
            repo.clearPending();
        }
    }

    private void publishApplicationEvent(Object event) {
        if (eventPublisher != null) {
            eventPublisher.publish(event);
        }
    }

    private void publishDomainEvents(Handle handle, DocumentObject document, EventTiming timing) {
        if (outboxWriter == null) return;
        for (DomainEvent event : document.getClass().getAnnotationsByType(DomainEvent.class)) {
            if (event.when() != timing) continue;
            String payload = "{\"documentType\":\"" + document.getClass().getName() +
                    "\",\"documentId\":\"" + document.getId() + "\"}";
            outboxWriter.append(handle, document.getClass().getName(),
                    document.getId() == null ? null : document.getId().toString(),
                    event.name(),
                    payload);
        }
    }

    private Object convertForDb(Object val) {
        if (val == null) return null;
        if (val instanceof Ref<?> ref) return ref.id();
        if (val instanceof PolyRef ref) return ref.externalForm();
        if (val instanceof Enum<?> e) {
            var enumDesc = registry.allEnumerations().stream()
                    .filter(ed -> ed.javaClass().equals(e.getClass()))
                    .findFirst().orElse(null);
            if (enumDesc != null) {
                return enumDesc.values().stream()
                        .filter(v -> v.name().equals(e.name()))
                        .findFirst()
                        .map(v -> (Object) v.id())
                        .orElse(null);
            }
        }
        return val;
    }

    private Object getFieldValue(Object target, String fieldName) {
        try {
            Field field = findField(target.getClass(), fieldName);
            if (field == null) return null;
            field.setAccessible(true);
            return field.get(target);
        } catch (Exception e) {
            return null;
        }
    }

    private Field findField(Class<?> clazz, String name) {
        Class<?> current = clazz;
        while (current != null && current != Object.class) {
            try {
                return current.getDeclaredField(name);
            } catch (NoSuchFieldException e) {
                current = current.getSuperclass();
            }
        }
        return null;
    }
}
