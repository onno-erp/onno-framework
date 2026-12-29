# Designing an app on `@onno/ui`

The parts already look right: type, colour, spacing, radius, dark mode, phone layout. Standard parts
alone make a tidy app that nobody remembers, so an app needs both halves: **standard parts for the
routine screens, and one or two signature screens** designed for what this app is about (section 3).

## 1. Copy the nearest page

`node_modules/@onno/ui/recipes/`: copy one into `pages/`, replace its constants with queries, delete
what the page does not need.

| Recipe | Shape |
| --- | --- |
| `OverviewPage.tsx` | figures, what needs attention, what is next, how full things are |
| `WorklistPage.tsx` | search and filters, grouped table that becomes stacked rows on phones |
| `AgendaPage.tsx` | things to pick, by day: large dates and times, a card each |
| `WorkspacePage.tsx` | one record: figures, stage, next action, its parts, history, an action dialog |
| `VisualPage.tsx` | a thing people picture, drawn: tabs, figures, an interactive drawing, details |

An entity's own records are `<EntityList entity="Orders" />`; its form is the default or
`RecordPage`. Do not rebuild either.

## 2. Use the part that exists

| You need | Use |
| --- | --- |
| page frame, columns | `Page` (`status` = the record's badge, `tabs` = its views), `Row widths={[2, 1]}` |
| views of one record | `Tabs`, in `Page tabs`; `Segmented` only switches something inside a toolbar |
| a record's key figures, its stage | `Figures`, `Steps`, together in one `Section` at the top |
| a block with a title | `Section` (`flush` around a table or list; `variant="plain"` without the card, the default in an extension outlet beside a record) |
| headline figures | `StatRow` of `Stat` (all with a trend, or all without) |
| a table | `EntityList` for records, `DataTable` for computed rows |
| search and filters | built into `EntityList`; `FilterBar` beside a `DataTable` |
| a short list | `ItemList` + `Item` |
| a status | `Badge tone="success"` (`neutral`, `info`, `success`, `warning`, `danger`) |
| label/value pairs | `Facts` |
| how full, how much is spent | `Meter` |
| charts | `Chart`, `Sparkline`, `Gauge`, with `TimeRange` for the period |
| a dropdown | `SelectField`; `RefSelect` for records; `Segmented` for 2 to 4 short options |
| dates and times | `DatePicker`, `DateTimePicker`, `TimePicker` |
| a search box | `SearchInput` (it has its own X) |
| an X or a small icon inside a control | `ClearButton`, `FieldButton` |
| the parts of a custom option list | `optionRowClass`, `OptionGroupLabel`, `OptionListMessage` |
| waiting inside a control or a row | `Spinner` |
| the letters of a missing photo | `initials` |
| a form row | `Field` around one control; `FieldGrid` for pairs |
| confirm or ask before acting | `ActionDialog` |
| loading, error, empty | `QueryState`, or pass the query to `DataTable rows` |
| a message in the content / after an action | `Notice` / `toast` |
| icons | `@onno/ui/icons` |

Something is missing (a seat map, a floor plan)? Write that one component from the tokens: `bg-card`,
`bg-muted`, `border-border`, `text-foreground`, `text-muted-foreground`, `bg-success/10
text-success-text`, `rounded-panel`, `rounded-field`, `rounded-pill`, `text-xs`/`sm`/`base`/`2xl`/`display`,
`font-medium`, and `seriesColor(n)` for categories.

## 3. The signature screens

Before the first page, name the object this app is about and the one or two screens its users live
in. Those get their own component; settings, reference lists and reports stay standard.

**Draw the object, not a grid that stands for it.** A rack has posts and beams, a floor has walls and
doors, a trip has two ends and a line between them. People should recognise it with the labels
covered. Give it the width of the page: small and centred in an empty card is the usual failure.

**Give it a clear first thing to read.** One element per card or page is `text-display` or `text-2xl`:
the time, the date, the amount someone looks for. Its label is `text-xs text-muted-foreground` right
beside it. When everything is 14px, nothing is designed.

**Use colour for whose or which.** `seriesColor(1..8)` for organisations, products or teams, the same
number everywhere in the app. Solid is settled, dashed with `seriesColor(n, 0.15)` is provisional.
Free or empty is an outline, never the loudest colour.

**Make it work as a control.** Pointing at a part names it in a fixed line (nothing jumps), selecting
opens it, and the legend counts each category and filters by it. Parts are buttons with an
`aria-label`, reachable by keyboard.

**Cards to pick, a table to compare.** A list people scan for one thing (today's trips, visits,
deliveries) is `AgendaPage`: one card each, two or three strong facts, how full it is. A list they
sort, filter by column or total is a table. Do not put a few rich things into thin table rows.

## 4. Compose with intent

- **Lead with the decision.** The first thing on a page is what the user came to act on. A figure
  nobody acts on does not get a tile.
- **One primary button per page**, in `Page actions`, named with a verb ("New booking"), last. At most
  two more beside it, `variant="outline"`; the others go in a `ResponsiveActionPanel` (five buttons
  fill half a phone screen).
- **A record opens on its answer.** `Figures`, `Steps` and the drawing or parts come first; settings,
  history and rarely read facts are further `Tabs`.
- **Fold repeats.** Five alerts of one kind are one line with a count, not five rows.
- **Wide column for work, narrow for reference**: `Row widths={[2, 1]}`. Never three columns of cards.
- **Show at most five filters.** Search covers the rest.
- **A tone means state** (late, blocked, done); a `seriesColor` means category. The rest is neutral.
- **Say each thing once.** No subtitle that repeats the title, no card inside a card, no border around a title, no icon that
  adds nothing, no hint under an obvious field.
- **Empty is a real state.** Say what will appear and offer the next step.
- **One language**, sentence case, the user's words rather than field names. Pass `tooltip` to a
  `Button` whose effect its label does not say, else `tooltip={false}`.

## 5. Look at it

`npm run check` enforces the parts and tokens; it cannot see. Open each page with realistic data (long
names, zero rows, many rows), take a screenshot at 1280 and 390 pixels wide, in light and dark, and
answer honestly:

- What do I read first? Is it what the user came for?
- With the text covered, could I tell what this app is about on its signature screens?
- Is anything tiny in a large empty area, stretched across the page for no reason, or cut off?
- Do three things in a row look equally important? Make one of them larger or remove two.

Fix the worst answer and look again. Give the signature screens at least two such rounds.
