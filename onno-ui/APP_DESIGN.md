# Designing an app on `@onno/ui`

The look is already decided: type, colour, spacing, radius, dark mode, phone layout. A page decides
**what is on it and in what order**. If you are choosing a colour or a border, a part below already
does it.

## 1. Copy the nearest page

`node_modules/@onno/ui/recipes/`: copy one into `pages/`, replace its constants with queries, delete
what the page does not need.

| Recipe | Shape |
| --- | --- |
| `OverviewPage.tsx` | figures, what needs attention, what is next, how full things are |
| `WorklistPage.tsx` | search and filters, grouped table that becomes stacked rows on phones |
| `WorkspacePage.tsx` | one record: state and next action, its parts, history, facts, an action dialog |

An entity's own records are `<EntityList entity="Orders" />`; its form is the default or
`RecordPage`. Do not rebuild either.

## 2. Use the part that exists

| You need | Use |
| --- | --- |
| page frame, columns | `Page`, `Row widths={[2, 1]}` |
| a block with a title | `Section` (`flush` around a table or list) |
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
| a form row | `Field` around one control; `FieldGrid` for pairs |
| confirm or ask before acting | `ActionDialog` |
| loading, error, empty | `QueryState`, or pass the query to `DataTable rows` |
| a message in the content / after an action | `Notice` / `toast` |
| icons | `@onno/ui/icons` |

Something is missing (a seat map, a floor plan)? Write that one component from the tokens: `bg-card`,
`bg-muted`, `border-border`, `text-foreground`, `text-muted-foreground`, `bg-success/10
text-success-text`, `rounded-panel`, `rounded-field`, `rounded-pill`, `text-xs`/`sm`/`base`/`2xl`,
`font-medium`. Keep everything around it standard.

## 3. Compose with intent

- **Lead with the decision.** The first thing on a page is what the user came to act on. A figure
  nobody acts on does not get a tile.
- **One primary button per page**, in `Page actions`, named with a verb ("New booking"). The rest are
  `variant="outline"`; rare ones go in a `ResponsiveActionPanel`.
- **Wide column for work, narrow for reference**: `Row widths={[2, 1]}`. Never three columns of cards.
- **Show at most five filters.** Search covers the rest.
- **Colour means state.** Most of a page is neutral; a tone marks what is late, blocked or done.
- **Say each thing once.** No subtitle that repeats the title, no card inside a card, no icon that
  adds nothing, no hint under an obvious field.
- **Empty is a real state.** Say what will appear and offer the next step.
- **One language**, sentence case, the user's words rather than field names. Pass `tooltip` to a
  `Button` whose effect its label does not say, else `tooltip={false}`.

## 4. Check

`npm run check` enforces the parts and tokens. Then look at each page with realistic data (long names,
zero rows, many rows) at 1280 and 390 pixels wide, in light and dark.
