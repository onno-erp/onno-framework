# @onno/ui

The onno UI as an npm package: a React shell that renders a default list and record form for every
entity of the Java business model, navigation grouped by bounded context and the register reports —
plus everything an application builds its own UI from: page blocks, data widgets, controls, typed
data hooks and the `onno://` link protocol.

The server describes the model and enforces every rule (see
[onno-web-starter](../onno-web-starter/README.md)); it never describes screens. An application's UI
is an ordinary Vite app that imports `@onno/ui` and declares only what differs from the defaults. An
application without one gets this package's default shell, bundled into `onno-web-starter`.

## An app

The `su.onno.ui` Gradle plugin ([onno-ui-gradle-plugin](../onno-ui-gradle-plugin/README.md)) builds
`src/main/ui` into the application's jar and generates `model.gen.ts`, the TypeScript types of the
Java entities. `./gradlew onnoUiInit` seeds this layout:

| File | What it is |
| --- | --- |
| `package.json`, `vite.config.ts`, `tsconfig.json`, `index.html` | A normal Vite app. The config is `plugins: [onno()]` from `@onno/ui/vite`. |
| `main.tsx` | One `defineApp({ login, entities, pages, navigation })` call. |
| `entities/*.ts` | How each entity presents, one `EntityCustomization<E>` per file — applied to its default list and form, embedded lists and custom pages. |
| `pages/LoginPage.tsx`, `pages/HomePage.tsx` | The `/login` screen and the page at `/`, seeded as the framework's `<DefaultLogin>` and `<DefaultHome>`. |
| `pages/*.tsx`, `components/*.tsx` | The app's own pages and components, and entity screens whose layout differs from the default. |
| `model.gen.ts` | Generated on every build (git-ignored). Types entity names, fields and enum values. |

```ts
// entities/Orders.ts
import { ClipboardList } from "@onno/ui/icons";
import type { EntityCustomization } from "@onno/ui";

export const orders = {
  icon: ClipboardList,
  list: { columns: ["number", "date", "customer", "total"], sort: "-date", groupable: ["customer", { date: "month" }] },
  form: { fields: ["customer", "status", "note"] },
  fields: {
    customer: { width: "half" },
    total: { format: { money: "USD" } },
    "items.book": { label: "Book" },
  },
  comments: true,
} satisfies EntityCustomization<"Orders">;
```

```tsx
// main.tsx
import { defineApp } from "@onno/ui";
import { Activity, ShoppingCart } from "@onno/ui/icons";
import { orders } from "./entities/Orders";
import { OrderPage } from "./pages/OrderPage";
import { HomePage } from "./pages/HomePage";
import { SalesOpsPage } from "./pages/SalesOpsPage";

defineApp({
  entities: { Orders: orders },
  pages: [
    { path: "/", component: HomePage },
    { record: "Orders", component: OrderPage },
    { path: "/ops", component: SalesOpsPage, label: "Sales Ops", icon: Activity },
  ],
  navigation: [{ title: "Sales", icon: ShoppingCart, items: ["Orders", "Customers", "/ops"] }],
});
```

```tsx
// pages/OrderPage.tsx — registered only because its layout differs from the default
import { RecordPage, RecordFields, RecordLines, type RecordPageProps } from "@onno/ui";

export function OrderPage({ form }: RecordPageProps<"Orders">) {
  return <RecordPage form={form}>
    <RecordFields form={form} fields={["customer", "status"]} />
    <RecordLines form={form} section="items" />
    <textarea value={form.values.note ?? ""} onChange={(event) => form.set("note", event.target.value)} />
  </RecordPage>;
}
```

**Selection is an array, presentation is a map.** `list.columns` and `form.fields` choose which
fields show and in what order; `fields` only says how each looks (its key order means nothing).
The entity's customization applies wherever it shows — its default list and form, an embedded
`<EntityList entity="Orders" />`, a custom page — so a page passes only what differs there:
`<EntityList overrides={…}>`, `<RecordFields fields={[…]} overrides={…}>`,
`<RecordLines section="items" overrides={…}>`. Register a `{ list }` / `{ record }` page only when
its layout differs from the default.

Entity pages resolve their routes from the readable model; missing optional entities create no route.
`ListPageProps<E>` injects the list descriptor, so `EntityList` needs no second view request.
`EntityList` also takes the list options as props (columns, filters, grouping, aggregates, map,
calendar, timeline, custom view) for this list only. `sort` and `groupBy` set initial presentation;
pair them with their `on…Change` callback for controlled state. `selectionToolbar` is a component;
`selection` is the controlled array of selected ids.

`where` follows the page's current state: changing or removing it reloads the first matching
window and clears the previous selection. For example,
`<EntityList entity="Orders" where={onlyOpen ? { open: true } : undefined} />` switches between
open orders and all orders when `onlyOpen` changes. Recreating an equivalent filter object during
a render does not reload the list; no changing React `key` or manual refresh is needed.

