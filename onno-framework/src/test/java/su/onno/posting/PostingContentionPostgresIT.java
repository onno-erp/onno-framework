package su.onno.posting;

import su.onno.annotations.AccumulationRegister;
import su.onno.annotations.Dimension;
import su.onno.annotations.Document;
import su.onno.annotations.DomainEvent;
import su.onno.annotations.EventTiming;
import su.onno.annotations.Resource;
import su.onno.error.InsufficientBalanceException;
import su.onno.fixtures.TestCostIssue;
import su.onno.fixtures.TestCostReceipt;
import su.onno.fixtures.TestCostRegister;
import su.onno.lifecycle.AfterPostHandler;
import su.onno.lifecycle.BeforePostHandler;
import su.onno.lifecycle.BeforeUnpostHandler;
import su.onno.lifecycle.Postable;
import su.onno.model.AccumulationRecord;
import su.onno.model.AccumulationType;
import su.onno.model.DocumentObject;

import lombok.Getter;
import lombok.Setter;
import org.jdbi.v3.core.Handle;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;

import java.math.BigDecimal;
import java.sql.SQLException;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Queue;
import java.util.Random;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowable;

/**
 * Concurrent posting on a real PostgreSQL; H2 locks differently and proves nothing here. The
 * lock-order tests disable retrying, so one deadlock fails them.
 */
@Timeout(value = 60, unit = TimeUnit.SECONDS)
class PostingContentionPostgresIT {

    private static final PostingRetryPolicy NO_RETRY = PostingRetryPolicy.ofAttempts(1);

    @AccumulationRegister(name = "ContentionStock", type = AccumulationType.BALANCE)
    @Getter
    @Setter
    public static class Stock extends AccumulationRecord {
        @Dimension
        private UUID product;
        @Dimension
        private Integer place;
        @Resource(precision = 15, scale = 3)
        private BigDecimal quantity;
    }

    @AccumulationRegister(name = "ContentionMoney", type = AccumulationType.BALANCE, allowNegative = true)
    @Getter
    @Setter
    public static class Money extends AccumulationRecord {
        @Dimension
        private UUID product;
        @Resource(precision = 15, scale = 2)
        private BigDecimal amount;
    }

    record Line(UUID product, int from, int to, int quantity) {}

    /** Moves each line from one place to another, and money by product before or after the stock. */
    @Document(name = "ContentionTransfers")
    @DomainEvent(name = "Transferred", when = EventTiming.AFTER_POST)
    public static class Transfer extends DocumentObject
            implements Postable, BeforePostHandler, AfterPostHandler, BeforeUnpostHandler {
        List<Line> lines = new ArrayList<>();
        boolean moneyFirst;
        /** Appended to by handlePosting: grows only if a repeated run sees what an earlier one left. */
        final List<String> computed = new ArrayList<>();
        int total;
        static final ThreadLocal<int[]> CALLS = ThreadLocal.withInitial(() -> new int[4]);

        @Override
        public void beforePost() {
            CALLS.get()[0]++;
        }

        @Override
        public void handlePosting(PostingContext context) {
            CALLS.get()[1]++;
            if (moneyFirst) money(context);
            var stock = context.movements(Stock.class);
            for (Line line : lines) {
                computed.add(line.product().toString());
                total += line.quantity();
                stock.addExpense(r -> fill(r, line, line.from()));
                stock.addReceipt(r -> fill(r, line, line.to()));
            }
            if (!moneyFirst) money(context);
        }

        private void money(PostingContext context) {
            for (Line line : lines) {
                context.movements(Money.class).addReceipt(r -> {
                    r.setProduct(line.product());
                    r.setAmount(BigDecimal.ONE);
                });
            }
        }

        private static void fill(Stock row, Line line, int place) {
            row.setProduct(line.product());
            row.setPlace(place);
            row.setQuantity(BigDecimal.valueOf(line.quantity()));
        }

        @Override
        public void afterPost() {
            CALLS.get()[2]++;
        }

        @Override
        public void beforeUnpost() {
            CALLS.get()[3]++;
        }
    }

    private PostgresTestDatabase database;
    private PostingHarness harness;
    private final Queue<Object> events = new ConcurrentLinkedQueue<>();
    private final List<UUID> products = new ArrayList<>();
    private int number;

    @BeforeEach
    void setUp() {
        database = new PostgresTestDatabase();
        harness = new PostingHarness(database.jdbi,
                List.of(Transfer.class, TestCostReceipt.class, TestCostIssue.class),
                List.of(Stock.class, Money.class, TestCostRegister.class), true, events::add);
        Transfer.CALLS.remove();
        for (int i = 0; i < 6; i++) products.add(new UUID(0, 100 + i));
        database.jdbi.useHandle(handle -> {
            for (UUID product : products) {
                for (int place = 0; place < 3; place++) {
                    handle.execute("INSERT INTO register_contention_stock_totals (product, place, quantity)"
                            + " VALUES (?, ?, 1000000)", product, place);
                }
            }
        });
    }

