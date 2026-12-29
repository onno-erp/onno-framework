# Onno Books — the onno-framework example app

A small **bookstore back-office**, and the reference application for
[onno-framework](../README.md). The business is declared as typed Java metadata under
`com.example`; the framework generates the schema, REST API, and a default React admin UI (a list
and form for every readable entity, navigation grouped by bounded context) from it. Nothing here hand-writes tables, DTOs, or CRUD controllers.

It is deliberately **small and end-to-end** — one coherent domain, the core starters
(framework + web + auth, plus CRM and print), every feature wired so it actually works rather than half-scaffolded.

## What's modeled

| Area | Concept |
| --- | --- |
| **Orders** | `Order` document — a customer, lines (`OrderLine`: book × qty × price), a status, and an assignee. Posting draws stock and records the sale. |
| Order lifecycle | `OrderStatus` enum: `NEW → CONFIRMED → SHIPPED → COMPLETED`, plus `CANCELLED`. Shown with a **coloured status dot** (`@EnumLabel(color = …)`); row actions advance or cancel an order. |
| Catalog (master data) | `Book` (title, author, ISBN, category, supplier, price, cover image), `BookCategory`. |
| Inventory | `StockReceipt` document → `BookStock` (BALANCE register). Receiving raises stock; an order lowers it. Because the register is `BALANCE`, the engine **refuses to post an oversold order**. |
| Reports | `BookSales` (TURNOVER register) — units and revenue by book and seller, written when an order is posted. |
| People | `Customer`, `Supplier`, `Employee` (`Position` enum). Employees double as the login identity directory. |
| Settings | one `@Constant` (store name), editable on the admin-only Settings page (`/settings`). |
| Store overview | Revenue and order trends for the selected period. Managers can filter recent orders and open bestselling titles. Admins see the detailed dashboard. |
| Comments | a per-order message thread with replies, reactions, `@` mentions, and `#` document references. |

## The UI: React for screens, Java for behaviour

