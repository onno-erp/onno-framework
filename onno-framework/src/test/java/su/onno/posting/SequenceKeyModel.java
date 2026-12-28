package su.onno.posting;

import su.onno.annotations.AccumulationRegister;
import su.onno.annotations.Dimension;
import su.onno.annotations.Document;
import su.onno.annotations.Resource;
import su.onno.lifecycle.Postable;
import su.onno.metadata.AccumulationRegisterDescriptor;
import su.onno.model.AccumulationRecord;
import su.onno.model.AccumulationType;
import su.onno.model.DocumentObject;
import su.onno.model.PostingOrder;

import lombok.Getter;
import lombok.Setter;
import org.jdbi.v3.core.Jdbi;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;

/**
 * Moving-average cost by product in a register with a sequence key, and the documents that make
 * following it hard: ones that carry cost from one product to another, move several products, or
 * choose the product from a balance.
 */
final class SequenceKeyModel {

    static final LocalDateTime START = LocalDateTime.of(2026, 1, 1, 10, 0);

    @AccumulationRegister(name = "SequencedCost", type = AccumulationType.BALANCE,
            postingOrder = PostingOrder.CHRONOLOGICAL)
    @Getter
    @Setter
    public static class Cost extends AccumulationRecord {
        @Dimension(sequenceKey = true)
        private UUID product;
        /** Not part of the key: one sequence has several totals rows. */
        @Dimension
        private Integer place;
        @Resource(precision = 15, scale = 3)
        private BigDecimal quantity;
        @Resource(precision = 15, scale = 2)
        private BigDecimal amount;
    }

    /** Moved along with the cost, in no particular order. */
    @AccumulationRegister(name = "SequencedStock", type = AccumulationType.BALANCE)
    @Getter
    @Setter
    public static class Stock extends AccumulationRecord {
        @Dimension
        private Integer shelf;
        @Resource(precision = 15, scale = 3)
        private BigDecimal quantity;
    }

    enum Kind { RECEIPT, ISSUE, ASSEMBLY, ISSUE_OF_TWO, SUBSTITUTION, STOCK_IN, STOCK_OUT, UNFILTERED_READ, SILENT_READ, FOREIGN_READ }

    /** What a document says; {@code other} is the second product where the kind has one. */
    record Content(Kind kind, int product, int other, int quantity, int cents) {}

    @Document(name = "SequencedDocuments")
    @Getter
    @Setter
    public static class Movement extends DocumentObject implements Postable {
        private Content content;

        @Override
        public void handlePosting(PostingContext context) {
            BigDecimal quantity = BigDecimal.valueOf(content.quantity());
            switch (content.kind()) {
                case RECEIPT -> receive(context, content.product(), quantity, BigDecimal.valueOf(content.cents(), 2));
                case ISSUE -> issue(context, content.product(), quantity);
                case ASSEMBLY -> receive(context, content.other(), quantity,
                        issue(context, content.product(), quantity));
                case ISSUE_OF_TWO -> {
                    issue(context, content.product(), quantity);
                    if (content.other() != content.product()) issue(context, content.other(), quantity);
                }
                case SUBSTITUTION -> {
                    if (balance(context, content.product())[0].compareTo(quantity) >= 0) {
                        issue(context, content.product(), quantity);
                    } else {
                        // Having read the first product, the document stays part of its sequence.
                        move(context, content.product(), BigDecimal.ZERO, BigDecimal.ZERO);
                        issue(context, content.other(), quantity);
                    }
                }
                case STOCK_IN, STOCK_OUT -> {
                    receive(context, content.product(), BigDecimal.ONE, BigDecimal.ONE);
                    var stock = context.movements(Stock.class);
                    Stock row = content.kind() == Kind.STOCK_IN ? stock.addReceipt() : stock.addExpense();
                    row.setShelf(1);
                    row.setQuantity(quantity);
                }
                case UNFILTERED_READ -> {
                    context.movements(Cost.class).getBalance();
                    receive(context, content.product(), quantity, quantity);
                }
                case SILENT_READ -> {
                    balance(context, content.other());
                    receive(context, content.product(), quantity, quantity);
                }
                case FOREIGN_READ -> {
                    context.movements(Stock.class).getBalance(Map.of("shelf", 1));
                    receive(context, content.product(), quantity, quantity);
                }
            }
        }

        private static BigDecimal[] balance(PostingContext context, int product) {
            BigDecimal quantity = BigDecimal.ZERO;
            BigDecimal amount = BigDecimal.ZERO;
            for (Cost row : context.movements(Cost.class).getBalance(Map.of("product", productId(product)))) {
                quantity = quantity.add(row.getQuantity());
                amount = amount.add(row.getAmount());
            }
            return new BigDecimal[]{quantity, amount};
        }