    @AfterEach
    void tearDown() {
        if (database != null) database.close();
    }

    @Test
    void documentsListingTheSameProductsInAnyOrderDoNotDeadlock() throws Exception {
        harness.engine.setRetryPolicy(NO_RETRY);
        inParallel(4, worker -> {
            Random random = new Random(worker);
            for (int i = 0; i < 12; i++) harness.engine.post(transfer(random, 0, 1));
        });
        assertTotalsMatchMovements(4 * 12);
    }

    @Test
    void oppositeTransfersAndRepostsAndUnpostsDoNotDeadlock() throws Exception {
        harness.engine.setRetryPolicy(NO_RETRY);
        inParallel(4, worker -> {
            Random random = new Random(100 + worker);
            for (int i = 0; i < 8; i++) {
                boolean there = random.nextBoolean();
                Transfer document = transfer(random, there ? 0 : 1, there ? 1 : 0);
                harness.engine.post(document);
                // A repost locks the rows it leaves and the rows it moves to.
                document.lines = lines(random, 2, there ? 1 : 0);
                harness.engine.repost(document);
                if (i % 2 == 0) harness.engine.unpost(document);
            }
        });
        assertTotalsMatchMovements(4 * 4);
    }

    @Test
    void concurrentChronologicalPostingSucceeds() throws Exception {
        // SERIALIZABLE transactions fail each other even on unrelated products; the engine repeats them.
        harness.engine.setRetryPolicy(PostingRetryPolicy.ofAttempts(30));
        LocalDateTime date = LocalDateTime.of(2026, 1, 1, 10, 0);
        inParallel(4, worker -> {
            for (int i = 0; i < 8; i++) {
                TestCostReceipt receipt = new TestCostReceipt();
                describe(receipt, date);
                receipt.setProduct(products.get(worker));
                receipt.setQuantity(BigDecimal.ONE);
                receipt.setAmount(BigDecimal.TEN);
                harness.insert(receipt);
                harness.engine.post(receipt);
            }
        });
        assertThat(harness.cost.verifyTotals()).isTrue();
        assertThat(harness.cost.getBalanceTyped(null)).hasSize(4)
                .allSatisfy(row -> assertThat(row.getQuantity()).isEqualByComparingTo("8"));
    }

    @Test
    void aDeadlockIsRepeatedFromTheStartAndReportedOnce() throws Exception {
        Transfer document = transfer(List.of(new Line(products.get(0), 0, 1, 5), new Line(products.get(1), 0, 1, 5)));

        loseADeadlock(document, () -> harness.engine.post(document));

        int[] calls = Transfer.CALLS.get();
        assertThat(calls).as("beforePost, handlePosting, afterPost").startsWith(1, 2, 1);
        assertThat(document.computed).as("document state of the failed attempt is undone").hasSize(2);
        assertThat(document.total).isEqualTo(10);
        assertThat(document.isPosted()).isTrue();
        assertThat(count("onno_outbox", "TRUE")).isEqualTo(1);
        assertThat(count("register_contention_stock", "_active")).isEqualTo(4);
        assertThat(count("register_contention_stock", "NOT _active")).isZero();
        assertThat(events).filteredOn(DocumentPostedEvent.class::isInstance).hasSize(1);
        assertThat(events).as("posted, two change notifications").hasSize(3);

        events.clear();
        loseADeadlock(document, () -> harness.engine.unpost(document));
        assertThat(calls[3]).as("beforeUnpost").isEqualTo(1);
        assertThat(events).filteredOn(DocumentUnpostedEvent.class::isInstance).hasSize(1);
        assertThat(count("register_contention_stock", "_active")).isZero();
    }

    @Test
    void nothingIsRepeatedInsideTheCallersTransaction() {
        Transfer document = transfer(List.of(new Line(products.get(0), 0, 1, 5), new Line(products.get(1), 0, 1, 5)));

        Throwable failure = catchThrowable(() -> loseADeadlock(document,
                () -> database.jdbi.useTransaction(handle -> harness.engine.post(document))));

        assertThat(PostingEngine.isConcurrencyAbort(failure)).as("%s", failure).isTrue();
        assertThat(Transfer.CALLS.get()).as("beforePost, handlePosting, afterPost").startsWith(1, 1, 0);
        assertThat(events).isEmpty();
        assertThat(harness.isPosted(document)).isFalse();
    }

    @Test
    void aRefusalIsNotRepeated() {
        Transfer document = transfer(List.of(new Line(products.get(0), 0, 1, 2_000_000)));

        assertThatThrownBy(() -> harness.engine.post(document)).isInstanceOf(InsufficientBalanceException.class);

        assertThat(Transfer.CALLS.get()).startsWith(1, 1, 0);
        assertThat(events).isEmpty();
        assertThat(harness.isPosted(document)).isFalse();
    }

