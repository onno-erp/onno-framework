package su.onno.posting;

import su.onno.error.FrameworkException;
import su.onno.error.InsufficientBalanceException;
import su.onno.posting.SequenceKeyModel.Content;
import su.onno.posting.SequenceKeyModel.Kind;
import su.onno.posting.SequenceKeyModel.Ledger;
import su.onno.posting.SequenceKeyProperties.Operation;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import java.util.ArrayList;
import java.util.List;
import java.util.Random;

import static org.assertj.core.api.Assertions.assertThat;

/** Restoration by sequence key on PostgreSQL: which documents it replays and what it refuses. */
class SequenceKeyPostgresIT {

    private PostgresTestDatabase database;
    private Ledger ledger;

    @BeforeEach
    void setUp() {
        database = new PostgresTestDatabase();
        ledger = new Ledger(database.jdbi, true);
    }

    @AfterEach
    void tearDown() {
        if (database != null) database.close();
    }

    @Test
    void scopedReplayEqualsFullReplay() {
        try (PostgresTestDatabase other = new PostgresTestDatabase()) {
            Random random = new Random(7);
            Kind[] kinds = {Kind.RECEIPT, Kind.RECEIPT, Kind.ISSUE, Kind.ASSEMBLY, Kind.ISSUE_OF_TWO, Kind.SUBSTITUTION};
            List<Operation> operations = new ArrayList<>();
            for (int i = 0; i < 80; i++) {
                Kind kind = kinds[random.nextInt(kinds.length)];
                operations.add(new Operation(random.nextInt(20), random.nextInt(7) == 0 ? null
                        : new Content(kind, 1 + random.nextInt(4), 1 + random.nextInt(4),
                        (1 + random.nextInt(5)) * (kind == Kind.RECEIPT ? 5 : 1), 100 + random.nextInt(9900))));
            }
            SequenceKeyProperties.compare(ledger, new Ledger(other.jdbi, false), operations);
        }
    }

    @Test
    void onlyDocumentsTheChangeReachesAreReplayed() {
        post(1, Kind.RECEIPT, 1, 0, 100);
        post(2, Kind.RECEIPT, 2, 0, 100);
        post(3, Kind.ISSUE, 2, 0, 1);     // product 2, before the assembly: not reached
        post(4, Kind.ASSEMBLY, 1, 2, 10); // carries the cost of product 1 into product 2
        post(5, Kind.ISSUE, 2, 0, 1);
        post(6, Kind.RECEIPT, 3, 0, 5);
        post(7, Kind.ISSUE, 3, 0, 1);
        ledger.harness.loaded.clear();

        post(0, Kind.RECEIPT, 1, 0, 50);
        assertThat(ledger.harness.loaded).containsExactlyInAnyOrder(ledger.id(1), ledger.id(4), ledger.id(5));

        ledger.harness.loaded.clear();
        post(8, Kind.RECEIPT, 4, 0, 50);
        ledger.unpost(7);
        assertThat(ledger.harness.loaded).isEmpty();
    }

    @Test
    void aDocumentThatChoosesAnotherProductDuringReplayTakesItsLaterDocumentsAlong() {
        post(1, Kind.RECEIPT, 1, 0, 10);
        post(2, Kind.RECEIPT, 2, 0, 10);
        post(4, Kind.SUBSTITUTION, 1, 2, 8); // takes product 1
        post(5, Kind.ISSUE, 2, 0, 2);
        ledger.harness.loaded.clear();

        post(1, Kind.RECEIPT, 1, 0, 5); // too little of product 1, so slot 4 now takes product 2

        assertThat(ledger.harness.loaded).containsExactly(ledger.id(4), ledger.id(5));
    }

    @Test
    void aDocumentThatLeavesAProductDuringReplayStillAffectsItsLaterDocuments() {
        try (PostgresTestDatabase other = new PostgresTestDatabase()) {
            Ledger full = new Ledger(other.jdbi, false);
            List<Operation> operations = List.of(
                    new Operation(1, new Content(Kind.RECEIPT, 1, 0, 5, 1000)),
                    new Operation(2, new Content(Kind.RECEIPT, 2, 0, 10, 10_000)),
                    new Operation(3, new Content(Kind.SUBSTITUTION, 1, 2, 8, 0)), // 5 is too few: takes product 2
                    new Operation(4, new Content(Kind.RECEIPT, 2, 0, 10, 30_000)),
                    new Operation(5, new Content(Kind.ISSUE, 2, 0, 2, 0)),
                    // Now product 1 suffices; without slot 3 the average cost of product 2 is another one.
                    new Operation(1, new Content(Kind.RECEIPT, 1, 0, 9, 1000)));
            SequenceKeyProperties.compare(ledger, full, operations);
            assertThat(ledger.state().toString()).contains("_document_ref=" + ledger.id(5)).contains("amount=40,");
        }
    }

    @ParameterizedTest
    @EnumSource(names = {"UNFILTERED_READ", "SILENT_READ", "FOREIGN_READ"})
    void postingRejectsAReadThatBreaksThePromise(Kind kind) {
        assertThat(ledger.post(1, new Content(kind, 1, 2, 5, 0))).isEqualTo(FrameworkException.class.getSimpleName());
        assertThat(ledger.state()).isEmpty();
    }

    @Test
    void aSharedBalanceOfAnotherRegisterIsStillProtected() {
        post(1, Kind.STOCK_IN, 1, 0, 5);
        post(2, Kind.STOCK_OUT, 2, 0, 5); // same shelf, another product: not replayed
        List<String> before = ledger.state();

        assertThat(ledger.unpost(1)).isEqualTo(InsufficientBalanceException.class.getSimpleName());
        assertThat(ledger.state()).isEqualTo(before);
    }

    private void post(int slot, Kind kind, int product, int other, int quantity) {
        assertThat(ledger.post(slot, new Content(kind, product, other, quantity, 1000))).isEqualTo("ok");
    }
}