Onno Books uses the standard onno shell with its own logo and an ink and lime palette, all set
under `onno.ui.branding` in [`application.yaml`](src/main/resources/application.yaml). Open
`/#phase` in a new tab to preview the [Phase flavor](../onno-ui/README.md#ui-flavors), which adds
Onest and tighter corners. The preview lasts for the current page load.

| Where | What |
| --- | --- |
| `src/main/ui/main.tsx` | The app declares routes and a permission-filtered navigation tree. Overview stands alone at the top; Sales, Bookstore and the other sections fold. The first four links become phone tabs. |
| `src/main/ui/pages/` | Store overview at `/`, Sales operations (`/ops`), the Book sales report (`/registers/book_sales`), Suppliers (`/catalogs/suppliers`), My tasks, Team, Settings and the optional Support inbox. |
| `src/main/ui/books.css` | Responsive dashboard layout, optional Phase highlights and illustrated placeholders for books without a loaded cover. |
| `src/main/ui/entities/` | One `EntityCustomization` per entity (`orders.ts`, `books.ts`, …): list columns, grouping, subtotals, filters, the Customers map, the Books shelf view, the Orders row tint, form field layout and inputs, picker cascades, command placement, the conversations panel under a customer. |
| `src/main/ui/components/` | The app's own components: `OrdersBoard`, `OrderActivity` (data through `useRecords`), `BookTiles` (the Books "Shelf" view), `CustomerConversations`, `SelectedOrders`. |
| `src/main/ui/lib/` | Shared measures (`count`/`sum` over orders and sales) and module checks (CRM, sales). |
| `com.example.commands.OrderCommands` | `Commands<Order>`: advance/cancel, "Change status" and "Assign" groups, request approval, input-form and feedback demos — on the UI, REST and MCP alike. |
| `com.example.checks.ScheduleEventChecks` | `Checks<ScheduleEvent>`: the live schedule-conflict check on the event form. |
| `com.example.pickers.EmployeeAvailability` | `PickerOptions<ScheduleEvent>`: badges each participant available/unavailable for the chosen time. |
| `com.example.IdentityConfiguration` | `IdentityLink`: a login is linked to its `Employee` row by email. |
| `com.example.print` | Print forms: a Word invoice and an Excel pick list on the Orders record menu. |
| `application.yaml` → `onno.ui.branding` | App name, logos, favicon and primary colours. |

The UI is an ordinary Vite app in `src/main/ui` on `@onno/ui`. The `su.onno.ui` Gradle plugin
generates `model.gen.ts` from the Java model and builds the app into the jar (`./gradlew
:example:buildUi`); the server serves it in place of the default shell. A new project gets the same
layout from `./gradlew onnoUiInit`. For hot reload, run the backend and `npm run dev` in
`src/main/ui` (after one `npm install` at the repository root).

## Two sign-in roles

The demo signs anonymous visitors in as `manager@onnobooks.local`. Home shows the store overview
with recent orders and all-time bestsellers. Open Orders for the full list and bulk actions.
Managers have no Employees or Settings navigation links. The password stays on the server for
this flow. `admin@onnobooks.local`/`admin` gets the dashboard as home, Employees under People, and
Settings. The UI decides what to show with page `roles`/`permission` and `useHasRole("ADMIN")`; the
server enforces access on every call (the `RoleGrants` bean in `com.example.access.AccessConfiguration`
— `Employee` writes are ADMIN-only, and the settings API needs `settings.edit`, which only ADMIN is
granted; `ADMIN` is an ordinary app role here, not a superuser). Remove `onno.auth.demo.auto-login-username` before any non-demo use.

## Order briefs

The optional `order-briefs` profile enables a JobRunr worker and the background agent.
Use a private development instance and a server-side [model key](../onno-auth-starter/README.md#background-agents).
Orders created by visitors can spend that key. With `OPENAI_API_KEY` set in the environment, run

```bash
./gradlew :example:bootRun --args='--spring.profiles.active=order-briefs'
```

Create a **New** order with a book and an assignee. After commit, the job requests a short packing
brief using the `ORDER_BRIEFS` service role. It exposes one lookup pinned to this order. The
provider sees copies, line count and USD total. The worker sends an internal notification to
the current assignee only after a successful lookup and a second check of the order version and
state. It skips startup seed events, unassigned orders and posted, cancelled or deleted orders.
The host owns assignment. Chat can remain disabled.

With [chat](../onno-auth-starter/README.md#agent-chat-experimental) enabled, ask about the selected
orders in **Sales ops**, or ask to change the selection. With the `crm` profile, open a customer
reply in **Support** and ask the assistant to draft some text. Review it in the composer before
sending. These page controls work independently of the order job.

## Running it

Requires **JDK 21**.

```bash
./gradlew :example:bootRun                       # http://localhost:8080
./gradlew :example:bootRun --args='--server.port=8090'   # or pick another port
```

The example temporarily permits every iframe parent (`frame-ancestors *`). To narrow that policy for
the hosted HTTPS demo, set an exact parent origin and enable cross-site secure cookies:

```bash
ONNO_DEMO_FRAME_ANCESTORS=https://www.example.com \
ONNO_DEMO_COOKIE_SAME_SITE=none \
ONNO_DEMO_COOKIE_SECURE=true \
./gradlew :example:bootRun
```

Then use `<iframe src="https://demo.example.com" title="Onno Books demo"></iframe>`. Prefer keeping
the landing page and demo under the same registrable domain; strict third-party-cookie blocking can
otherwise prevent session-backed mutations.

On first launch `BookstoreSeeder` fills a fresh database with a populated shop — 12 categories, 8
suppliers and staff, ~36 customers, ~80 books, a generous opening stock receipt, and ~80 orders
spread over the last quarter across the whole lifecycle. It's generated from a fixed RNG seed, so the
dataset is identical every time. Delete `example/data/` to re-seed.

### Information-register example

Catalog → Book prices opens the standard read-only information-register screen. On startup,
`BookPriceSeeder` fills an empty register with illustrative prices for 30 days ago, 14 days ago
and today, using the existing books. It also works with an already populated bookstore database
and does not replace existing register data. These are demo values, not a reconstruction of
actual sale prices or an automatic audit of future Book edits. Compare History with Latest values
at different dates; sort Price or Book and scroll beyond the first page.

On Book prices, the Book filter offers a searchable list of book titles; selecting a title
filters the register by that book in both History and Latest values. Date labels the stored date
column, history date range and latest-values date selector. Sorting Book retains UUID order.
