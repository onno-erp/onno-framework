package su.onno.posting;

import su.onno.posting.SequenceKeyModel.Content;
import su.onno.posting.SequenceKeyModel.Kind;
import su.onno.posting.SequenceKeyModel.Ledger;

import net.jqwik.api.Arbitraries;
import net.jqwik.api.Arbitrary;
import net.jqwik.api.Combinators;
import net.jqwik.api.ForAll;
import net.jqwik.api.Label;
import net.jqwik.api.Property;
import net.jqwik.api.Provide;
import net.jqwik.api.Tag;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Replaying only the documents a change can reach ends exactly where replaying every later document
 * does: the same refusals, movements and totals after every operation.
 */
@Tag("property")
class SequenceKeyProperties {

    /** Posts or reposts {@code content} in {@code slot}, or unposts the slot when it is null. */
    record Operation(int slot, Content content, int day) {
        Operation(int slot, Content content) {
            this(slot, content, slot);
        }
    }

    private static final Ledger SCOPED = new Ledger(PostingHarness.h2(), true);
    private static final Ledger FULL = new Ledger(PostingHarness.h2(), false);

    @Property(tries = 60)
    @Label("Sequence key: scoped replay == full replay, for posts, reposts and unposts in any order")
    void scopedReplayEqualsFullReplay(@ForAll("operations") List<Operation> operations) {
        SCOPED.clear();
        FULL.clear();
        compare(SCOPED, FULL, operations);
    }

    @Property(tries = 60)
    @Label("Sequence key: scoped replay == full replay when reposts also move documents to other dates")
    void scopedReplayEqualsFullReplayWhenDatesMove(@ForAll("movingOperations") List<Operation> operations) {
        SCOPED.clear();
        FULL.clear();
        compare(SCOPED, FULL, operations);
    }

    static void compare(Ledger scoped, Ledger full, List<Operation> operations) {
        for (int i = 0; i < operations.size(); i++) {
            Operation next = operations.get(i);
            String outcome = next.content() == null ? scoped.unpost(next.slot()) : scoped.post(next.slot(), next.content(), next.day());
            String expected = next.content() == null ? full.unpost(next.slot()) : full.post(next.slot(), next.content(), next.day());
            assertThat(outcome).as("outcome of operation %d of %s", i, operations).isEqualTo(expected);
            assertThat(scoped.state()).as("state after operation %d of %s", i, operations).isEqualTo(full.state());
        }
    }

    @Provide
    static Arbitrary<List<Operation>> operations() {
        return operation().list().ofMinSize(3).ofMaxSize(25);
    }

    @Provide
    static Arbitrary<List<Operation>> movingOperations() {
        return Combinators.combine(operation(), Arbitraries.integers().between(0, 11))
                .as((operation, day) -> new Operation(operation.slot(), operation.content(), day))
                .list().ofMinSize(3).ofMaxSize(25);
    }

    private static Arbitrary<Operation> operation() {
        Arbitrary<Kind> kinds = Arbitraries.of(Kind.RECEIPT, Kind.RECEIPT, Kind.ISSUE, Kind.ASSEMBLY,
                Kind.ISSUE_OF_TWO, Kind.SUBSTITUTION);
        Arbitrary<Integer> products = Arbitraries.integers().between(1, 4);
        Arbitrary<Content> contents = Combinators.combine(kinds, products, products,
                        Arbitraries.integers().between(1, 5), Arbitraries.integers().between(100, 9999))
                .as((kind, product, other, quantity, cents) -> new Content(kind, product, other,
                        kind == Kind.RECEIPT ? quantity * 5 : quantity, cents));
        return Combinators.combine(Arbitraries.integers().between(0, 11), contents.injectNull(0.15))
                .as((slot, content) -> new Operation(slot, content));
    }
}