        /** Takes the goods from the places in turn, at the average cost of the product. */
        private static BigDecimal issue(PostingContext context, int product, BigDecimal quantity) {
            BigDecimal[] balance = balance(context, product);
            if (balance[0].compareTo(quantity) < 0) throw new IllegalStateException("No stock of " + product);
            BigDecimal amount = balance[1].multiply(quantity).divide(balance[0], 2, RoundingMode.HALF_UP);
            context.movements(Cost.class).addExpense(row -> fill(row, product, quantity, amount));
            return amount;
        }

        private static void receive(PostingContext context, int product, BigDecimal quantity, BigDecimal amount) {
            context.movements(Cost.class).addReceipt(row -> fill(row, product, quantity, amount));
        }

        private static void move(PostingContext context, int product, BigDecimal quantity, BigDecimal amount) {
            receive(context, product, quantity, amount);
        }

        private static void fill(Cost row, int product, BigDecimal quantity, BigDecimal amount) {
            row.setProduct(productId(product));
            row.setPlace(product % 2);
            row.setQuantity(quantity);
            row.setAmount(amount);
        }
    }

    static UUID productId(int product) {
        return new UUID(0, product);
    }

    /** One database and the documents in its slots; each slot has its own date. */
    static final class Ledger {
        final PostingHarness harness;
        private final Map<Integer, Movement> slots = new TreeMap<>();

        /** @param sequenced false replays every later document, as without a sequence key */
        Ledger(Jdbi jdbi, boolean sequenced) {
            harness = new PostingHarness(jdbi, List.of(Movement.class), List.of(Cost.class, Stock.class), false, null,
                    register -> sequenced ? register : withoutKey(register));
        }

        private static AccumulationRegisterDescriptor withoutKey(AccumulationRegisterDescriptor register) {
            return new AccumulationRegisterDescriptor(register.logicalName(), register.displayTitle(),
                    register.tableName(), register.totalsTableName(), register.javaClass(),
                    register.accumulationType(), register.allowNegative(), register.postingOrder(),
                    register.context(), register.dimensions(), register.resources());
        }

        void clear() {
            slots.clear();
            harness.documents.clear();
            harness.jdbi.useHandle(handle -> List.of("document_sequenced_documents", "register_sequenced_cost",
                            "register_sequenced_cost_totals", "register_sequenced_stock", "register_sequenced_stock_totals")
                    .forEach(table -> handle.execute("DELETE FROM " + table)));
        }

        /** Posts the slot's document, or reposts it with new content when it is posted. */
        String post(int slot, Content content) {
            return post(slot, content, slot);
        }

        /** The same, on another day: a repost moves the document. Slots never share a timestamp. */
        String post(int slot, Content content, int day) {
            Movement document = slots.computeIfAbsent(slot, this::create);
            Content before = document.getContent();
            LocalDateTime dateBefore = document.getDate();
            document.setContent(content);
            setDate(document, START.plusDays(day).plusMinutes(day == slot ? 0 : slot + 1));
            return attempt(() -> {
                if (document.isPosted()) harness.engine.repost(document);
                else harness.engine.post(document);
            }, () -> {
                document.setContent(before);
                setDate(document, dateBefore);
            });
        }

        private void setDate(Movement document, LocalDateTime date) {
            document.setDate(date);
            harness.jdbi.useHandle(handle -> handle.createUpdate(
                            "UPDATE document_sequenced_documents SET _date = :date WHERE _id = :id")
                    .bind("date", date).bind("id", document.getId()).execute());
        }

        String unpost(int slot) {
            Movement document = slots.get(slot);
            if (document == null || !document.isPosted()) return "nothing to unpost";
            return attempt(() -> harness.engine.unpost(document), () -> { });
        }

        private static String attempt(Runnable operation, Runnable undo) {
            try {
                operation.run();
                return "ok";
            } catch (IllegalStateException | su.onno.error.OnnoException refused) {
                undo.run();
                return refused.getClass().getSimpleName();
            }
        }

        private Movement create(int slot) {
            Movement document = new Movement();
            document.setId(new UUID(1, slot));
            document.setNumber("S-" + slot);
            document.setDate(START.plusDays(slot));
            harness.insert(document);
            return document;
        }

        UUID id(int slot) {
            return new UUID(1, slot);
        }

        /** Active movements by document, and the totals. */
        List<String> state() {
            List<String> state = new ArrayList<>();
            for (String register : List.of("register_sequenced_cost", "register_sequenced_stock")) {
                harness.jdbi.useHandle(handle -> {
                    handle.createQuery("SELECT * FROM " + register + " WHERE _active = TRUE").mapToMap().forEach(row -> {
                        row.remove("_id");
                        state.add(register + plain(row));
                    });
                    handle.createQuery("SELECT * FROM " + register + "_totals").mapToMap()
                            .forEach(row -> state.add(register + " total " + plain(row)));
                });
            }
            state.sort(null);
            return state;
        }

        private static String plain(Map<String, Object> row) {
            Map<String, String> plain = new TreeMap<>();
            row.forEach((column, value) -> plain.put(column, value instanceof BigDecimal number
                    ? number.stripTrailingZeros().toPlainString() : String.valueOf(value)));
            return plain.toString();
        }
    }

    private SequenceKeyModel() {
    }
}
