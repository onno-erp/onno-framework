---
name: onno-posting
description: >-
  Implement onno-framework posting, validation, business rules, register movements, lifecycle
  hooks, and post/unpost side effects. Use when writing Postable.handlePosting, BeforeWriteHandler,
  BeforePostHandler, HasBusinessRules BusinessRule rules, accumulation register balance/turnover logic,
  negative-balance checks, DocumentPostedEvent listeners, soft-delete-aware business logic, or
  debugging save/post transactional behavior.
---

# onno Posting And Rules

Posting is typed Java. There is no string-mapped posting rule or validation expression grammar.

## Golden Rules

- Save the document and let it commit, then post. Do not wrap save + post in one Spring
  `@Transactional` method.
- Apart from the save passed to `repost(doc, save)`, post, repost, preview and chronological restoration do not invoke `beforeWrite` or save
  document attributes/tabular sections. Compute persisted derived fields in the ordinary save
  pipeline, and keep posting-only calculations in local variables (or non-persisted fields)
  rather than mutating persistent document fields, since `AfterPostHandler`/`DocumentPostedEvent`
  receive the same instance and hooks may replay.
- Posting atomically claims an existing live, unposted document. A repeated core `post(...)` is
  rejected before movements are persisted; use atomic `repost(...)` for an intentional recalculation.
- To change a posted document, use `posting.repost(doc, () -> repository.save(doc))`, outside any
  transaction. It saves and reposts in one transaction, so a refusal (for example, goods of a moved
  receipt were already issued) keeps the old content and movements. `save(...)` followed by
  `repost(doc)` keeps the new content when the repost is refused. Posting hooks and events get the
  document as stored, loaded again after the save, not the instance you passed.
- Post the version you loaded: `post`/`repost` throw `OptimisticLockException` if another save
  committed since, and saving an instance loaded before a post/unpost throws
  `OptimisticLockingFailureException`. Reload and retry; never set `posted` on a stored document.
- Who may post is its own right: `RoleGrants` grants `post(Doc.class)` (post and re-post) and
  `unpost(Doc.class)` separately (each implies write; `write` alone allows neither) on the REST/MCP/UI command path (`403` otherwise;
  a posted document must be unposted before it can be deleted). Direct `PostingService` calls are trusted code.
- `BeforeUnpostHandler.beforeUnpost()` runs before an unpost (not a re-post); throw to veto it and
  keep the document posted.
- A posting `@DomainEvent` outbox row is inserted on the posting transaction's JDBI handle. An
  outbox failure rolls back the posting; a posting rollback cannot leave a phantom event.
- `handlePosting(PostingContext)` should only stage register movements. Normal posting invokes it
  before transactional persistence; preview and chronological restoration may replay it, and a
  deadlock or serialization failure repeats it (`onno.posting.max-attempts`) on the document as
  `beforePost` left it. `beforePost`, `afterPost` and post events of the document run once; only
  `repost(document, save)` repeats the save, `beforePost` and the rules with the attempt, and once
  when the new content is the first to move a chronological register. State
  kept outside the document (a counter, a call to another system) is not reset: do not keep any.
- For external APIs, notifications, or other bean-backed side effects, listen for
  `DocumentPostedEvent` / `DocumentUnpostedEvent` with a Spring `@EventListener`.
- Lifecycle hooks run on domain objects created by reflection; they do not have Spring dependency
  injection.
- Business logic must ignore soft-deleted rows unless it is explicitly doing restore/admin/ref
  resolution work.

## Posting Shape

```java
@Document(name = "Sales Orders", numberPrefix = "SO-", context = "Sales")
public class SalesOrder extends DocumentObject implements BeforeWriteHandler, HasBusinessRules, Postable {
    @TabularSection(name = "items")
    private List<SalesOrderLine> items = new ArrayList<>();

    @Override
    public void beforeWrite() {
        total = items.stream().map(SalesOrderLine::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    @Override
    public List<BusinessRule> rules() {
        return List.of(new BusinessRule("items-required", "Add at least one line",
                () -> items != null && !items.isEmpty()));
    }

    @Override
    public void handlePosting(PostingContext context) {
        var sales = context.movements(SalesRegister.class);
        for (var line : items) {
            sales.addReceipt(r -> {
                r.setProduct(line.getProduct());
                r.setQuantity(line.getQuantity());
                r.setAmount(line.amount());
            });
        }
    }
}
```

Use `addReceipt` and `addExpense` on the typed register repository returned by
`context.movements(RegisterClass.class)`.