    /**
     * Runs {@code operation} so that its first attempt deadlocks with another transaction and is the
     * one PostgreSQL aborts: the other waits ten times longer before it looks for a deadlock.
     */
    private void loseADeadlock(Transfer document, Runnable operation) throws Exception {
        UUID first = document.lines.get(0).product();
        UUID second = document.lines.get(1).product();
        try (Handle other = database.jdbi.open(); var executor = Executors.newSingleThreadExecutor()) {
            other.begin();
            other.execute("SET LOCAL deadlock_timeout = '10s'");
            lock(other, second);
            int pid = other.createQuery("SELECT pg_backend_pid()").mapTo(Integer.class).one();
            Future<?> crossing = executor.submit(() -> {
                awaitBlockedBy(pid);
                lock(other, first); // held by the operation, which waits for `second`
                other.commit();
                return null;
            });
            operation.run();
            crossing.get(20, TimeUnit.SECONDS);
        }
    }

    private static void lock(Handle handle, UUID product) {
        handle.execute("UPDATE register_contention_stock_totals SET quantity = quantity WHERE product = ?", product);
    }

    private void awaitBlockedBy(int pid) throws InterruptedException {
        for (int i = 0; i < 1000; i++) {
            boolean blocked = database.jdbi.withHandle(handle -> handle.createQuery(
                            "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE :pid = ANY (pg_blocking_pids(pid)))")
                    .bind("pid", pid).mapTo(Boolean.class).one());
            if (blocked) return;
            Thread.sleep(5);
        }
        throw new AssertionError("nothing waited for the other transaction");
    }

    private interface Work {
        void run(int worker) throws Exception;
    }

    private void inParallel(int workers, Work work) throws Exception {
        try (var executor = Executors.newFixedThreadPool(workers)) {
            List<Callable<Void>> tasks = new ArrayList<>();
            for (int worker = 0; worker < workers; worker++) {
                int id = worker;
                tasks.add(() -> {
                    work.run(id);
                    return null;
                });
            }
            for (Future<Void> done : executor.invokeAll(tasks)) done.get();
        }
    }

    private Transfer transfer(Random random, int from, int to) {
        Transfer document = transfer(lines(random, from, to));
        document.moneyFirst = random.nextBoolean();
        return document;
    }

    private List<Line> lines(Random random, int from, int to) {
        List<UUID> shuffled = new ArrayList<>(products);
        Collections.shuffle(shuffled, random);
        return shuffled.stream().limit(3).map(product -> new Line(product, from, to, 1)).toList();
    }

    private Transfer transfer(List<Line> lines) {
        Transfer document = new Transfer();
        describe(document, LocalDateTime.of(2026, 1, 1, 10, 0));
        document.lines = lines;
        harness.insert(document);
        return document;
    }

    private synchronized void describe(DocumentObject document, LocalDateTime date) {
        document.setId(UUID.randomUUID());
        document.setNumber("N-" + ++number);
        document.setDate(date);
    }

    private int count(String table, String where) {
        return database.jdbi.withHandle(handle -> handle.createQuery(
                "SELECT COUNT(*) FROM " + table + " WHERE " + where).mapTo(Integer.class).one());
    }

    /** Transfers keep the stock of a product constant; every posted document moved three lines. */
    private void assertTotalsMatchMovements(int posted) {
        assertThat(count("register_contention_stock", "_active")).isEqualTo(posted * 6);
        List<Map<String, Object>> wrong = database.jdbi.withHandle(handle -> handle.createQuery("""
                SELECT t.product, t.place, t.quantity FROM register_contention_stock_totals t
                LEFT JOIN register_contention_stock m
                       ON m.product = t.product AND m.place = t.place AND m._active
                GROUP BY t.product, t.place, t.quantity
                HAVING t.quantity <> 1000000 + COALESCE(SUM(
                       CASE m._movement_type WHEN 'RECEIPT' THEN m.quantity ELSE -m.quantity END), 0)
                """).mapToMap().list());
        assertThat(wrong).isEmpty();
        assertThat(count("onno_outbox", "TRUE")).isGreaterThanOrEqualTo(posted);
    }

    @Test
    void repeatingIsBounded() {
        harness.engine.setRetryPolicy(new PostingRetryPolicy(3, Duration.ZERO, Duration.ZERO));
        int[] runs = {0};
        Transfer document = new Transfer() {
            @Override
            public void handlePosting(PostingContext context) {
                runs[0]++;
                throw new IllegalStateException(new SQLException("could not serialize access", "40001"));
            }
        };
        assertThatThrownBy(() -> harness.engine.post(document)).isInstanceOf(IllegalStateException.class);
        assertThat(runs[0]).isEqualTo(3);
    }
}
