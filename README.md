<p align="center">
  <a href="https://github.com/onno-erp/onno-framework">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/brand/onno-dark.svg" />
      <img src=".github/brand/onno.svg" width="172" alt="onno" />
    </picture>
  </a>
</p>

<h1 align="center">The open-source framework for custom ERP</h1>

<p align="center">
  Describe the business in Java. Get the database, the app, the API and the agent tools.
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="example">Example app</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="ROADMAP.md">Roadmap</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <a href="example">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/brand/cover-dark.webp" />
      <img src=".github/brand/cover-light.webp" width="100%" alt="A shortened Order.java next to the Onno Books store overview it belongs to" />
    </picture>
  </a>
</p>

## Why onno

Every company sells, stocks, approves and pays a little differently, and off-the-shelf ERP makes it
work the vendor's way. onno lets a Java team build the system around the business instead. You
define orders, stock and approvals as ordinary classes; onno supplies everything around them. The
rules live in your repository, where you review, test and ship them like the rest of your code.

**Two customers order the last copy of a book.** In [Onno Books](example), posting an order takes
the book out of stock and records the sale in one transaction. If a second order would take stock
below zero, onno rejects it. Follow the whole rule from
[the order](example/src/main/java/com/example/domain/documents/Order.java) to
[the stock register](example/src/main/java/com/example/domain/registers/BookStock.java).

## How it works

<p align="center">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/brand/model-dark.webp" />
      <img src=".github/brand/model-light.webp" width="100%" alt="A plain Java model feeding the database, React app, REST API, business runtime and AI agent tools" />
    </picture>
</p>

Here is a sales order that takes stock from the warehouse on each line when it is posted:

```java
@Catalog(name = "Customers", codePrefix = "C-", context = "Sales")
public class Customer extends CatalogObject {
    @Attribute(length = 200) @NotBlank
    private String name;
}

@Document(name = "Sales Orders", numberPrefix = "SO-", context = "Sales")
public class SalesOrder extends DocumentObject implements Postable {
    @Attribute @NotNull
    private Ref<Customer> customer;

    @TabularSection(name = "items")
    private List<SalesOrderLine> items = new ArrayList<>();

    @Override
    public void handlePosting(PostingContext context) {
        var stock = context.movements(Stock.class);
        items.forEach(line -> stock.addExpense(movement -> {
            movement.setWarehouse(line.getWarehouse());
            movement.setProduct(line.getProduct());
            movement.setQuantity(line.getQuantity());
        }));
    }
}
```

There is no designer to click through and no second copy of the model in DTOs or form definitions.
Schema changes are worked out from the classes; anything that would drop data waits for your
explicit opt-in.

### Business concepts

| If the business has… | Model it as… |
| --- | --- |
| Master data such as products, customers, warehouses, or employees | `@Catalog` |
| A fixed set of states or categories | `@Enumeration` |
| A dated, numbered event such as an order, invoice, or shipment | `@Document` |
| Repeated rows inside a document | `@TabularSection` |
| Current stock, cash, points, or other balances | `@AccumulationRegister(type = BALANCE)` |
| Revenue, hours, or other period activity | `@AccumulationRegister(type = TURNOVER)` |
| Prices, rates, or other facts that change over time | `@InformationRegister` |
| A singleton business setting | `@Constant` |
| Durable human and automatic work across several steps | `ProcessDefinition<P, S>` |
| A future service or team boundary | `context = "…"` |

## The app you get

With no UI code at all, onno serves a React app: a list and a form for every entity the user may
read, navigation by business area, register reports, comments and change history. These screens are
from the [Onno Books](example) demo, which adds its own pages on top.

<table>
  <tr>
    <td width="50%">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/brand/orders-dark.webp" />
      <img src=".github/brand/orders-light.webp" width="100%" alt="The orders list with filters, statuses and assignees" />
    </picture>
    <br /><sub><b>Lists</b> with search, filters, grouping and bulk actions</sub>
    </td>
    <td width="50%">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/brand/order-dark.webp" />
      <img src=".github/brand/order-light.webp" width="100%" alt="A posted order with its customer, status and line items" />
    </picture>
    <br /><sub><b>Records</b> with line items, posting, history and comments</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/brand/board-dark.webp" />
      <img src=".github/brand/board-light.webp" width="100%" alt="Orders on a board, one column per status" />
    </picture>
    <br /><sub><b>Boards</b>, calendars, timelines and charts over the same data</sub>
    </td>
    <td width="50%">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/brand/shelf-dark.webp" />
      <img src=".github/brand/shelf-light.webp" width="100%" alt="Books shown as illustrated covers on a shelf" />
    </picture>
    <br /><sub><b>Your own components</b>, like this shelf view of the book catalog</sub>
    </td>
  </tr>