`PostingService.preview` runs `beforePost`, rules and `handlePosting` (never `beforeWrite`) and
stages movements without persistence. Posting hooks must be safe to replay. It does not
claim the document, run the final negative-balance guard, or simulate chronological restoration, so
preview success is not a guarantee that post succeeds. Direct/core repeated `post` rejects;
`PostingService.repost` reverses the old movements and writes the recalculated movements in one
transaction, preserving the old posting on failure. The generated REST/MCP post command selects
that atomic operation for an already-posted document. Unpost rejects drafts and deleted documents.

An accumulation-register `@Dimension` may be an `@Enumeration` enum. Set the enum constant normally
inside the movement callback; posting stores its deterministic UUID in both movement and totals
tables, and register filters/typed reads convert it in both directions.

## Period Close

Post, repost and unpost are rejected with `PeriodClosedException` when the document (its own or its
stored date) falls on or before a close date set through `PeriodCloseService` for all documents,
its context, a register it moves, or its `@PeriodCloseOrganization` organization. A `CHRONOLOGICAL` restoration also checks every later document
it would repost and rolls back entirely if one is closed. `posting-preview` reports the same
rejection. Do not add date-lock checks to `beforePost`; close the period instead. Corrections of a
closed period go through a `@PeriodAdjustment` document type, admitted by soft closes only. Trusted jobs that
must write into a closed period wrap the call in
`periods.override(new PeriodOverride(actor, reason), () -> posting.repost(doc))` (audited). See
`docs/PERIOD_CLOSE.md`.

## Negative Balance Policy

`@AccumulationRegister(type = BALANCE)` rejects a post if any resource total on a dimension tuple
touched by that post would become negative. A stale negative balance on an unrelated tuple does not
block otherwise valid work. This safe default fits inventory and other constrained balances.
Declare `allowNegative = true` on an individual balance register when its domain permits debt or
overdrafts:

```java
@AccumulationRegister(
        name = "Cash",
        type = AccumulationType.BALANCE,
        allowNegative = true)
class CashRegister extends AccumulationRecord {
}
```

The policy is per register and is ignored for `TURNOVER` registers.

## Chronological Restoration

Use `postingOrder = PostingOrder.CHRONOLOGICAL` when a movement depends on balances produced by all
earlier movements, such as moving-average inventory cost, or when historical/as-of balances must
remain nonnegative under backdated post/repost/unpost:

```java
@AccumulationRegister(
        name = "InventoryCost",
        type = AccumulationType.BALANCE,
        postingOrder = PostingOrder.CHRONOLOGICAL)
class InventoryCost extends AccumulationRecord {
    @Dimension(sequenceKey = true)
    private Ref<Product> product;
    // resources
}
```

A backdated post/repost/unpost then reverses later affected documents together and reposts them
oldest-first in one serializable transaction. A repost that moves the document to another date also
recalculates the documents between the old and the new date. Balance queries performed from `handlePosting` see the
restoration transaction. The dependency closure crosses other chronological registers touched by
those documents. Keep posting deterministic and free of external side effects; restored documents
do not re-emit `DocumentPostedEvent`.

`sequenceKey = true` is optional and worth declaring on any cost register with many products. Without
it a backdated change replays every later document of the register; with it only the documents the
change can reach, including through documents that span several products. It promises that a
document's movements depend on register balances only for the products it moves. Query them
through the repository with the key in the filter. A read without it, of a product the document
does not move, or of a register without a key (such as independent stock) fails the post with a `FrameworkException`; hand-written SQL is not detected.

## Rules And Defaults

`HasBusinessRules.rules()` runs before write and before posting. Use named `BusinessRule`s with clear user
messages. For field-specific errors use `BusinessRule.onField(field, message, condition)`.

Use Java field initializers for defaults that must appear on the initially rendered New form.
`OnFillingHandler.onFilling()` runs on create/save paths. Make it idempotent and guard on null so
imports/seeders are not clobbered.

## Soft Delete

Deletion marks rows instead of removing them. Raw repository methods can return tombstones. For
business logic, use active finders such as `findAllActive()`, `findActiveById(...)`,
`findActiveByCode(...)`, `findActiveByNumber(...)`, or filter `!isDeletionMark()`.
Repository delete methods run `BeforeDeleteHandler` and save the tombstone; they refuse to delete a
posted document until it is explicitly unposted.

## References

Read `../onno/reference/cheatsheet.md` before changing posting or lifecycle APIs. Use `onno-runtime`
to verify posting through the authenticated API or MCP tools.
