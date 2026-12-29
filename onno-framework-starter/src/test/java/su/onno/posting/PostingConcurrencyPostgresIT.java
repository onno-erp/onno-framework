package su.onno.posting;

import su.onno.access.AccessSubject;
import su.onno.annotations.AccumulationRegister;
import su.onno.annotations.Attribute;
import su.onno.annotations.Dimension;
import su.onno.annotations.Document;
import su.onno.annotations.Resource;
import su.onno.annotations.TabularSection;
import su.onno.lifecycle.Postable;
import su.onno.metadata.DefaultNamingStrategy;
import su.onno.metadata.DocumentDescriptor;
import su.onno.metadata.MetadataRegistry;
import su.onno.metadata.MetadataScanner;
import su.onno.model.AccumulationRecord;
import su.onno.model.AccumulationType;
import su.onno.model.DocumentObject;
import su.onno.model.PostingOrder;
import su.onno.model.TabularSectionRow;
import su.onno.error.DocumentStateException;
import su.onno.error.InsufficientBalanceException;
import su.onno.repository.OptimisticLockException;
import su.onno.repository.RegisterRepositoryImpl;
import su.onno.schema.SchemaGenerator;
import su.onno.service.AccessService;
import su.onno.service.DocumentCommandService;
import su.onno.service.DocumentQueryService;
import su.onno.service.TestEntityStore;
import su.onno.service.WebProperties;
import su.onno.spring.SpringPostingTransactions;

import org.jdbi.v3.core.Jdbi;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Saves, posts, reposts and unposts of the same documents by several callers, through the real
 * Spring Data write path and {@link PostingEngine} on PostgreSQL. Interleavings are controlled:
 * one caller holds an instance loaded earlier, a posting pauses inside its transaction until the
 * other caller is seen waiting for its row lock, or another caller's work runs between two steps. Skipped without Docker.
 */
@Testcontainers(disabledWithoutDocker = true)
@Timeout(60)
class PostingConcurrencyPostgresIT {

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine");

    @AccumulationRegister(name = "RaceStock", type = AccumulationType.BALANCE)
    public static class Stock extends AccumulationRecord {
        @Dimension private UUID product;
        @Dimension private UUID warehouse;
        @Resource(precision = 15, scale = 3) private BigDecimal quantity;
    }

    @AccumulationRegister(name = "RaceCost", type = AccumulationType.BALANCE,
            postingOrder = PostingOrder.CHRONOLOGICAL)
    public static class Cost extends AccumulationRecord {
        @Dimension private UUID product;
        @Resource(precision = 15, scale = 3) private BigDecimal quantity;
        @Resource(precision = 15, scale = 2) private BigDecimal amount;
    }

    public static class DeliveryLine extends TabularSectionRow {
        @Attribute private UUID product;
        @Attribute(precision = 15, scale = 3) private BigDecimal quantity;
    }

    @Document(name = "Race Deliveries")
    public static class Delivery extends DocumentObject implements Postable {
        @Attribute private UUID warehouse;
        @TabularSection(name = "lines") private List<DeliveryLine> lines = new ArrayList<>();

        @Override
        public void handlePosting(PostingContext context) {
            for (DeliveryLine line : lines) {
                context.movements(Stock.class).addReceipt(r -> {
                    r.product = line.product;
                    r.warehouse = warehouse;
                    r.quantity = line.quantity;
                });
            }
        }
    }

    @Document(name = "Race Cost Receipts")
    public static class CostReceipt extends DocumentObject implements Postable {
        @Attribute private UUID product;
        @Attribute(precision = 15, scale = 3) private BigDecimal quantity;
        @Attribute(precision = 15, scale = 2) private BigDecimal amount;
        @Attribute private boolean skipped;

        @Override
        public void handlePosting(PostingContext context) {
            if (skipped) return;
            pauseInsidePostingTransaction(getId());
            context.movements(Cost.class).addReceipt(r -> {
                r.product = product;
                r.quantity = quantity;
                r.amount = amount;
            });
        }
    }