</table>

To shape it, apply the `su.onno.ui` Gradle plugin and run `./gradlew onnoUiInit`. `src/main/ui`
becomes an ordinary Vite app on [`@onno/ui`](onno-ui/README.md), typed from the Java model, that
declares only what differs:

```tsx
import { defineApp, type EntityCustomization } from "@onno/ui";
import { Check, ClipboardList } from "@onno/ui/icons";
import { Dashboard } from "./pages/Dashboard";

// entities/SalesOrders.ts: how the entity presents, wherever it shows.
const salesOrders = {
  icon: ClipboardList,
  list: { columns: ["number", "date", "customer", "total"], sort: "-date" },
  fields: { total: { format: { money: "USD" } } },
  commands: { approve: { placement: "row", icon: Check } },
} satisfies EntityCustomization<"Sales Orders">;

defineApp({
  entities: { "Sales Orders": salesOrders },
  pages: [{ path: "/", component: Dashboard }],
});
```

What can be done with a record stays in Java: a `Commands<SalesOrder>` bean declares `approve`, its
inputs and who may run it, and the server enforces that over REST, in the UI and over MCP alike.
The [UI SDK](docs/UI_SDK.md) covers replacing any default part, and
[`flavor: "phase"`](onno-ui/README.md#ui-flavors) switches the shell to onno's own type and colors.

## Quick start

<p>
  <a href="https://github.com/onno-erp/onno-framework/tags"><img src="https://img.shields.io/github/v/tag/onno-erp/onno-framework?label=latest&color=238e85" alt="Latest version" /></a>
  <img src="https://img.shields.io/badge/Java-21-238e85" alt="Java 21" />
  <img src="https://img.shields.io/badge/Spring%20Boot-3.5-6DB33F" alt="Spring Boot 3.5" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0%20%2B%20linking%20exception-171719" alt="AGPL-3.0 with linking exception" /></a>
</p>

### Try the bookstore

You need JDK 21. From a clone of this repository:

```bash
./gradlew :example:bootRun
```

Open the address it prints. The demo seeds itself with books, customers and orders and signs you in
as a store manager. See [Running and verification](docs/RUNNING.md) for ports, hot reload and the
admin login.

### Start your own

onno 5 is in alpha, so its artifacts come from the onno repository rather than Maven Central. No
credentials are needed.

```kotlin
plugins {
    java
    id("org.springframework.boot") version "3.5.16"
    id("io.spring.dependency-management") version "1.1.7"
}

repositories {
    mavenCentral()
    maven("https://repo.onno.su/releases") // onno pre-releases
}

val onnoVersion = "5.0.0-alpha.14"

// Security patches newer than the versions Spring Boot manages (docs/CONSUMING.md).
extra["tomcat.version"] = "10.1.62"
extra["jackson-bom.version"] = "2.21.7"

dependencies {
    implementation("su.onno:onno-framework-starter:$onnoVersion")
    implementation("su.onno:onno-web-starter:$onnoVersion")
    implementation("su.onno:onno-auth-starter:$onnoVersion")
    implementation("org.springframework.boot:spring-boot-starter-data-jdbc")
    implementation("org.springframework.boot:spring-boot-starter-validation")
    runtimeOnly("com.h2database:h2")
}
```

Give the app a datasource and a development user:

```yaml
spring:
  datasource:
    url: jdbc:h2:file:./data/app
    driver-class-name: org.h2.Driver
    username: sa

onno:
  auth:
    # Accounts live in the database and are managed at runtime (<UserAccounts />, /api/auth/users).
    mode: database
    session:
      remember-me:
        enabled: false # to turn it on, set `key` to a stable secret
    # Seeds the first account into the empty store once; it must set a new password at first
    # sign-in, and the list is ignored afterwards. Remove it once you have signed in.
    users:
      - username: admin
        password: change-me-on-first-login
        roles: [ADMIN]
```

Put your annotated model under the `@SpringBootApplication` package and start the application.
onno scans the model, creates the schema, wires the repositories, and serves the UI.

Building with a coding agent? Start from
[Building ERPs with onno and AI agents](BUILDING_ERPS_WITH_AGENTS.md).

## Built for people and AI agents

The typed model that drives the app also gives agents a surface they can use safely:

- [In-app agents](docs/EXTENDING.md#extending-the-in-app-agent) can use scoped lookups from
  `AgentToolContributor` beans, work with a focused React page through `useAgentTools`, and run
  from application jobs through `AgentRuntime`. The [bookstore](example/README.md#order-briefs)
  shows how to send a new order's assignee a brief without starting a chat.
- `onno-mcp-starter` exposes metadata, reads, writes, register queries, posting, every command, and
  custom `@McpTool` methods with the application's authorization rules.
- The [`onno` agent skills](onno-plugin/skills/onno/SKILL.md) teach coding agents how to model a
  business, author UI, implement posting, evolve schemas, and verify a running application.
- [Building ERPs with onno and AI agents](BUILDING_ERPS_WITH_AGENTS.md) is the end-to-end handoff
  guide for a separate application repository.

Agents produce good code when the codebase makes the wrong thing hard. onno encodes its rules as
types and checks rather than prose:

- **Typed by construction**: `Ref<T>` references, posting as typed Java, getter references instead of
  field-name strings, and startup rejection of invalid models (shared row classes, invalid record
  policies, unsound process graphs).
- **Rules as tests**: add `testImplementation("su.onno:onno-archunit:$onnoVersion")` and
  `OnnoRules.all()` checks your app's architecture (posting outside `@Transactional`, controllers
  through the record-scoped service layer, framework-neutral domain classes); `@onno/ui/eslint`
  does the same for the React side. Every failure message names the fix.
- **Verification an agent can run**: the [`onno-verify`](onno-plugin/skills/onno-verify/SKILL.md)
  skill's `onno-drive` CLI prints the app's feature map and drives it (records, commands, posting
  previews, balances), so pull requests carry evidence instead of claims. Inside the framework,
  jqwik properties check core invariants and a TLA+ model ([docs/formal](docs/formal/README.md))
  checks the process engine's fork/join, cancellation and migration.

Claude Code users can install the skills directly from this repository:

```text
/plugin marketplace add onno-erp/onno-framework
/plugin install onno@onno-framework
```

## What ships

| Area | Packages and modules |
| --- | --- |
| Foundation | [`onno-framework`](onno-framework), [`onno-framework-starter`](onno-framework-starter) |
| Application surface | [`onno-web-starter`](onno-web-starter), [`onno-auth-starter`](onno-auth-starter), [`onno-error-starter`](onno-error-starter) |
| Messaging | [`onno-crm-starter`](onno-crm-starter), [`onno-crm-channels-starter`](onno-crm-channels-starter) (Telegram, Gmail, Instagram, WhatsApp) |
| Data and integration | [`onno-import-starter`](onno-import-starter), [`onno-print-starter`](onno-print-starter) |
| AI | [`onno-mcp-starter`](onno-mcp-starter) |
| Custom UI | [`onno-ui-gradle-plugin`](onno-ui-gradle-plugin), [`@onno/ui`](onno-ui) |
| Guardrails | [`onno-archunit`](onno-archunit) (ArchUnit rules), [`@onno/ui/eslint`](onno-ui#linting) (lint rules) |
| Consumer examples | [`example`](example) |

Add a starter and its beans are configured for you. Sign-in, including OIDC and SSO, is part of the
open core. Commercial connectors are distributed separately from the private `onno-enterprise`
repository.

**Messaging.** The CRM starter adds an inbox around a customer catalog you already have; your app
keeps its customers, employees, permissions and pages. Start with the
[composition guide](onno-crm-starter/README.md), then the
[channel setup](onno-crm-channels-starter/README.md).

**Errors.** Every failed `/api/**` call answers with one RFC 9457 problem body. See
[HTTP errors](docs/HEADLESS_READ_API.md#http-errors-and-domain-exceptions).

**Media.** Uploads belong to a saved record and follow its permissions. See
[media ownership](docs/MEDIA_UPLOADS.md#record-ownership-and-migration).

## Schema evolution

Structural migrations are derived from the model and diffed against the live database at startup.
`onno.schema.mode` controls whether onno applies, plans, validates, or ignores that diff:

```properties
onno.schema.mode=apply
onno.schema.allow-destructive=false
```

Safe additions, renames, and widening changes apply automatically. Drops and narrowing changes
require an explicit destructive-change opt-in. Use `previousNames` to preserve data through renames
and versioned `AppMigration` beans for backfills or reshaping. Every applied change is recorded in
`onno_schema_history`.

See [Architecture → schema](docs/ARCHITECTURE.md#persistence--schema-migration) for the full
contract.

## Documentation

| Start here | Purpose |
| --- | --- |
| [Architecture](docs/ARCHITECTURE.md) | Boot pipeline, subsystems, endpoint catalog, and open-core boundary |
| [Configuration](docs/CONFIGURATION.md) | Every `onno.*` property and default, generated from source metadata |
| [Headless Read API](docs/HEADLESS_READ_API.md) | JSON contracts, reference expansion, redaction, and keyset pagination |
| [Running and verification](docs/RUNNING.md) | Local development and authenticated runtime smoke tests |
| [UI tour](docs/UI_TOUR.md) | How `@onno/ui` and an app's `src/main/ui` fit together |
| [UI SDK](docs/UI_SDK.md) | Replace default components using public controllers, bindings and primitives |
| [3.0 release notes](docs/RELEASE_NOTES_3_0.md) | Composable CRM, breaking changes, and upgrade requirements |
| [2.0 release notes](docs/RELEASE_NOTES_2_0.md) | Highlights, breaking changes, and the release gate |
| [Extending onno](docs/EXTENDING.md) | Community connectors, SPI implementations, UI add-ons, and skills |
| [Community integrations](INTEGRATIONS.md) | Generated catalog of third-party projects |
| [Contributing](CONTRIBUTING.md) | Development workflow and contribution guidelines |

Each starter also has a focused README beside its source.

## Extending onno

Extend the framework without forking it. Community projects can ship connectors, SPI
implementations, UI component packages, MCP tools, or agent skills as separate artifacts. The
[extension guide](docs/EXTENDING.md) documents the contracts, naming rules, and definition of done.
Starters can add public endpoint patterns and CSRF exemptions through `AuthPathsContributor` beans;
see the [auth starter's CSRF model](onno-auth-starter/README.md#csrf-model).

Built one? Add it to [`community/registry.json`](community/registry.json), run
`./gradlew generateIntegrationsDoc`, and open a pull request to list it in
[Community integrations](INTEGRATIONS.md).

## Contributing

Issues, focused pull requests and community extensions are welcome. [CONTRIBUTING.md](CONTRIBUTING.md)
covers the development loop, checks, generated docs and releases.

## License

The framework modules in this repository are open source under the
[GNU Affero General Public License v3.0](LICENSE) with the
[onno Linking Exception](LICENSE-EXCEPTION). See [NOTICE](NOTICE) for attribution.

Changes to the framework itself must stay open: if you distribute a modified framework, or run one
that users reach over a network (SaaS, a hosted ERP), you must offer them its source under the
AGPL. The linking exception keeps your own code yours: applications, connectors and extensions that
only use the framework (depend on its artifacts, extend its classes, implement its SPIs, import
its npm packages) may use any license, including a proprietary one. Code that `onnoUiInit` and
`generateUiModel` write into your project, and the samples in the docs and the example app, are
yours to use too. Releases published before the switch remain available under Apache-2.0.

Commercial vertical connectors live in `onno-enterprise`, use the `su.onno.enterprise` Maven group,
and are governed by a separate commercial license. The
[module split plan](docs/licensing/MODULE-SPLIT-PLAN.md) documents the open-core boundary.

<p align="center">
  <img src=".github/brand/closing.webp" width="100%" alt="onno. Your business is not generic. Your software shouldn't be either." />
</p>