`RecordPageProps<E>` injects the live form: `values`, typed `set(field, value)`, `save(post?)`,
`isNew`, `readOnly`, `saving`, `errors`, `feedback`, and `defaultLayout`. Custom editors can display
`form.errors.note` and the field-scoped `form.feedback` messages. `RecordPage` retains the sticky header with
its actions (Write, Post, commands), validation feedback, dirty guard, and live refresh. `RecordFields` renders header
fields (`fields` picks and orders them, default the entity's `form.fields`); `RecordLines` renders
one section; both take page-only `overrides`. Picker
cascades apply across both. Render `{form.defaultLayout}` to extend the default arrangement, or
use `<RecordPage form={form} />` for the complete default form. Saved, new and duplicate records
use the same registered component. `RecordPage` also accepts `commands`, `panels`, and `comments`.
Ordinary React controls (including npm editors such as Lexical) read and update the same form;
controls inside `RecordPage` inherit its disabled fieldset when the record is read-only.

```tsx
// pages/DashboardPage.tsx
import { Chart, Page, RecentRecords, Row, Stat, TimeRange, count, sum } from "@onno/ui";

const revenue = sum("Orders", "total", { posted: true });

export function DashboardPage() {
  return (
    <Page title="Dashboard">
      <TimeRange presets={["7d", "30d", "1y"]} default="30d" />
      <Row>
        <Stat title="Open orders" measure={count("Orders", { open: true })} />
        <Stat title="Revenue" measure={revenue} currency="USD" />
      </Row>
      <Chart title="Revenue by day" type="area" measure={revenue} by={{ date: "day" }} currency="USD" />
      <RecentRecords title="Recent orders" entity="Orders" primary={(o) => o.number} />
    </Page>
  );
}
```

The full reference app is [`example/src/main/ui`](../example/src/main/ui).

Standard entity lists, including embedded lists and custom row/card renderers over a standard feed,
offer **Export → XLSX / CSV** to configured export roles (default `ADMIN`). The file includes every
matching authorized row with the current search, filters, sort, grouping and column order.
Information-register lists preserve history/latest-values mode, its selected date, filters and sort.
Picking, map/schedule modes and custom feeds do not show the button. The server enforces roles and row limits;
see [list export](../onno-web-starter/README.md#list-export--apilistexportkindname).

## The public API

Everything an app can import is in [`src/index.ts`](src/index.ts); the types are in
[`src/public-types.ts`](src/public-types.ts). If it is not exported there, it is internal.

| Area | Exports |
| --- | --- |
| The app | `defineApp(app)` — `entities` (one `EntityCustomization<E>` per entity name), `pages` (`path` or `list` or `record`, `component`, `label`, `icon`, `roles`, `when`, `view`), `navigation` (sections of entity names and page paths, or a function of the model), `extensions` (components for named `ExtensionSlot` outlets), `listFilters` (`"menu"`: every list offers its filters in one menu with chips under the toolbar; default a chip each), `login` (the app's own login page), `backend` (an `AppBackend` for a server that is not onno's; see [Another server](#another-server)). |
| Login | `useSignIn()` (`password`, `method(id, credentials)`, `challenge(id, input)`, `redirect(provider)`), `useLoginMethods()`, `LoginLayout`, `SignInMethods`, `PasswordLogin`, `SsoButtons`, `LoginButton`, `DefaultLogin`, `SignInError`; types `LoginPageProps`, `LoginMethods`, `SsoOption`. |
| Navigation UI | `Navigation`, `NavigationSection`, `NavigationGroup`, `NavigationLink`, `DefaultNavigation`; section `actions`, nested `items`, optional `navigationComponent`. |
| Navigation | `openRecord(entity, id?, prefill?)`, `openRoute(link \| path, { newWorkspaceTab?, newTab? })` (an open replaces the active tab's screen and its Back returns; `newWorkspaceTab` opens a new workspace tab, `newTab` a browser tab, or a workspace tab in an iOS home-screen app, which has no browser tabs), `RouteLink` (an anchor that opens in the workspace), `links.record` / `newRecord` / `list` / `page` (typed `onno://` links). A command result's `navigateTo` is applied after its feedback and refresh. |
| Model | `useModel()`, `useHasRole(...roles)`, `useHasPermission(permission)`. |
| Page blocks | `Page`, `Row`, `RecordPage`, `RecordFields`, `RecordLines`, `PageHeader`, `useTabTitle` (a page's own tab name; `PageHeader` and records set it themselves), `DefaultView`, `DefaultHome`, `EntityList` (an entity's full list; controllable: `where`, `defaultGroupBy`/`groupBy`, `sort`, `view`, `search`, `selection` with `on…Change`; `calendar`/`timeline` views). `RecordPage` takes `className` (on the body under the sticky header) and `history` (default: when the entity records history). |
| Widgets | `Stat`, `Sparkline`, `Gauge`, `Chart`, `TimeRange`, `RecentRecords`, `Kanban`, `Calendar`, `EntityMap`, `Setting`, `TaskInbox`, `UserAccounts`, `ChangePassword`, `PeriodClose` (period-close administration), `RecordHistory` (one record's change history). Typed per entity; they read data themselves and follow the page's time range. `Chart`, `Stat` and `Sparkline` also plot data the page already has: `<Chart data={rows} x="day" value="reach" />`, `<Stat value={n} previous={m} points={[…]} />`, `<Sparkline points={[…]} />`; a dated `data` chart follows and zooms the page's time range too, and `useTimeRange()` with `rangeDays(range)` gives a page the window to load. |
| Controls | `Button`, `Badge`, `Input`, `Label`, `Textarea`, `Checkbox`, `Switch`, `Segmented`, `Tabs`, `Card…`, `Popover…`, `Select…`, `SearchInput`, `FieldButton`, `ClearButton`, `Spinner`, `optionRowClass`, `OptionGroupLabel`, `OptionListMessage`, `initials` (the parts of an own field or option list), `ContextMenu…`, `DialogShell`, `ResponsiveActionPanel`, `WorkspaceToolbar`, `DatePicker`, `DateTimePicker`, `TimePicker`, `InstantPicker`, `ColorPicker`, `RefSelect`, `EntityTags`, `EntityTagMenu`, `CommentComposer`, `CommentBody`, `EntityListView`, `OptionsFacet`, `toast`, `HintIcon`. |
| Data | `useRecords(entity, { where, sort, limit })`, `useRecord`, `useAggregate(measure, by)`, `useBalance`, `useTurnover`, `useMovements` (every window of the register feed), `useInformationRegister`, `useConstant`, `useSetConstants`, `useCreateRecord`, `useUpdateRecord`, `useDeleteRecord`, `usePostDocument`, `useUnpostDocument`, `useCommand(entity, key)`, `useCommandPresentations(kind, name)` (the entity's `commands` customization, merged, for a surface that lists commands itself); `api` (register reads `getMovements`/`getBalance`/`getTurnover` return one `{ rows, nextCursor, hasMore }` window; `allRegisterRows` follows the cursor), `queryClient` and TanStack Query's `useQuery`/`useMutation`. |
| Measures | `count`, `sum`, `avg`, `min`, `max` — `sum("Orders", "total", { posted: true })`. |
| Live events | `useUiEvents(listener, filter)`, `subscribeUiEvents` — for comments, presence, tasks; entity data refreshes by itself. The stream has no replay: with `resync: true` in the filter the listener also gets `{ type: "resync" }` after a gap, to refetch what it holds. |
| Text | `useTranslate`, `useLocale`, `text`, `locale`, `formatMoney`, `formatDate`, `displayOf`. |
| Mobile, outlets | `useMobileDetail`, `usePageSlide`, `ExtensionSlot`. |

**Undo and redo.** ⌘Z / Ctrl+Z takes back the last record change made in this browser tab, and ⇧⌘Z,
Ctrl+Shift+Z or Ctrl+Y does it again: create, save, delete, duplicate and paste, one record
or a batch, and drags in a calendar or board. In a form it first steps through the unsaved edits. A text
field keeps its own undo while the cursor is in it. The history holds the last 100 actions and ends with a
reload or sign-out. Commands, settings, comments and tags are not covered. Neither are post, unpost
and save-and-post, a save that changes a posted document's own fields or lines, a save that changes a
secret and a few other cases listed in
[Undo and redo](../docs/HEADLESS_READ_API.md#undo-and-redo): ⌘Z then says that the change can't be undone.
It also leaves a record alone while an open form holds unsaved edits of it, and asks to save or discard those.

Pages get this for free: the write hooks and `api` record every record write. To offer the Undo button in
a toast, or to make several writes one step, use `undoTogether`. The step joins the history when the
function is over and every write it started is answered, also when some failed. ⌘Z pressed in the middle
waits for it. Await every call inside the function. If it goes on writing
after it is over, one of the writes cannot be
taken back, or one gets no answer from the server, the step as a whole cannot:

```tsx
import { api, toast, toastUndoable, undoTogether } from "@onno/ui";

await undoTogether(async (undo) => {
  const results = await Promise.allSettled(ids.map((id) => api.deleteCatalogItem("Books", id, { undo, silent: true })));
  const failed = results.filter((result) => result.status === "rejected").length;
  if (failed) toast.error(`${failed} of ${ids.length} books were not deleted`);
  else toastUndoable("Books deleted", undo);
});
```

`{ undo: false }` keeps a write out of the history. `undo()` and `redo()` are the shortcuts as functions.

**Loading heavy components.** `Chart`, `Calendar`, `Kanban`, `EntityMap` and `Gauge` load their
implementations on first render through `React.lazy`. Each has its own loading and error boundary.
The localized retry button creates a fresh lazy component and resets that widget's error boundary,
keeping neighbouring widgets and form state mounted; successful loads are reused on remount.
No application-level `Suspense` is required. Map editors and the list's map/calendar/timeline views
also load on demand, as do the trend lines in stats and sparklines. `TimeRange` stays independent
of the chart renderer, so using the picker alone does not download Recharts. The authenticated
workspace loads after sign-in. Custom record routes load the form on demand.
The home page imports its header separately from the list and form renderers. The package's
`sideEffects` list lets bundlers drop unused public exports while preserving styles, startup code
and MapLibre worker setup. Include any new modules that must run on import in that list.
Vite splits the JS and component CSS automatically in both the shell and apps using the `@onno/ui/vite` preset (including the Gradle plugin's template).
Named icons also defer the full Lucide name-to-import registry; directly supplied icon components
render immediately. Unknown names and failed imports fall back to a circle, keeping navigation
usable. A new mount retries a failed import.

Run `npm run test:bundle --workspace=@onno/ui` from the repository root to build the default shell
and application template and enforce an initial **JS + CSS budget below 400 kB gzip**, following
all static chunk imports. The check requires initial styles and rejects eager record forms, entity lists, Recharts, FullCalendar, drag-and-drop or
MapLibre dependencies and the full dynamic icon registry; Gradle `check` includes it. Application-authored pages and optional starters
add their own code, so larger applications should additionally split their own routes with
`React.lazy` and measure their production build. Rendering a heavy widget on the initial page
will request its chunks as soon as that page renders.

**Period close.** `PeriodClose` shows active locks and lets managers review a close or reopen
before applying it. Choose a scope and an inclusive close date to close a period. To reopen,
use the action on an active lock and enter the reason recorded in the activity log.

**Widget localization.** Chart date buckets, calendar dates and the dates on Kanban and
RecentRecords cards use the application locale (`onno.ui.locale`). The widgets' existing
`locale` prop overrides number and amount formatting. Framework labels come from the locale's
message bundle and can be overridden with `onno.ui.messages`. Relative timestamps in comments,
notifications and the task inbox use the same locale; comments older than a week show a localized date.

**Record widgets.** `Calendar`, `Kanban` and `RecentRecords` use the framework's record identity
(`description`, `number`, `code`) for their default headline. Secondary text and reference photos
follow the entity list descriptor's declared columns, without guessing application field names.
Use `itemTitle`/`subtitle` (calendar) or `primary`/`secondary` (board/recent records) for an app-specific
presentation. Bounded widgets retain `hasMore` and show a notice when more records match; boards,
recent lists and maps also report rows hidden by their display limit. The notice is localized with
`onno.ui.messages.widget.records.truncated` (`{count}` is the number of loaded/displayed records,
not a total). `api.listCatalogPage`, `listDocumentsPage` and `listCatalogWindowPage` preserve the
`{ rows, nextCursor, hasMore }` envelope; array-only reads (`listCatalog`, `listDocuments`,
`useRecords`) remain bounded convenience reads and do not represent a complete collection.

**Typed vocabulary.** Everything an app hands the package is a typed value, never a string it
parses: entities by logical name (`"Orders"`); which records as a `where` object
(`{ posted: true, total: { gte: 100 }, status: { in: [OrderStatus.NEW] } }`, sent to the server as
JSON); formats `{ money: "USD" }`, `{ number: { decimals: 0 } }`, `{ date: "medium" }`; inputs
`"textarea"`, `"switch"`, `"image"`, `"color"`, `"map"`, …; widths `"full" | "half"`; icons
imported Lucide components (see Icons below); groupings `"status"` or `{ date: "month" }`; subtotals
`{ sum: "total", label, format }`. With the generated model all of it is checked per entity.

**Entity customization** (`EntityCustomization<E>`, one per entity in `defineApp({ entities })`): `singular` (the name of one
record as it reads mid-sentence, `"order"`: forms and tabs then say "New order" and "Order O-3" instead of the list's title), `list` (columns, labels, `where`, sort,
`groupBy`, `groupable`, `aggregates`, `filters`, `map`, `calendar` (`{ start, end?, title?, color?, mode? }`), `timeline` (`{ start, end, lane?, laneEntity?, slotMinutes?, startHour?, endHour?, … }`; drags save as ordinary record updates), `custom` view component, `selection` toolbar
component, `selectionCheckboxes`, `groupsExpanded`), `form` (`fields`: the header fields shown, in order),
`fields` — presentation only, keyed by field (`"section.field"` for line columns; `code`/`description`
too): label, hidden/hideInList/hideInForm, group,
width, input, format, `render`, placeholder, hint, `refSecondary` (one target field or several), `filterBy` for a cascading
picker, openButton/clearButton, `commandGroup` for a cell's right-click menu), `rowStyle`, `commands` (placement `"primary" | "menu" | "row" |
"hidden"`, icon — also for the built-ins `post`, `unpost`, `duplicate`, `delete`, `openInList` and
modules' `print-*`), `recordPanels`, `icon`, `comments`, `reference` (`{ secondary: ["city", "email"] }`: what every picker of this entity shows under each name; a field's own `refSecondary` wins, and without either the first informative list columns show), `relations` (a many-to-many join entity's rows edited like a tabular section and saved with the record: `{ entity: "Supplier Offers", via: "supplier", columns: ["book", "purchasePrice"] }`). Relation editors load every cursor window before enabling edits; saving therefore preserves links beyond the first 500 rows. Failed or invalid continuations never produce a partial replacement payload. The commands themselves, their inputs and
who may run them are the server's (`Commands` beans).

On a phone a list shows each record as two lines instead of a table row, from the same `columns`: an image,
the first text or reference as the title, the money column (or the only number) and the status at the right edge, the
rest below. Order `columns` so that what names the record comes first.

**Time.** `LocalTime` fields use `TimePicker`; `Instant` fields use `InstantPicker` and display in
the zone `/api/config` reports (`onno.ui.time-zone`), else the viewer's browser zone.

**`onno://` links** name what to open, not how a client shows it: `onno://documents/orders/<id>`,
`onno://documents/orders/new?customer=<id>`, `onno://documents/orders?where=<json>`, `onno://ops`.
Build them with `links` and open them with `openRoute`.

**Icons** are imported Lucide components, shipped through `@onno/ui/icons` (or import directly
from `lucide-react` when it is your dependency). Use `icon: Truck` in registrations, navigation,
and command presentation; icon name strings do not type-check. A command may choose a component
per row: `icon: (order) => order.posted ? CircleCheck : Pencil`. Without an icon a command shows its
title, never a placeholder glyph.

```tsx
import { Icon, Truck } from "@onno/ui/icons";
<Truck className="size-4" />
<Icon icon={Truck} size={14} />
```

The desktop account menu and mobile account card expose `shell.account.settings` through
`defineApp({ extensions })`. Each contribution receives `surface: "account"`.

Apps that use separate server and display clocks can supply `defineApp({ timeAxis })`.
The optional `TimeAxis` interface covers calendar bounds, server query timestamps, chart buckets,
duplicate labels and the exclusive end of a drag selection. Use stable ISO instants for bucket keys
when the display zone can repeat a local hour. Omit the option for the default date handling.

The desktop sidebar exposes `shell.navigation.actions` (buttons) and `shell.navigation.footer`
(a block, such as a sync status) through `defineApp({ extensions })`. An outlet lays its contributions
out, so they need no styling: controls sit in a row, blocks stack, and a `Section` in a stack drops its
card. `<ExtensionSlot name context layout="toolbar" | "stack" />` does the same for your own outlet.
Entity and CRM outlets remain available for actions, side panels, context menus, and chat controls.

**Roles, permissions and pages.** `RoleName` is typed from the app's Java `RoleKey` enums and
`PermissionName` from its `Permission` constants (both generated into `model.gen.ts`); add a
runtime-only role with `declare module "@onno/ui" { interface OnnoRoles { SUPPORT: true } }`. A
page's or nav entry's `roles` (compared normalized; no role passes implicitly) and `permission`
(`"settings.edit"`, …) hide it and its nav link, and `useHasRole(...)` / `useHasPermission(...)`
answer the same in a component. `model.user.permissions` lists the granted keys and
`model.user.unrestricted` is true for an app without role grants; `model.roles` lists the declared
roles (offered by `<UserAccounts />`). The server still enforces access on every call: in an app
without role grants every `permission` gate passes in the UI, including `periodClose.override`,
`processes.administer` and `crm.administer`, which the server honours only when granted explicitly.

Map widgets, map views and map fields use [OpenFreeMap](https://openfreemap.org/) by default. The
basemap loads from the network and requires no API key.

## Agent tools on a page

With agent chat and workspace access enabled, a component in the focused desktop tab can
share explicit state and offer local controls. Import `useAgentTools` from `@onno/ui`.
For example, expose a reply editor only when the user can reply.

```tsx
useAgentTools(canReply ? {
  name: "shop.reply",
  context: () => ({ conversationId }),
  actions: {
    draft: {
      title: "Add to reply draft",
      description: "Append plain text to this reply without sending it.",
      parameters: { text: "string" },
      run: ({ text }) => setDraft(previous => previous + text),
    },
  },
} : null);
```

`context` and `actions` are optional. Pass `null` to withdraw both. The shell reads context when
the user sends a message. Expose only small JSON values that may go to the model. Include the
record or conversation identity so a pending action expires when the target changes. Names must
be unique on the page. See [limits and names](../docs/HEADLESS_READ_API.md#agent-chat).

`AgentComponentTools` and `AgentScreenAction` are exported types. Every parameter is required.
Use `string`, `string[]`, `number` or `boolean` for inferred handler inputs. The server and shell
check the shape. The component checks business constraints such as valid row IDs. The commands
permission controls these actions. By default the user sees the proposed values and confirms
them. Automatic execution requires both application and user opt-in and the visible chat.
Changing tabs, unmounting or changing the exposed context invalidates pending work. A proposal
belongs to the current reply only. Reopening stored history cannot replay it.

Use this for selection, filters and drafts. Keep persistence and delivery in authorized server
commands. The [Sales ops page](../example/src/main/ui/pages/SalesOpsPage.tsx) and
[Support composer](../example/src/main/ui/pages/SupportPage.tsx) use the hook.

## Custom login page

`defineApp({ login: MyLogin })` replaces the framework's `/login` screen. The page receives
`LoginPageProps` (`methods` from `GET /api/ui/login`, a localized `?error=` message, and `from`)
and signs in with `useSignIn()`; every successful sign-in returns to `from`. Compose it from the
default parts or write anything else — it renders before sign-in, so it has no model and must not use
data hooks.

```tsx
import { Button, Input, LoginLayout, SsoButtons, useSignIn, type LoginPageProps } from "@onno/ui";

function CodeLogin({ methods, error }: LoginPageProps) {
  const signIn = useSignIn();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = (step: () => Promise<unknown>) => step().catch((e: Error) => setProblem(e.message));
  return (
    <LoginLayout error={problem ?? error}>
      <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Work e-mail" />
      {sent && <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Code" />}
      <Button onClick={() => run(sent
        ? () => signIn.method("code", { email, code })            // POST /api/auth/login/code
        : () => signIn.challenge("code", { email }).then(() => setSent(true)))}>
        {sent ? "Sign in" : "Email me a code"}
      </Button>
      {methods && <SsoButtons providers={methods.providers} />}  {/* e.g. "Continue with Keycloak" */}
    </LoginLayout>
  );
}

defineApp({ login: CodeLogin, pages: [/* … */] });
```

`signIn.method`/`challenge` call an application `LoginMethod` bean on the server (see
[`onno-auth-starter`](../onno-auth-starter/README.md#application-login-methods)); `signIn.redirect`
starts an SSO provider (OIDC/Keycloak, a connector's own flow); `signIn.password` is the ordinary
password login. A single "Sign in with Keycloak" page is
`<LoginLayout><LoginButton primary label="Sign in" onClick={() => signIn.redirect(methods!.providers[0])} /></LoginLayout>`.

## Another server

The shell reads its bootstrap from `onno-web-starter`: the session (`/api/auth/*`), the login
methods (`/api/ui/login`), the model (`/api/ui/model`), the chrome strings (`/api/config`), the
branding and the live-event stream. `defineApp({ backend })` replaces those reads, so the shell —
sidebar, workspace tabs, login screen, theme, toasts — runs on any server with a session of its own.

```tsx
import { defineApp, parseApiError, type AppBackend, type AuthUser } from "@onno/ui";

const json = async <T,>(url: string, init?: RequestInit): Promise<T> => {
  const r = await fetch(url, { credentials: "include", ...init });
  if (!r.ok) throw await parseApiError(r);
  return r.json() as Promise<T>;
};

const backend: AppBackend = {
  auth: {
    me: () => json<AuthUser>("/api/auth/me"),
    login: (username, password) => json<AuthUser>("/api/auth/login", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password }),
    }),
    logout: async () => { await fetch("/api/auth/logout", { method: "POST", credentials: "include" }); },
    methods: () => json("/api/auth/methods"),   // LoginMethods: password form, SSO buttons, demo accounts
  },
  config: { locale: "ru", messages: { "login.title": "Вход" } },
  branding: () => json("/api/branding"),
};

defineApp({ backend, pages: [{ path: "/", component: Home, label: "Home" }] });
```

Only `auth` is required. `me()` resolves `{ authenticated: false, … }` for no session and rejects only
when the server cannot answer: the shell then says so and retries, and does not sign the user out. `login()`
rejects with an `ApiError` — 401 shows `login.invalid`, any other status its own message.
`loginWith`/`challenge` back `useSignIn().method`/`challenge` when the server has such methods.
`model` describes entities for the default lists and forms; without it the model is empty, the
user holds every permission and the shell shows the app's `pages`. `config` and `branding` are a
value or a loader. Live events, notifications and presence are off. The app's own requests are
its own: on a 401 from one, call `handleUnauthorized()` to send the shell back to the login screen.
Controls, page blocks and widgets that read no entity data work unchanged; entity widgets and data
hooks need onno's REST API.

## Toasts

`toast("Saved")`, `toast.success/info/warning/error/loading(title, options)` show one; `options` take a
`description`, `action`, `cancel`, `duration`, a stable `id` to update it, and an `icon` (`false` for
none). `defineApp({ toasts })` sets how all of them look:

```tsx
defineApp({
  toasts: {
    position: "bottom-right",   // "top-center", "bottom-left", …
    density: "comfortable",     // or "compact"
    duration: 5500,
    limit: 5,
    mobile: { duration: 4000 },
  },
});
```

On a phone a toast is `compact`, takes the width of the screen and keeps clear of the bottom
navigation, the safe areas and the on-screen keyboard. `mobile` overrides single settings there; what
it omits follows the settings beside it.

## Sessions, connection and new versions

The shell handles these; an app writes nothing for them.

- **Expired session.** With unsaved edits the sign-in page covers the workspace and the form is still
  there after signing in. An app's own `login` page is used here too: sign in through `useSignIn()`,
  which knows not to navigate away, and SSO opens in a new tab.
- **Signing out**, or signing in as someone else, loads a new page in every tab.
- **Lost connection** and **a newly deployed version** show a toast. The page never reloads itself.
- **Leaving with unsaved edits** asks first. iOS does not reliably ask when an installed app is
  closed, and may drop it in the background: unsaved edits are not stored on the device.

`index.html` needs `<meta name="viewport" content="width=device-width, initial-scale=1.0,
viewport-fit=cover">` for the safe areas of phones. The server adds the manifest, icons, language and
first colours to the page, so an app's `index.html` declares none of them.

## Replace built-in components

The default UI and replacements share public controllers and bindings. Use `useRecordField` or
`RecordField` for custom editors, injected `RecordFormState` for a custom record screen, and
`useRecordForm` when creating a host from a fetched descriptor. Custom list renderers receive the
standard pagination, selection and scoped select-all callbacks. Metadata and control prop types,
`ListCell`, `RecordActions`, and the reference-picker dialog are public too.

For custom record editors, bind the control's disabled state to `useRecordField(...).disabled`.
The binding honors server-provided field restrictions, and `RecordFields` and `RecordLines`
disable protected inputs automatically.

See [the UI SDK replacement guide](../docs/UI_SDK.md) for supported boundaries and examples.

## Starter packages

Starters with screens ship them as packages next to their Java code, built on this one:
`@onno/print` (`PrintTemplates`), `@onno/crm` (`CrmInbox`, `CrmConnections`, `CrmContactDetails`,
`CrmConversationPage`) and `@onno/crm-channels` (`channelSetups`). An app adds the package to its
`package.json` and renders the components.

## Developing

Use the [intended repository development workflow](../docs/RUNNING.md#intended-development-workflow):
Vite with React Fast Refresh on port 5173 and a separate backend on 8091. Run `npm install` once
at the repository root. For frontend work with an existing backend, run only `npm run dev`.
For application Java/model changes, also use `npm run dev:backend` and `npm run dev:watch` in
separate terminals. Pages and shared `@onno/*` UI sources hot-reload without jar builds.

Run package checks from the repository root:

```bash
npm run typecheck --workspace=@onno/ui
npm run test:run --workspace=@onno/ui
npm run lint --workspace=@onno/ui
```

Gradle runs the same through `onno-web-starter`: `typecheckFrontend`, `testFrontend` and
`lintFrontend` (all part of `check`) and `buildFrontend`, which builds the default shell into that starter's jar. These are
verification and packaging steps, separate from the normal Vite edit loop.

### Storybook

Every public export has stories in `stories/` (Controls, Fields, Widgets, Lists, Records,
Collaboration, Auth, Shell, Recipes), rendered inside the shell's providers over the bookstore
example's model:

```bash
npm run storybook --workspace=@onno/ui          # http://localhost:6006, no backend needed
npm run build-storybook --workspace=@onno/ui    # static site in onno-ui/storybook-static
```

Data-bound stories replay API responses recorded from the example (`.storybook/fixtures/`) through
Mock Service Worker. After an API or model change, start the example backend
(`npm run dev:backend`) and run `npm run storybook:record --workspace=@onno/ui`, then open the
affected stories: the dev server proxies `/api` to the backend and rewrites the fixtures. A new
public component gets a story in the same change. Details: [`.storybook/README.md`](.storybook/README.md).

Where things live is walked through in [docs/UI_TOUR.md](../docs/UI_TOUR.md); the visual rules
(tokens, controls, islands, mobile) are in [DESIGN.md](DESIGN.md). Adding something apps can import
means implementing it here, then one line in `src/index.ts` (and its types in `public-types.ts`).

List selection: the header checkbox and ⌘A/Ctrl+A select every record matching the current search, filters and workspace constraints, including unloaded rows and collapsed groups. Selection loads through the scoped feed without changing the visible window. A failed request preserves the previous selection; changing the query or clearing the selection cancels a pending select-all. Shift-range selection follows loaded rows.

## Building pages: recipes and the app design guide

The package ships [`APP_DESIGN.md`](APP_DESIGN.md) (which component does what, and the few layout
rules) and finished pages in [`recipes/`](recipes): `OverviewPage`, `WorklistPage`, `AgendaPage`,
`WorkspacePage`, `VisualPage`.
Copy the nearest recipe into the app's `pages/` and replace its constants with queries. The recipes
are type-checked, linted with the app rules and shown in Storybook under Recipes/Pages.

## Linting

`eslint.config.js` lints this package with `@eslint/js` and `typescript-eslint` recommended,
`react-hooks/rules-of-hooks` (error) and `react-hooks/exhaustive-deps` (warning), plus the onno
rules in `eslint-plugin/`. Each onno rule's message states the fix:

| Rule | Catches |
| --- | --- |
| `onno/no-private-imports` | `@onno/ui/src/...` and other deep `@onno/*` paths, relative paths into `onno-ui/src`, and `lucide-react` (use `@onno/ui/icons`). |
| `onno/icon-component` | `icon: "truck"` or `icon="truck"`: icons are imported Lucide components. |
| `onno/no-raw-api-fetch` | `fetch("/api/...")`: use the typed hooks or `api` from `@onno/ui`. |
| `onno/notify-caught-error` | `toast.error(caught)` in a `catch`: report it with `notifyError` (one failed request, one toast). Package-internal. |
| `onno/button-tooltip` | A `<Button>` from `@onno/ui` with no `tooltip`: say what it does (`tooltip="Post the order and write its movements"`), or opt out with `tooltip={false}` when the label says everything. A warning, in `configs.app` too. |
| `onno/no-native-controls` | `<select>`, `<table>`, `<textarea>`, `<input>`, `type="date"`/`"checkbox"`…, `confirm()`/`prompt()`/`alert()`: the message names the `@onno/ui` component. For apps. |
| `onno/app-surface` | In class names: shadows, raw radii (`rounded-lg`), sizes off the type scale (`text-[11px]`), gradients, hex colours, `uppercase`. For apps. |
| `onno/design-tokens` | Fixed Tailwind palette colours (`text-amber-700`) and `font-semibold`/`font-bold` in class names: use semantic tokens (`text-warning-text`, `bg-success/15`) and `font-medium`. |

An app seeded by `onnoUiInit` runs these rules in `npm run build` (`npm run check` alone is faster).
An older app adds them from `@onno/ui/eslint`. ESLint is an optional peer dependency; the export imports nothing, and it does not configure a parser, so pair it with
`typescript-eslint`:

```js
// src/main/ui/eslint.config.js (npm i -D eslint typescript-eslint)
import tseslint from "typescript-eslint";
import onno from "@onno/ui/eslint";

export default tseslint.config(...tseslint.configs.recommended, onno.configs.app);
```

## Navigation composition

Sections and nested groups accept `actions`, an ordinary React node. Groups use the same `items`
shape recursively. Entity and page gates apply at every depth; denied links and empty groups are
removed. A group's `roles` gates the whole branch. Action components can use `useModel()` or
`useHasRole()` to decide whether to offer their own action; server authorization still applies.

```tsx
import { ChartColumn, ShoppingCart } from "@onno/ui/icons";
import { NewOrderButton } from "./components/NewOrderButton";

defineApp({
  pages: [{ path: "/sales-report", component: SalesReportPage }],
  navigation: [{
    title: "Sales",
    icon: ShoppingCart,
    actions: <NewOrderButton />,
    items: ["Orders", "Customers", {
      title: "Reports", icon: ChartColumn,
      items: ["/sales-report"],
    }],
  }],
});
```

A section folds under its title; `collapsible: false` makes the title a plain caption, and
`pinned: "bottom"` keeps the section under the account while the rest of the menu scrolls.
`useSidebar()` returns `{ expanded, setExpanded, toggle }` for a page or extension that shows or hides
the desktop sidebar itself.

Active links reveal their ancestor groups. Groups use keyboard-accessible disclosure buttons;
section actions are separate controls and do not toggle the group. The mobile More menu renders
the same tree and actions. Its bottom tabs use the first four leaf destinations, respecting
`mobileOrder`; groups themselves do not become tabs.

For a different layout, register `navigationComponent: AppNavigation`. The component receives
`NavigationProps`: the permission-filtered `navigation` tree, `activePath`, `mobile`, and optional
`header`/`footer` nodes containing the desktop home, account and notification controls. It replaces
the desktop navigation and the navigation body in the mobile More menu; the phone's bottom bar
and outer menu/account controls remain managed by the shell.

```tsx
import {
  Navigation, NavigationSection, NavigationGroup, NavigationLink,
  DefaultNavigation, type NavigationProps,
} from "@onno/ui";

export function AppNavigation({ navigation, header, footer }: NavigationProps) {
  return <Navigation>
    {header}
    <NavigationSection title="Shortcuts" actions={<NewOrderButton />}>
      <NavigationLink entity="Orders" />
      <NavigationGroup title="Reports">
        <NavigationLink path="/sales-report" label="Sales report" />
      </NavigationGroup>
    </NavigationSection>
    <DefaultNavigation sections={navigation} />
    {footer}
  </Navigation>;
}
```

`NavigationLink` resolves entity/page gates and uses the shell's normal dispatcher and dirty-form
guard. Custom group/link components share active-route expansion. `DefaultNavigation` renders an
already resolved tree. Put any React components between these blocks; no component registry or
`defineNavigation` wrapper is needed. `NavigationSection collapsible` folds under its title and remembers the choice. The default
desktop sidebar has two outlets above the account: `shell.navigation.footer` (a stacked block, such as a
status or a usage meter) and `shell.navigation.actions` (a row of buttons). See `example/src/main/ui/components/AppNavigation.tsx`.


## UI flavors

By default the shell uses the app's configured palette (`onno.ui.branding`) and system type. To opt
into Phase, onno's own look, add one property to the app declaration:

```tsx
import { defineApp } from "@onno/ui";

defineApp({ flavor: "phase" });
```

Phase brings Onest, tighter corners and an ink and lime palette for light and dark modes. It
replaces the palette from `onno.ui.branding` and keeps the app name, logo, mark and favicon. The
sidebar, permissions, actions, tabs and phone navigation are the same in both flavors. Omit
`flavor` or set it to `"standard"` for the usual look.

The [bookstore](../example/README.md) previews Phase at `/#phase`. The framework never reads a
flavor from the URL.

## Dev proxy and consumer applications

The example's root development commands are documented in [Running & verifying](../docs/RUNNING.md).
Set `ONNO_BACKEND` to point its frontend to a backend other than port 8091. The preset proxies API,
auth, SSE and default `/ui/branding` assets.

A standalone consumer app runs `npm run dev` in its own `src/main/ui`. The preset defaults to
backend port 8080 unless configured; this repository's example explicitly defaults to 8091.

For framework contributors, the [component organization](DESIGN.md#component-organization) describes
the internal folders. Application imports continue to use the public `@onno/ui` entry point.

### Sorting table columns

Click a column header to order ascending, click again for descending, and a third time to remove
that criterion. An ordinary click replaces the other criteria; Shift+click adds a column at the
next priority or changes an existing criterion without dropping the others. Header arrows show
direction; header numbers show priority. Changing a direction keeps its priority; removing
and re-adding a column with Shift places it last.
The same headers work in flat and grouped lists, embedded lists and reference-picker tables.

Catalogs without an explicit sort open alphabetically by description. Text comparison ignores
case; reference columns use the viewer-visible target label and enumerations use their labels,
rather than UUIDs. Numbers, dates and booleans keep their native ordering. Nulls come last.
Sorting runs on the server before pagination, including backward and focused windows.

List customizations, `EntityList`'s `sort`/`defaultSort`, and its `onSortChange` support ordered
comma-separated fields, e.g. `sort: "status,-total"` (status ascending, total descending).
The full criteria sequence survives URL sharing, refresh, grouping and controlled state.

When a date column explicitly displays only a calendar day (`format: { date: "medium" }`),
its sort also compares local calendar days: subsequent criteria order records within the day.
Date-time columns retain timestamp precision.

Date-only Instant sorting passes the column's display time zone with the day criterion
(`field:day@Zone/Name`). Local calendar dates are never shifted. PolyRef sorting resolves all
declared target types under their own read permissions rather than ordering encoded ids.

Text sort keys ignore case and fold Russian `ё` (including its decomposed spelling) to `е`.
Equal labels retain the following sort criteria and the unique row-id tiebreaker; this same SQL
key is used for ordering and cursor comparisons on H2 and PostgreSQL.
PostgreSQL uses the built-in ICU root collation (`pg_catalog."und-x-icu"`) when available.
Russian case folding also works on databases created with the binary `C` locale.

### Record numbers

Default UI lists and record labels omit leading zeros in codes and document numbers
(`CON-00000001` → `CON-1`). This is presentation only: persisted values, API payloads,
server sorting, filters and pagination cursors retain the original identifiers. Authored cell
renderers and explicit value formats keep control of their own presentation.

Custom React labels can use the same formatter: `import { formatRecordNumber } from "@onno/ui";`
and `formatRecordNumber(order.number)` (also accepts catalog codes). Format only the identifier,
not the whole label or a business description.

### Information registers

Readable information registers appear in default navigation, grouped by context, at
`/information-registers/{name}`. Authored navigation can name their logical name (for example
`"Book Prices"`), and ordinary entity list customizations apply by that name. The standard surface
is read-only: no record form, New, Edit, Delete, balance or turnover actions. Periodic registers
offer History (with a period range) and Latest values as of the end of a selected local date.
Both modes use a scoped keyset feed, including sorting and authored filters.
The tab route stores a dated slice as `?mode=latest&at=2026-11-16` (a local calendar date).
Reload, copied links and Back/Forward restore it alongside the list's filters and sort.
History removes `mode`/`at`; non-periodic registers ignore them. Unknown modes and invalid dates
fall back to History without sending `at`; `mode=latest` without a date uses today locally.

Media uploads are bound to persisted records. Custom upload controls supply an owner with the exported
`uploadMedia(file, { kind: "catalogs", name: "Books", id })` (it returns the `StoredMedia` whose
`url` the field stores); a new record must be saved first, and Duplicate starts with its media
fields empty. Private storage implements `MediaStorage.load`. Dedicated record APIs may contribute `MediaOwnerPolicy`. See
[media ownership and migration](../docs/MEDIA_UPLOADS.md#record-ownership-and-migration).

A failed request of the `api` layer rejects with an `ApiError`: `status`, the problem's stable
`code`, `fieldErrors`, `formErrors`, a command rejection's `feedback`, and `detail` — the server's
message only when it says something specific (absent for a bare status, a title-only problem or a
hidden 5xx). A component that calls an endpoint with its own `fetch` decodes the failure the same way
with the exported `parseApiError(response)`, and shows `detail` when present, else its own localized
text. A 5xx without a reason of its own carries the localized `error.unexpected` text as `message`. See [HTTP errors](../docs/HEADLESS_READ_API.md#http-errors-and-domain-exceptions).