    /** Costed at the moving average of the balance it is posted against. */
    @Document(name = "Race Cost Issues")
    public static class CostIssue extends DocumentObject implements Postable {
        @Attribute private UUID product;
        @Attribute(precision = 15, scale = 3) private BigDecimal quantity;

        @Override
        public void handlePosting(PostingContext context) {
            var cost = context.movements(Cost.class);
            Cost balance = cost.getBalance(Map.of("product", product)).getFirst();
            BigDecimal issued = balance.amount.multiply(quantity)
                    .divide(balance.quantity, 2, RoundingMode.HALF_UP);
            cost.addExpense(r -> {
                r.product = product;
                r.quantity = quantity;
                r.amount = issued;
            });
        }
    }

    /**
     * Holds one chronological posting open. Its {@code handlePosting} runs twice: before the
     * transaction, and again inside it after the document row is claimed, where it pauses.
     */
    private static final class Pause {
        final UUID document;
        final CountDownLatch reached = new CountDownLatch(1);
        final CountDownLatch resume = new CountDownLatch(1);
        int calls;

        Pause(UUID document) {
            this.document = document;
        }
    }

    private static volatile Pause pause;

    private static void pauseInsidePostingTransaction(UUID document) {
        Pause current = pause;
        if (current == null || !current.document.equals(document) || ++current.calls != 2) return;
        current.reached.countDown();
        try {
            if (!current.resume.await(30, TimeUnit.SECONDS)) throw new IllegalStateException("never resumed");
        } catch (InterruptedException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Runs another caller's work right before this thread opens its n-th connection. */
    private static final class ConnectionHook {
        int remaining;
        Runnable action;
    }

    private static final ThreadLocal<ConnectionHook> CONNECTION_HOOK = new ThreadLocal<>();

    private static void beforeConnection(int number, Runnable action) {
        ConnectionHook hook = new ConnectionHook();
        hook.remaining = number;
        hook.action = action;
        CONNECTION_HOOK.set(hook);
    }

    private static final List<Object> PUBLISHED = java.util.Collections.synchronizedList(new ArrayList<>());
    /** An application's listener of the save's own events. */
    private static volatile java.util.function.Consumer<Object> onSaved = event -> { };
    private static MetadataRegistry registry;
    private static TestEntityStore.Stack stack;
    private static PostingService posting;
    private static RegisterPersistence<Stock> stock;
    private static RegisterPersistence<Cost> cost;
    private static DocumentCommandService commands;

    private final AccessSubject admin = AccessSubject.user("admin", java.util.Set.of("ADMIN"));
    private final UUID product = UUID.randomUUID();
    private final UUID warehouse = UUID.randomUUID();

    @BeforeAll
    static void setUp() {
        var dataSource = new DriverManagerDataSource(
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword()) {
            @Override
            public Connection getConnection() throws SQLException {
                ConnectionHook hook = CONNECTION_HOOK.get();
                if (hook != null && --hook.remaining == 0) {
                    CONNECTION_HOOK.remove();
                    hook.action.run();
                }
                return super.getConnection();
            }
        };
        MetadataScanner scanner = new MetadataScanner(new DefaultNamingStrategy());
        registry = new MetadataRegistry();
        registry.registerDocument(scanner.scanDocument(Delivery.class));
        registry.registerDocument(scanner.scanDocument(CostReceipt.class));
        registry.registerDocument(scanner.scanDocument(CostIssue.class));
        registry.registerAccumulation(scanner.scanRegister(Stock.class));
        registry.registerAccumulation(scanner.scanRegister(Cost.class));
        new SchemaGenerator(registry).execute(Jdbi.create(dataSource));

        stack = TestEntityStore.builder(dataSource, registry).events(event -> onSaved.accept(event)).build();
        Jdbi jdbi = stack.jdbi();
        stock = new RegisterPersistence<>(jdbi, registry.getRegisterDescriptor(Stock.class));
        cost = new RegisterPersistence<>(jdbi, registry.getRegisterDescriptor(Cost.class));
        Map<Class<?>, RegisterRepositoryImpl<?>> repositories = new HashMap<>();
        repositories.put(Stock.class, new RegisterRepositoryImpl<>(stock, Stock.class));
        repositories.put(Cost.class, new RegisterRepositoryImpl<>(cost, Cost.class));
        PostingEngine engine = new PostingEngine(jdbi, registry, repositories, null, PUBLISHED::add,
                loader(dataSource));
        engine.setTransactions(new SpringPostingTransactions(new DataSourceTransactionManager(dataSource)));
        posting = new PostingService(engine);
        commands = new DocumentCommandService(registry, jdbi, new WebProperties(), posting,
                new DocumentQueryService(registry, jdbi), new AccessService(registry), stack.store());
    }

    /** The production lookup of one document, without any typed repository; restoration finds them by type. */
    private static PostedDocumentLoader loader(javax.sql.DataSource dataSource) {
        var production = new su.onno.spring.SpringPostedDocumentLoader(registry, stack.context(), dataSource);
        return new PostedDocumentLoader() {
            @Override
            public List<DocumentObject> load(java.util.Collection<UUID> ids) {
                return ids.stream()
                        .<DocumentObject>mapMulti((id, found) -> {
                            for (DocumentDescriptor type : registry.allDocuments()) {
                                Object document = stack.store().find(type.javaClass(), id);
                                if (document != null) found.accept((DocumentObject) document);
                            }
                        })
                        .toList();
            }

            @Override
            public java.util.Optional<DocumentObject> load(org.jdbi.v3.core.Handle handle,
                                                           Class<? extends DocumentObject> type, UUID id) {
                return production.load(handle, type, id);
            }
        };
    }

    @AfterAll
    static void close() {
        stack.close();
    }

    @AfterEach
    void releasePause() {
        if (pause != null) pause.resume.countDown();
        pause = null;
        CONNECTION_HOOK.remove();
        onSaved = event -> { };
    }

    // --- a save against a change of the posting state

    @Test
    void aStaleSaveCannotUndoAnUnpost() {
        UUID id = posted(delivery("10")).getId();
        Delivery stale = load(Delivery.class, id);
        posting.unpost(load(Delivery.class, id));

        stale.lines.getFirst().quantity = new BigDecimal("5");

        assertThatThrownBy(() -> save(stale)).isInstanceOf(OptimisticLockingFailureException.class);
        assertThat(load(Delivery.class, id).isPosted()).isFalse();
        assertThat(load(Delivery.class, id).lines.getFirst().quantity).isEqualByComparingTo("10");
        assertThat(activeStock(id)).isEmpty();
    }

    @Test
    void aStaleSaveCannotUndoAPost() {
        UUID id = save(delivery("10")).getId();
        Delivery staleDraft = load(Delivery.class, id);
        posting.post(load(Delivery.class, id));

        staleDraft.lines.getFirst().quantity = new BigDecimal("5");

        assertThatThrownBy(() -> save(staleDraft)).isInstanceOf(OptimisticLockingFailureException.class);
        assertThat(load(Delivery.class, id).isPosted()).isTrue();
        assertThat(load(Delivery.class, id).lines.getFirst().quantity).isEqualByComparingTo("10");
        assertThat(activeStock(id)).singleElement()
                .satisfies(m -> assertThat(m.quantity).isEqualByComparingTo("10"));
    }

    @Test
    void aSaveThatWaitsForAPostInProgressIsRefused() throws Exception {
        UUID id = save(costReceipt(1, "10", "100")).getId();
        CostReceipt draft = load(CostReceipt.class, id);
        draft.amount = new BigDecimal("999");

        CompletableFuture<Void> post = startPausedPost(id);
        CompletableFuture<Void> save = CompletableFuture.runAsync(() -> save(draft));
        awaitLockWait();
        pause.resume.countDown();

        post.get(30, TimeUnit.SECONDS);
        assertThatThrownBy(() -> save.get(30, TimeUnit.SECONDS))
                .hasCauseInstanceOf(OptimisticLockingFailureException.class);
        assertThat(load(CostReceipt.class, id).isPosted()).isTrue();
        assertThat(load(CostReceipt.class, id).amount).isEqualByComparingTo("100");
        assertThat(issuedAmount(id)).isEqualByComparingTo("100");
    }

    // --- content that changed between loading a document and posting it

    @Test
    void postingContentThatIsNoLongerStoredIsRefused() {
        UUID id = save(delivery("10")).getId();
        Delivery stale = load(Delivery.class, id);
        edit(id, "5");

        assertThatThrownBy(() -> posting.post(stale)).isInstanceOf(OptimisticLockException.class);
        assertThat(stale.isPosted()).isFalse();
        assertThat(load(Delivery.class, id).isPosted()).isFalse();
        assertThat(activeStock(id)).isEmpty();

        posting.post(load(Delivery.class, id));
        assertThat(activeStock(id)).singleElement()
                .satisfies(m -> assertThat(m.quantity).isEqualByComparingTo("5"));
    }

    @Test
    void repostingContentThatIsNoLongerStoredIsRefusedAndKeepsTheMovements() {
        UUID id = posted(delivery("10")).getId();
        Delivery stale = load(Delivery.class, id);
        edit(id, "5");

        assertThatThrownBy(() -> posting.repost(stale)).isInstanceOf(OptimisticLockException.class);
        assertThat(activeStock(id)).singleElement()
                .satisfies(m -> assertThat(m.quantity).isEqualByComparingTo("10"));

        posting.repost(load(Delivery.class, id));
        assertThat(activeStock(id)).singleElement()
                .satisfies(m -> assertThat(m.quantity).isEqualByComparingTo("5"));
    }

    // --- one user at a time: nothing gets in the way

    @Test
    void oneInstanceCanBeSavedAndPostedRepeatedly() {
        Delivery document = save(delivery("10"));
        posting.post(document);
        document.lines.getFirst().quantity = new BigDecimal("7");
        document = save(document);
        posting.repost(document);
        document = save(document);
        posting.unpost(document);
        document.lines.getFirst().quantity = new BigDecimal("3");
        document = save(document);
        posting.post(document);

        assertThat(load(Delivery.class, document.getId()).isPosted()).isTrue();
        assertThat(activeStock(document.getId())).singleElement()
                .satisfies(m -> assertThat(m.quantity).isEqualByComparingTo("3"));
    }

    @Test
    void aVersionReadBeforePostingStaysValidForTheRestApi() {
        UUID id = save(delivery("10")).getId();
        DocumentDescriptor type = registry.getDocumentDescriptor(Delivery.class);
        Object version = commands.update(type, id, Map.of("number", "D-1"), admin).get("_version");

        commands.post(type, id, admin);
        commands.update(type, id, Map.of("number", "D-2", "version", version), admin);

        Delivery stored = load(Delivery.class, id);
        assertThat(stored.isPosted()).isTrue();
        assertThat(stored.getNumber()).isEqualTo("D-2");
        assertThat(activeStock(id)).hasSize(1);
    }

    // --- a chronological register keeps costs that follow from the document dates

    @Test
    void aRepostThatMovesADocumentLaterRestoresTheDocumentsItLeaves() {
        UUID moved = posted(costReceipt(1, "10", "100")).getId();
        UUID between = posted(costIssue(3, "4")).getId();
        UUID after = posted(costIssue(5, "5")).getId();
        posted(costReceipt(2, "10", "300"));
        assertThat(issuedAmount(between)).isEqualByComparingTo("80"); // 4 of 20 at 400

        CostReceipt receipt = load(CostReceipt.class, moved);
        receipt.setDate(LocalDateTime.of(2026, 1, 4, 10, 0));
        posting.repost(save(receipt));

        assertThat(issuedAmount(between)).as("only the receipt of day 2 precedes it").isEqualByComparingTo("120");
        assertThat(issuedAmount(after)).as("5 of 16 at 280").isEqualByComparingTo("87.50");
        assertThat(cost.verifyTotals()).isTrue();
    }

    @Test
    void aRepostThatMovesADocumentEarlierRestoresTheDocumentsItPasses() {
        posted(costReceipt(1, "10", "100"));
        UUID passed = posted(costIssue(3, "4")).getId();
        UUID moved = posted(costReceipt(4, "10", "300")).getId();
        assertThat(issuedAmount(passed)).isEqualByComparingTo("40");

        CostReceipt receipt = load(CostReceipt.class, moved);
        receipt.setDate(LocalDateTime.of(2026, 1, 2, 10, 0));
        posting.repost(save(receipt));

        assertThat(issuedAmount(passed)).isEqualByComparingTo("80");
    }

    @Test
    void unpostingAfterAnUnpostedDateChangeRestoresFromTheOldDate() {
        posted(costReceipt(1, "10", "100"));
        UUID moved = posted(costReceipt(2, "10", "300")).getId();
        UUID issue = posted(costIssue(3, "4")).getId();
        CostReceipt receipt = load(CostReceipt.class, moved);
        receipt.setDate(LocalDateTime.of(2026, 1, 5, 10, 0));
        save(receipt); // its movements still stand on day 2

        posting.unpost(load(CostReceipt.class, moved));

        assertThat(issuedAmount(issue)).isEqualByComparingTo("40");
    }

    /**
     * The unpost has looked for chronological movements and found none, the post commits, and only
     * then does the unpost claim the document. It must still restore the later documents.
     */
    @Test
    void anUnpostOvertakenByAPostRestoresLaterDocuments() {
        posted(costReceipt(1, "10", "100"));
        UUID issue = posted(costIssue(3, "4")).getId();
        UUID racing = save(costReceipt(2, "10", "300")).getId();
        CostReceipt draft = load(CostReceipt.class, racing);

        // Connection 1 looks for movements, connection 2 is the unposting transaction.
        beforeConnection(2, () -> {
            posting.post(load(CostReceipt.class, racing));
            assertThat(issuedAmount(issue)).isEqualByComparingTo("80");
        });
        posting.unpost(draft);

        assertThat(CONNECTION_HOOK.get()).as("the post ran in between").isNull();
        assertThat(load(CostReceipt.class, racing).isPosted()).isFalse();
        assertThat(issuedAmount(issue)).as("the receipt of day 2 is gone again").isEqualByComparingTo("40");
        assertThat(cost.verifyTotals()).isTrue();
    }

    // --- saving and reposting together

    @Test
    void aRefusedRepostKeepsTheStoredContentVersionAndMovements() {
        UUID id = posted(delivery("10")).getId();
        posted(delivery("-4"));
        Delivery changed = load(Delivery.class, id);
        Integer version = changed.getVersion();
        changed.warehouse = UUID.randomUUID();
        changed.lines.getFirst().quantity = new BigDecimal("12");
        PUBLISHED.clear();

        assertThatThrownBy(() -> posting.repost(changed, () -> save(changed)))
                .isInstanceOf(InsufficientBalanceException.class);

        Delivery stored = load(Delivery.class, id);
        assertThat(stored.warehouse).isEqualTo(warehouse);
        assertThat(stored.lines).singleElement()
                .satisfies(line -> assertThat(line.quantity).isEqualByComparingTo("10"));
        assertThat(stored.getVersion()).isEqualTo(version);
        assertThat(stored.isPosted()).isTrue();
        assertThat(activeStock(id)).singleElement().satisfies(m -> {
            assertThat(m.warehouse).isEqualTo(warehouse);
            assertThat(m.quantity).isEqualByComparingTo("10");
        });
        assertThat(PUBLISHED).isEmpty();

        // The same instance can be corrected and passed again.
        changed.warehouse = warehouse;
        posting.repost(changed, () -> save(changed));
        assertThat(load(Delivery.class, id).lines).singleElement()
                .satisfies(line -> assertThat(line.quantity).isEqualByComparingTo("12"));
        assertThat(activeStock(id)).singleElement()
                .satisfies(m -> assertThat(m.quantity).isEqualByComparingTo("12"));
        assertThat(PUBLISHED).filteredOn(DocumentPostedEvent.class::isInstance).hasSize(1);
        assertThat(stock.verifyTotals()).isTrue();
    }

    @Test
    void aRefusedChronologicalRepostKeepsTheStoredContentAndTheLaterCosts() {
        UUID id = posted(costReceipt(1, "10", "100")).getId();
        UUID issue = posted(costIssue(2, "6")).getId();
        posted(costReceipt(3, "50", "500"));
        CostReceipt changed = load(CostReceipt.class, id);
        changed.quantity = new BigDecimal("4");
        changed.amount = new BigDecimal("80");

        assertThatThrownBy(() -> posting.repost(changed, () -> save(changed)))
                .isInstanceOf(InsufficientBalanceException.class);

        assertThat(load(CostReceipt.class, id).quantity).isEqualByComparingTo("10");
        assertThat(issuedAmount(issue)).isEqualByComparingTo("60");

        changed.quantity = new BigDecimal("8");
        posting.repost(changed, () -> save(changed));
        assertThat(load(CostReceipt.class, id).quantity).isEqualByComparingTo("8");
        assertThat(issuedAmount(issue)).as("6 of 8 at 80").isEqualByComparingTo("60");
        assertThat(cost.verifyTotals()).isTrue();
    }

    /** Its old movements are in no chronological register, so the need for a restoration shows only later. */
    @Test
    void aRepostThatStartsToMoveAChronologicalRegisterRestoresIt() {
        posted(costReceipt(1, "10", "100"));
        UUID issue = posted(costIssue(3, "4")).getId();
        CostReceipt empty = costReceipt(2, "10", "300");
        empty.skipped = true;
        UUID id = posted(empty).getId();
        assertThat(issuedAmount(issue)).isEqualByComparingTo("40");

        CostReceipt changed = load(CostReceipt.class, id);
        changed.skipped = false;
        int[] saves = {0};
        PUBLISHED.clear();
        posting.repost(changed, () -> {
            saves[0]++;
            save(changed);
        });

        assertThat(saves[0]).as("once more, serializable").isEqualTo(2);
        assertThat(PUBLISHED).filteredOn(event -> event instanceof DocumentPostedEvent posted
                && posted.document().getId().equals(id)).hasSize(1);
        assertThat(load(CostReceipt.class, id).skipped).isFalse();
        assertThat(issuedAmount(issue)).isEqualByComparingTo("80");
    }

    @Test
    void savingAndRepostingRepeatsBothAfterASerializationFailure() {
        UUID id = posted(costReceipt(1, "10", "100")).getId();
        CostReceipt changed = load(CostReceipt.class, id);
        changed.amount = new BigDecimal("200");
        int[] saves = {0};

        posting.repost(changed, () -> {
            save(changed);
            // The snapshot is taken: a change of the same totals row by another caller now aborts this attempt.
            if (++saves[0] == 1) CompletableFuture.runAsync(() -> posted(costReceipt(2, "10", "300"))).join();
        });

        assertThat(saves[0]).isEqualTo(2);
        CostReceipt stored = load(CostReceipt.class, id);
        assertThat(stored.amount).isEqualByComparingTo("200");
        assertThat(stored.getVersion()).as("one save").isEqualTo(changed.getVersion());
        assertThat(issuedAmount(id)).isEqualByComparingTo("200");
        assertThat(cost.verifyTotals()).isTrue();
    }

    @Test
    void savingAndRepostingAStaleInstanceOrADraftOrInsideATransactionIsRefused() {
        UUID id = posted(delivery("10")).getId();
        Delivery stale = load(Delivery.class, id);
        edit(id, "5");
        assertThatThrownBy(() -> posting.repost(stale, () -> save(stale)))
                .isInstanceOf(OptimisticLockingFailureException.class);

        Delivery draft = save(delivery("3"));
        draft.lines.getFirst().quantity = new BigDecimal("4");
        assertThatThrownBy(() -> posting.repost(draft, () -> save(draft)))
                .isInstanceOf(DocumentStateException.class);
        assertThat(load(Delivery.class, draft.getId()).lines.getFirst().quantity).isEqualByComparingTo("3");

        Delivery current = load(Delivery.class, id);
        stack.store().inTransaction(() -> {
            assertThatThrownBy(() -> posting.repost(current, () -> save(current)))
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining("inside another transaction");
        });
        assertThat(activeStock(id)).singleElement()
                .satisfies(m -> assertThat(m.quantity).isEqualByComparingTo("10"));
    }

    @Test
    @Timeout(20)
    void savingAndRepostingOnACallersJdbiHandleIsRefusedBeforeTheSave() {
        UUID id = posted(delivery("10")).getId();
        Delivery changed = load(Delivery.class, id);
        changed.lines.getFirst().quantity = new BigDecimal("12");
        int[] saves = {0};
        Runnable repost = () -> posting.repost(changed, () -> {
            saves[0]++;
            save(changed);
        });

        stack.jdbi().useTransaction(handle -> assertThatThrownBy(repost::run)
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("open Jdbi handle"));
        stack.jdbi().useHandle(handle -> {
            handle.execute("SELECT 1");
            assertThatThrownBy(repost::run)
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining("open Jdbi handle");
        });

        assertThat(saves[0]).isZero();
        repost.run();
        assertThat(activeStock(id)).singleElement()
                .satisfies(m -> assertThat(m.quantity).isEqualByComparingTo("12"));
    }

    @Test
    void savingAndRepostingPostsTheTypeItWasGivenWhenAnotherOneHasTheSameId() {
        UUID id = UUID.randomUUID();
        for (DocumentObject document : List.of(delivery("10"), costReceipt(1, "10", "100"))) {
            document.setId(id);
            save(document);
        }
        posting.post(load(Delivery.class, id));
        CostReceipt changed = load(CostReceipt.class, id);
        assertThatThrownBy(() -> posting.repost(changed, () -> save(changed)))
                .as("the receipt is a draft, only the delivery is posted").isInstanceOf(DocumentStateException.class);

        Delivery delivery = load(Delivery.class, id);
        delivery.lines.getFirst().quantity = new BigDecimal("12");
        posting.repost(delivery, () -> save(delivery));
        assertThat(activeStock(id)).singleElement()
                .satisfies(m -> assertThat(m.quantity).isEqualByComparingTo("12"));
        assertThat(load(CostReceipt.class, id).isPosted()).isFalse();
    }

    @Test
    void savingAndRepostingComputesTheMovementsFromTheStoredValues() {
        posted(costReceipt(1, "10", "1000"));
        UUID id = posted(costIssue(2, "2")).getId();
        CostIssue changed = load(CostIssue.class, id);
        changed.quantity = new BigDecimal("1.0004");

        posting.repost(changed, () -> save(changed));

        assertThat(load(CostIssue.class, id).quantity).isEqualByComparingTo("1.000");
        assertThat(issuedAmount(id)).isEqualByComparingTo("100.00");
    }

    @Test
    void aListenerThatFailsAfterTheCommitDoesNotUndoOrRepeatASavedRepost() {
        UUID id = posted(delivery("10")).getId();
        Delivery changed = load(Delivery.class, id);
        int version = changed.getVersion();
        changed.lines.getFirst().quantity = new BigDecimal("12");
        PUBLISHED.clear();
        onSaved = event -> {
            if (event instanceof su.onno.events.EntityChangedEvent) {
                throw new IllegalStateException("listener", new SQLException("aborted", "40001"));
            }
        };

        posting.repost(changed, () -> save(changed));

        assertThat(changed.getVersion()).isEqualTo(version + 1);
        assertThat(load(Delivery.class, id).getVersion()).isEqualTo(version + 1);
        assertThat(PUBLISHED).filteredOn(DocumentPostedEvent.class::isInstance).hasSize(1);
        assertThat(activeStock(id)).singleElement()
                .satisfies(m -> assertThat(m.quantity).isEqualByComparingTo("12"));
    }

    @Test
    void theCommandServiceSavesAndRepostsTogether() {
        DocumentDescriptor type = registry.getDocumentDescriptor(Delivery.class);
        UUID id = posted(delivery("10")).getId();
        posted(delivery("-4"));

        assertThatThrownBy(() -> commands.updateAndRepost(type, id,
                Map.of("number", "D-9", "warehouse", UUID.randomUUID().toString()), admin))
                .isInstanceOf(InsufficientBalanceException.class);
        assertThat(load(Delivery.class, id).getNumber()).isNotEqualTo("D-9");
        assertThat(load(Delivery.class, id).warehouse).isEqualTo(warehouse);

        // What the caller stores along with it belongs to the same transaction.
        assertThatThrownBy(() -> commands.updateAndRepost(type, id, Map.of("number", "D-9"), admin, write -> () -> {
            write.get();
            throw new IllegalArgumentException("relation refused");
        })).hasMessage("relation refused");
        assertThat(load(Delivery.class, id).getNumber()).isNotEqualTo("D-9");

        assertThat(commands.updateAndRepost(type, id, Map.of("number", "D-9"), admin)).containsEntry("_number", "D-9");
        assertThat(load(Delivery.class, id).getNumber()).isEqualTo("D-9");

        UUID draft = save(delivery("1")).getId();
        assertThatThrownBy(() -> commands.updateAndRepost(type, draft, Map.of("number", "D-10"), admin))
                .isInstanceOf(DocumentStateException.class);
    }

    // --- helpers

    private <T extends DocumentObject> T save(T document) {
        return stack.store().inTransaction(() -> stack.store().save(document));
    }

    private <T extends DocumentObject> T load(Class<T> type, UUID id) {
        return stack.store().find(type, id);
    }

    private <T extends DocumentObject> T posted(T document) {
        T saved = save(document);
        posting.post(saved);
        return saved;
    }

    private void edit(UUID id, String quantity) {
        Delivery current = load(Delivery.class, id);
        current.lines.getFirst().quantity = new BigDecimal(quantity);
        save(current);
    }

    private Delivery delivery(String quantity) {
        Delivery document = new Delivery();
        document.setDate(LocalDateTime.of(2026, 1, 1, 10, 0));
        DeliveryLine line = new DeliveryLine();
        line.product = product;
        line.quantity = new BigDecimal(quantity);
        document.lines.add(line);
        document.warehouse = warehouse;
        return document;
    }

    private CostReceipt costReceipt(int day, String quantity, String amount) {
        CostReceipt document = new CostReceipt();
        document.setDate(LocalDateTime.of(2026, 1, day, 10, 0));
        document.product = product;
        document.quantity = new BigDecimal(quantity);
        document.amount = new BigDecimal(amount);
        return document;
    }

    private CostIssue costIssue(int day, String quantity) {
        CostIssue document = new CostIssue();
        document.setDate(LocalDateTime.of(2026, 1, day, 10, 0));
        document.product = product;
        document.quantity = new BigDecimal(quantity);
        return document;
    }

    private List<Stock> activeStock(UUID document) {
        return stock.getRecordsByDocument(document).stream().filter(AccumulationRecord::isActive).toList();
    }

    private BigDecimal issuedAmount(UUID document) {
        return cost.getRecordsByDocument(document).stream().filter(AccumulationRecord::isActive)
                .map(movement -> Objects.requireNonNull(movement.amount))
                .reduce((a, b) -> { throw new AssertionError("more than one active movement"); })
                .orElseThrow();
    }

    /** Starts posting a chronological receipt and returns once it holds the document's row lock. */
    private CompletableFuture<Void> startPausedPost(UUID receipt) throws InterruptedException {
        CostReceipt document = load(CostReceipt.class, receipt);
        pause = new Pause(receipt);
        CompletableFuture<Void> post = CompletableFuture.runAsync(() -> posting.post(document));
        assertThat(pause.reached.await(30, TimeUnit.SECONDS)).as("the post reached its transaction").isTrue();
        return post;
    }

    private void awaitLockWait() throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(30);
        while (stack.jdbi().withHandle(h -> h.createQuery("SELECT COUNT(*) FROM pg_stat_activity"
                + " WHERE datname = current_database() AND wait_event_type = 'Lock'").mapTo(Integer.class).one()) == 0) {
            assertThat(System.nanoTime()).as("the other caller waits for the row lock").isLessThan(deadline);
            Thread.sleep(10);
        }
    }
}
