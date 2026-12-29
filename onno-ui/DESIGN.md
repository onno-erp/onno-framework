# Frontend design system

The conventions and canonical components of the onno SPA. **Rule zero: reuse a canonical component
before writing a new one.** Every view/mode switcher is the same `Segmented`, every overlay is the
same `FacetSheet`, every ref picker is the same `RefSelect` — a second lookalike implementation is a
bug, not a variation. If a primitive is missing a feature, extend it in place.

Paths below are relative to `src/`.

> **Keep this current.** New reusable component, token, or convention → add it here in the same PR,
> with a story in `stories/` (`npm run storybook`) showing its states in light and dark.

App authors read [`APP_DESIGN.md`](APP_DESIGN.md), the short version shipped in the package. Keep its
component table and `recipes/` in step with the exports.

## Component organization

Components in `src/components/` are grouped by responsibility. Keep helpers and styles beside
their owning component, and keep shared primitives independent of business components.

| Directory | Owns |
| --- | --- |
| `ui/` | Shared visual primitives and overlays. |
| `fields/` | Business field editors and reference displays. |
| `entities/` | Record forms and tags. |
| `lists/` | Entity/register lists, grouping, selection and filter helpers. |
| `maps/` | Map rendering, editing and list/map adapters. |
| `widgets/` | Charts, calendars, boards, settings and task surfaces. |
| `shell/` | Navigation, account controls, mobile layout and updates. |
| `collaboration/` | Comments, presence and notifications. |
| `auth/` | Login, passwords, SSO and user administration. |
| `actions/` | Record actions and command input dialogs. |
| `pages/` | Composable page blocks and their error boundary. |

Import public components through `@onno/ui`; these directories are internal implementation details.
The exports in `src/index.ts` remain the stable entry point for applications.

## Tokens (`index.css`, exposed via Tailwind)

- **Radius, three tiers** — `rounded-pill` (9999px: compact actions, chips, badges, segmented
  triggers), `rounded-field` (0.5rem: inputs, selects, rows, compact event blocks), and
  `rounded-panel` (0.75rem: cards, the content panel, popovers, menus, dialogs). Compatibility aliases
  `rounded-control` = `rounded-pill` and `rounded-card` = `rounded-panel` remain, but prefer the
  self-explanatory names in new code. Never use the pill tier for a panel, table/grid viewport,
  calendar lane/event rectangle, generic row, error/empty-state box, or skeleton bar.
- **Typography** — SF Pro Text/Display (system fallback), regular 400 and medium 500 only, with
  `-0.15px` tracking. Use only the 12px, 13px, 14px and 24px scale steps, plus
  `text-display` (32px) for the one figure, time or date a page or card is about, and
  `text-dialog` (16px) for a modal's title. Do not pass `text-dialog` through `cn()` beside a text
  colour: `tailwind-merge` takes it for one and drops it.
- **Text hierarchy** — `foreground`, `muted-foreground` and `text-tertiary`, all readable (4.5:1 or
  better) on the canvas and on a card in both themes. Hierarchy comes from these and from weight
  400/500, not from a second typeface or size.
- **Surfaces** — `canvas` is what the shell stands on (sidebar, tab strip, login); `background` and
  `card` are the content panel and what lies on it; `popover` is the raised level of every
  transient overlay. The neutrals share one cool, barely saturated hue (230) in both themes. In
  dark mode a higher surface is lighter; in light mode the content is white on a grey canvas.
- **Brand colour is rare** — `primary` is for the one filled action, links, focus, selection and
  drag targets. Navigation, tabs, filters and hover are neutral (`foreground/5`).
- **Icons** — 16px in navigation and 20px as the standard card/dialog icon.
- **Colors** — semantic vars (light + dark) plus `--chart-1..8`. Overridable at runtime through
  `onno.ui.theme.*` → `/api/theme` → CSS vars (`providers/theme-provider.tsx`). Never hardcode a
  hex; widgets use `hsl(var(--primary))` etc. Status colours are tokens too: `success`,
  `warning`, `destructive` for tints (`bg-warning/10`, `border-success/30`), their `-text` shade for
  readable text on the page (`text-warning-text`, `text-success-text`, `text-destructive-text`,
  `text-info-text`) and `-solid` for filled buttons (`bg-success-solid`). Never a Tailwind palette
  class (`text-amber-700`) or `font-semibold`/`font-bold`: `onno/design-tokens` rejects both.
- **Light/dark mode** — read it from `useTheme().resolvedTheme` (`providers/theme-provider.tsx`),
  which follows an OS change while the theme is `system`. Never query `prefers-color-scheme`
  yourself: a private read misses the change.
- **Breakpoints** — one device class for the whole UI: `useViewport()` (`lib/viewport.ts`) is
  `mobile` below 768px, `tablet` from 768px, `desktop` from 1024px — Tailwind's `md` and `lg`.
  Page `Row`s, the calendar, facet overlays, windows, and the mobile boundary of `AppShell` all
  switch on it (`useShellLayout()` in `views/app-shell.tsx` keeps the desktop workspace at `tablet`
  widths when `(pointer: fine)` matches); never classify the screen with your own width media query
  or a fixed screen-width comparison (`innerWidth < 600`; measuring geometry against the screen edge
  is fine). CSS that changes with the device class uses `md:`/`lg:` (or `max-md:`/`max-lg:`; a
  hand-written `@media` uses the same `not all and (min-width: 768px)` form), which switch at the
  same widths. `sm:` (640px) is not a device-class boundary: keep it to fitting content to the
  available width (padding, columns, dialog widths), never to switching between phone and tablet
  behaviour.

## Surfaces

The shell is a canvas with one hairline-bordered content panel per workspace pane
(`data-workspace-panel`: `rounded-panel border bg-background`). The sidebar and the tab strips lie
directly on the canvas, without their own borders or fills. A phone has no panel: its page is
`background` from edge to edge.

Inside the panel, content is flat. A default list or record fills it edge to edge and separates its
parts with hairlines; it does not draw a card in the panel. A page made of blocks uses cards
(`Section`, `Card`: `rounded-panel border bg-card`, **no shadow**), one level deep. Transient
overlays (popover, menu, select, tooltip, dialog, drawer, window) use `bg-popover shadow-raised`; nothing else has
a shadow except the Segmented active pill and the floating bottom tab bar.

Each surface contains its own failures (`lib/error-boundary.tsx`) and a route surface owns its
scroll: it scrolls internally (virtualized), the page body does not scroll horizontally or
double-scroll.

### Extension outlets

An outlet decides how contributions sit, so an extension looks native without styling itself:
`ExtensionSlot layout="toolbar"` is a wrapping row of controls beside the host's own, `"stack"` is
one contribution under another. A stacked outlet hands its `Section`s the `plain` variant (title over a
hairline, no card) through `SectionVariantContext`. The defaults per outlet are in
`lib/ui-extensions.tsx`; a new framework outlet adds its layout there and a row to the table in
`docs/EXTENDING.md`.

## Lists

`components/lists/entity-list.tsx` is *the* list: framework-owned toolbar (search, filters,
sort, group-by), keyset infinite scroll, virtual
windowing, context menu, batch actions. Server search spans every non-secret column — scalars as
text, `Ref<>` by target display value, enums by label (`Searching.java`). Custom bodies are a list's
`custom` view component (or `EntityListView`'s `renderer`) — the toolbar and feed stay framework-owned,
the renderer only draws rows.

Composed workspaces may pass `EntityListView.initialPage` to reuse a server bootstrap response.
It contains the feed URL, the effective query (sort/search/filters, without cursor/limit/count),
rows, total, and next cursor. The host consumes it once only when the feed and query match; changed
filters and live refreshes still fetch normally. Do not render unverified bootstrap rows or treat
this as a cache shared between users or workspaces.

An app's own components render only inside the authenticated shell — app code never runs data
reads on the login screen; protected reads belong inside the component lifecycle.

Custom list renderers receive optional `hasMore`, `loadingMore`, `loadMoreFailed` and `loadMore()`
props. A renderer with its own scrolling pane must call `loadMore()` near that pane's bottom and
provide an accessible load-more/retry button (disabled while loading). Stop automatic retries after
`loadMoreFailed`; an explicit retry uses the same cursor. The host retains the scoped feed, filters,
query generation, row deduplication and loading guard. Do not fetch the entire catalog in a renderer.
The host shows a "Loading more…" status below the renderer while a next window loads; a renderer
that draws that feedback inside its own pane opts out with
a static `ownsLoadingMore = true` on the view component (`ListRendererComponent`).

`EntityListView` props beyond `list`/`renderer`/`toolbarPlacement` — `initialPage`, `toolbarFooter`,
`toolbarContent`, `headerExtra`, `queryParams`, `refreshKey` and `toolbarOptions` (including
`filterSidebar`, the docked filter rail beside a custom workspace), and the per-tab `route` — are **host-internal**: they serve
first-party composed workspaces (the CRM inbox). They may change in any release; app components
should not rely on them.

Selections larger than the server's 500-id per-request safety cap are split sequentially by the
shared API client and folded into one batch summary; screens must not implement their own chunking.
On its own route a list is full-bleed: the toolbar, the header and the rows run to the panel's edges.
Embedded in a page with `EntityList` it is one card, toolbar included, with no outer spacing; the
surrounding page region owns sibling gaps and content insets. Rows have no zebra; hover is a neutral
overlay above the row's own background, so a `rowStyle` tone survives it. When the toolbar is tight,
secondary commands show only their icon, with the label in the tooltip; one without an icon keeps its
label. Filter chips that do not fit beside the title and the actions fold into the one `FilterMenu`, with
the set filters as `FilterChips` under the toolbar, and come back when there is room. A list with nothing
to show says whether nothing was recorded or nothing matched, and then offers to clear the search or the
filters. Text cut off in a cell shows in full on hover (`overflow-tip.tsx`), without a tooltip per cell.

Avatars: DiceBear 10 `glass` is the default (`presence-avatars.tsx#glassAvatar`);
avatars in lists have no border; face-piles keep one to separate the overlap.

Status colours: a cell whose logical row carries `FieldColor` renders a small dot in that colour and
the label as ordinary text (`enumDotStyle`, `utils.ts`) — emitted for `@EnumLabel(color)` enums AND
catalog refs whose target has a `color` attribute (column-name convention, like `avatar_url`). Group
headings use the same dot. Many filled pills in a column would outshout the data; `Badge` stays the
one status of a page or record header and of entity tags. The ref picker
(`ref-select.tsx#RefRow`) shows the same colour as a `size-2.5` dot before the option label (avatar
wins when both exist), and so do enum choices in a form (`select-field.tsx#OptionLabel`).

Cell menus: a column whose field customization names a `commandGroup` opens ONLY that
command group, flat, on cell right-click (`rowMenu.only` in `entity-list.tsx`); the rest
of the row keeps the full context menu. Flat table view only.

## Charts & dashboards

`components/widgets/chart.tsx` + `lib/time-range.ts` + `lib/aggregate-data.ts`:

- Auto-granularity uses minute buckets through 6h, hour through 2d, day through 70d, week through
  300d, then month. The shared time-range footer displays the resolved interval and lets the viewer
  override it for every auto-bucketed chart; authored fixed buckets stay fixed.
- Date-bucketed axes are **zero-filled** server-side; pies drop zero slices.
- One grafana-style time picker (`TimeRange`, presets `15m…1y,all`, default 30d) drives all
  charts on a board (`providers/time-range-provider.tsx`, persisted).
- Axis labels are real dates per granularity ("HH:mm", "MMM d", "MMM yyyy") — never "Wk 1".
- Legend entries toggle series (hidden ones stay greyed in the legend).
- Chart headlines show additive period totals for grouped `count`/`sum`; grouped
  `avg`/`min`/`max` omit the figure rather than summing non-additive buckets.
- Stat tiles compare **vs the previous period of equal span** (`components/widgets/stat.tsx`), disabled for
  unbounded ranges.

**Loading, failed and empty are three states.** A data component never draws "No data yet", "No
records" or `0` for a read that has not answered or that failed: those are answers. Loading is a
`WidgetSkeleton` sized like the content; a failed read is a `WidgetError` in the component's own
space with a retry (`components/widgets/widget-state.tsx`; lists use `ListLoadError`); only a read
that answered with nothing shows the empty text. Component reads are silent (`{ silent: true }`), so
a failing dashboard shows each failure in place instead of a stack of toasts, and a failed
background refresh keeps the last good data on screen. `useAggregateBuckets` returns `null` while
loading and buckets marked `failed` (with `retry`) on failure; `useEntityRows` carries `status`.

## Performance

- A scroll event must not re-render the list. The virtual window moves in steps (`WINDOW_STEP` in
  `entity-list.tsx`) and `ListCell` is memoized, so between steps nothing renders and at a step only
  the entering cells do. Keep row and column objects stable; `tests/entity-list-window.test.tsx` guards it.
- Hover, active and reveal states are CSS, never React state. Animate `transform` and `opacity`; the
  only layout animation is `ExpandSurface` (the sidebar, the filter tray): the room it takes animates,
  its content neither moves nor changes size. Do not collapse anything into a narrower version of itself.
- The default shell has a size budget (`npm run test:bundle`); heavy widgets load on first render.

## Canonical component inventory

| Component | Path | Use for |
| --- | --- | --- |
| `Segmented` | `components/ui/segmented.tsx` | Every mutually-exclusive view/mode switcher. Documented exception: tool palettes. |
| `AnimatedNumber` | `components/ui/animated-number.tsx` | Formatted KPI/count/stat values that should replay the shared character pop-in when replaced. |
| `NotificationBadgeMotion` | `components/ui/notification-badge-motion.tsx` | Unread dots/count pills that slide and pop when the unread count increases. |
| `Toaster` / `toast` | `components/ui/toast.tsx` | The single shadcn-style Base UI toast host and global manager: large themed surfaces, typed title/message/detail hierarchy, semantic icon wells, actions, swipe dismissal, and an animated stack. `defineApp({ toasts })` sets edge, density, duration and limit, with `mobile` overrides; phones default to `compact`. |
| `Drawer` | `components/ui/drawer.tsx` | The canonical shadcn-style Base UI drawer composition (portal, backdrop, viewport, popup, content); use it for notification and edge panels instead of hand-rolled fixed overlays. |
| `DrawerTitleBar` | `components/ui/drawer.tsx` | The head of a side drawer (history, notifications): the dialog title size, optional actions and the dialog's close button. |
| `ChromeButton` | `components/shell/chrome-button.tsx` | Every icon button on the window canvas (sidebar toggle, back/forward, new tab, notifications): 28px, one hover, a tooltip that is also its name. |
| `useViewport` | `lib/viewport.ts` | The shared device class (`mobile` / `tablet` / `desktop`): page `Row`s, the calendar, facet overlays, windows, and the mobile boundary of `AppShell` (`useShellLayout` adds `(pointer: fine)` at `tablet` widths) switch on it. |
| `BottomTabBar` | `components/shell/mobile-shell.tsx` | The tabs of phones and tablets: a floating translucent island (`bg-popover/80`, blur, `shadow-raised`) with a sliding neutral pill. See "Bottom tab bar". |
| `useSlidingPill` | `lib/use-sliding-pill.ts` | The pill that slides to the active option, shared by `Segmented` and `BottomTabBar`. |
| `PhoneListBar` / `PhoneRowCells` | `components/lists/phone-list-bar.tsx`, `components/lists/phone-row.tsx` | A list's head and rows on a phone. See "Lists on a phone". |
| `FacetSheet` / `useFacetOverlay` | `components/ui/facet-sheet.tsx` | Responsive overlay: bottom sheet (phone) / modal (tablet) / popover (desktop), from `useViewport`. |
| `Popover`, `Tooltip`, `HintIcon` | `components/ui/*` | Anchored overlays; `HintIcon` is the authored "?" help glyph. |
| `SearchInput`, `FieldButton`/`ClearButton`, `optionRowClass`/`OptionGroupLabel`/`OptionListMessage`, `Spinner`, `initials()` | `components/ui/*`, `lib/*` | The small parts of a search box, a button inside a field, an own option list, a busy glyph and an avatar fallback. Fields draw their frame, hover and focus ring from `ui/field-frame.ts`, never on their own; a field button names itself with a native `title`, since a grid holds hundreds. All but the frame are exported; starters and apps use them instead of drawing their own. |
| `Button`, `Input`, `Textarea`, `Checkbox`, `Switch`, `Label`, `Badge` | `components/ui/*` | Form controls & pills. `Badge tone` is the status chip (`neutral`/`info`/`success`/`warning`/`danger`); `color` is for a configured hex. |
| `ColorPicker` | `components/fields/color-picker.tsx` | Hex color fields: canonical text input plus `react-colorful` popover, or a compact swatch (`compact`) with `onCommit` for dense rows; exported to applications. |
| `Select` | `components/ui/select.tsx` | Single-choice dropdown that ticks the current choice at the row's end, as menus do, text labels for enum values, and an accent highlight on focus. Bottom sheet on phones, centred list over a backdrop on tablets, anchored popover on desktop. It opens at the current choice. `SelectTrigger onClear` adds the clear button for an optional choice. |
| `RefSelect` | `components/fields/ref-select.tsx` | Searchable ref picker: server typeahead, avatars, cascading `filterBy`, quick-create, and an accessible clear choice for nullable fields. A server-flagged `_recent` head of the options sits under a muted "Recent" label, ruled off from the rest. Under each name one muted line tells records apart: the field's `refSecondary`, else the target's `reference.secondary`, else the first two informative columns of its list, else its code, formatted as list cells. Focus stays in the search box (arrows, Enter); "Show all…" and "New" are pinned below the options; a failed search offers a retry. Entity forms add inline icon buttons (`size-6`, muted, `hover:bg-accent`) left of the chevron: open the selected record (`ExternalLink`, `onno://` hand-off) and clear (`X`); they sit beside the trigger, never inside it (#409). Exported from `@onno/ui` with `allowCreate`, `disabled`, `placeholder`, `valueLabel`, `id`/`aria-*` and a trigger `className`. |
| `Card` | `components/ui/card.tsx` | Card surface (no shadow). |
| `Avatar` / `PresenceAvatars` | `components/ui/avatar.tsx`, `components/collaboration/presence-avatars.tsx` | Avatar primitive; face-pile + dicebear default. |
| `Calendar`/`RangeCalendar`, `DateInput`, `DatePicker`, `DateTimePicker`, `DateRangeFacet`/`TimeRangeFacet` | `components/ui/calendar.tsx`, `components/ui/date-input.tsx`, `components/fields/date-picker.tsx`, `components/fields/date-time-picker.tsx`, `components/lists/date-range-facet.tsx` | The single date/time-picking system, from form field to filter chip. A field reads as one date at the text inset of an `Input`; it clears with `ClearButton` (also half typed, never when required), takes a pasted date, and names its zone inside the field (`zoneLabel`). Its popover has the calendar, for a date-time also typed hours and half-hour slots, and a footer with Clear and Today / Now. A day closes a date field; a date-time stays open for the time. Filter chips are a sheet on phones, a modal on tablets. |
| `AgentBar` / `AgentTabs` | `components/shell/agent-bar.tsx` | The agent strip on the canvas under the content panels: open chats, `Agent`, history. Its chips are the workspace tabs' twins (28px, same fills and close button); the sidebar runs past it to the bottom edge. |
| `ExpandSurface` | `components/ui/expand-surface.tsx` | A column (`axis="x"`, `size`) or row (`axis="y"`) that opens and closes in place; its content stays mounted, fixed in size and unreachable while closed. Timing: `--resize-dur`, `--resize-ease`; off for reduced motion. |
| `FilterMenu` / `FilterChips` | `components/lists/filter-menu.tsx` | All of a list's filters behind one button (or F): onno's `DropdownMenu` with a submenu of ticked choices per filter, staying open while several are set; one-choice filters switch in place (`list: true` keeps one whose choices come and go a submenu). `state` (`"loading"`, `"failed"`, `"empty"`) keeps a filter without choices in the menu, saying why. Set filters sit in a tinted tray under the toolbar as `Label · is · value · ×` with a plus for another. Chips keep the order they were set in. Every list takes it with `listFilters: "menu"` in `defineApp`, one list with `toolbarOptions.filterMenu`, the CRM inbox with `toolbar.filterMenu`. |
| `ContextMenu`, `DropdownMenu` | `components/ui/context-menu.tsx` | Every menu. `ContextMenu` opens at the pointer, from the keyboard and from its own `ContextMenuButton` ("…"); `DropdownMenu` hangs from a button. Both take the same rows: `ContextMenuItem` (`closeOnSelect={false}` keeps the menu open), `…CheckboxItem`, `…Label`, `…Separator`, `…Shortcut`, `…Search` (a field that narrows the rows), `…Sub`. A ticked row's tick is at its end. A row without an icon draws none; beside rows that have one, `MenuIcon reserve` keeps its label in line. Every popup shares `ui/popup-motion.ts`: 100 ms in, no exit. Don't build a menu from `Popover` and buttons. |
| `Attachment` | `components/ui/attachment.tsx` | File chips. |
| `EntityListView` | `components/lists/entity-list.tsx` | The list (see above). |
| `Chart` (+`TimeRange`), `Stat`, `Sparkline`, `Gauge` | `components/widgets/chart.tsx`, `components/widgets/stat.tsx`, `components/widgets/sparkline.tsx`, `components/widgets/gauge.tsx` | All chart kinds, KPI/trend/gauge tiles. |
| `Kanban`, `Calendar`, `RecentRecords`, `EntityMap` | `components/widgets/kanban.tsx`, `components/widgets/calendar.tsx`, `components/widgets/recent-records.tsx`, `components/maps/entity-map.tsx` | Board / calendar / compact list / map surfaces. |
| `DialogShell` | `components/ui/dialog-shell.tsx` | Canonical focus-managed shell for action forms, confirmations, and typed action feedback. One flat surface: an optional bare glyph (a non-info `tone`, or `icon`; deletions use `Trash2` in the error tone), title, description, content, then the actions at the bottom right, the secondary one `variant="ghost"`. Header and footer draw a hairline only while content is scrolled out of view behind them. `size="xl"` with `fill` holds a work surface that scrolls itself, full screen on a phone (`RefPickerDialog`: search, the target's own list edge to edge, the chosen record named beside the actions). Selects and popovers inside it portal into the dialog; while one is open, a press outside it closes only that popup, the next one closes the dialog (`useOutsidePressGuard`, also used by the ref picker's "Show all…" dialog). |
| `FloatingWindow` / `windows` | `components/ui/window-manager.tsx` | Non-modal application windows: docked (bottom-right row), floating (drag + 8-edge resize), minimized (title bar, content stays mounted), maximized; full screen on phones. With `anchorRef` it is pinned above an element (the agent chat above its strip), and `fillHeight` stands it beside the content panels, with their top, bottom, fill and header line. One shell layer (`WindowLayer`, `z-[45]`: above the page, below popovers `z-50` and modals `z-[70]`). Use it for work beside the page (compose, previews, tools); use `DialogShell` for blocking decisions. |
| `AgentConnection` / `AgentSteps` | `components/shell/agent-connection.tsx`, `agent-steps.tsx`, `agent-steps.css` | Sign-in to a personal assistant account: one dialog from introduction to connected, three steps side by side with looping SVG pictures. The markup draws each picture's last frame, which reduced motion shows; `animationend` starts the next one. |
| `CommandFormDialog` | `components/actions/command-form-dialog.tsx` | Server-declared command input forms inside `DialogShell`. Draws the record form's own controls: the same labels, required mark, clear buttons and error borders, and row groups as the line-item table. Retains input and renders rejection errors. |
| `Section`, `StatRow`, `Field`/`FieldGrid`, `Notice`, `Meter`, `Facts`, `ItemList`/`Item` | `components/ui/blocks.tsx` | The parts of a page body, with spacing, type and phone layout decided. |
| `EmptyState`, `LoadingState`, `ErrorState`, `QueryState` | `components/ui/blocks.tsx` | The states of a read; `QueryState` picks one from a query. |
| `SelectField` | `components/fields/select-field.tsx` | `Select` in one element: options in, value out. |
| `FilterBar`, `DataTable` | `components/lists/filter-bar.tsx`, `components/lists/data-table.tsx` | Search, filters and a table over data a page computes itself (`EntityList` is for records). |
| `ActionDialog` | `components/actions/action-dialog.tsx` | Confirmation or short form over `DialogShell`: busy state, failure inside, closes on success. |
| `ErrorBoundary` | `lib/error-boundary.tsx` | Per-component error containment (`Boundary` in `components/pages/boundary.tsx` wraps a data component in it). |

Utilities to reach for instead of reinventing: `lib/time-range.ts`, `lib/aggregate-data.ts` (bucket
shaping/labels), `lib/chart-colors.ts`, `lib/format.ts` + `lib/cell-format.ts`, `lib/utils.ts`
(`cn`), `lib/messages.ts` (chrome strings — mirror of `UiMessages.DEFAULTS`, change both in one PR),
`lib/notify-error.ts` (`notifyError`: report a caught request failure exactly once),
`lib/feedback-toast.tsx` (`toastFeedback`: typed feedback as a toast; `claimFeedback`: show it once).

List selection actions appear inline in the scrolling facet rail, using shared `Button`
`size="toolbar"` (32px, compact text) and `variant="subtle"`: a solid neutral pill shared with filter triggers.
Connection-card secondary actions share this variant and size, with leading icons. Keep title/count and primary actions
visible; selection must not change toolbar height. Batch delete retains two-step confirmation.

Checkboxes follow the shadcn/Radix primitive: 16px square, 4px corners, a neutral input border
and subtle dark fill while unchecked, and primary fill for checked or mixed states. Use the shared
`Checkbox` for forms and list selection; do not add accent borders to unchecked instances. The box
eases between its colours, the mark draws itself in and fades out, and a press dips the box
(`index.css`, off under `prefers-reduced-motion`); do not add a second animation on top.
Menu rows and option lists that show a tick use `CheckMark` (same file), so it moves the same way;
do not render a bare `Check` icon for a selected state.

**Every `Button` says what it does.** Pass `tooltip` with the effect, not the label again
("Post the order and write its stock movements", not "Post"). It opens on hover and keyboard focus
with the same bubble as `HintIcon`, also on a disabled button, where it should say why the action is
unavailable. An icon-only button uses a text tooltip as its accessible name, so it needs no
separate `aria-label` or `title`. Where the label already says everything (Cancel, Close, OK, a
choice in a list) write `tooltip={false}`: the opt-out is explicit, and `onno/button-tooltip` warns
on a Button with neither. Tooltip text is chrome, so it goes through `useMessages()`.

Maps use the keyless OpenFreeMap Positron and Dark basemaps with visible source attribution.

### Radius mapping

| Structure | Class |
| --- | --- |
| Pill action, compact badge/chip, segmented trigger | `rounded-pill` |
| Input/select, generic row, compact calendar event | `rounded-field` |
| Card, bounded panel, dialog/popover/menu | `rounded-panel` |
| Large grid/table/scroll viewport | `rounded-field` or no radius |

Anti-pattern: `rounded-control`/`rounded-pill` on a schedule viewport or event block creates a
9999px capsule that can obscure the grid. The word “control” in the compatibility alias does not
mean “any interactive container.”

Semantic radii are mandatory on themeable form boundaries. Every text input, textarea, search field,
date input, and select/combobox/listbox trigger—including `RefSelect` and calendar month/year
triggers—uses `rounded-field`. Do not use raw Tailwind radius utilities such as `rounded-sm`,
`rounded-md`, `rounded-lg`, `rounded-xl`, or `rounded-2xl` there; they bypass `onno.ui.theme`
branding. Closed enum and reference pickers share `selectTriggerClassName` from
`components/ui/select.tsx`; change that primitive instead of styling `RefSelect` separately.
Intrinsic shapes such as checkboxes, avatars, and calendar selection geometry are explicit
exceptions. Keep component tests for every custom picker trigger.

## Misc conventions

- Search bars sit right-aligned in the island toolbar; search covers all columns.
- Workspace tab reordering keeps native cross-pane drag semantics, but supplies a lifted custom drag
  image, leaves the source as a real-width placeholder, and shifts neighboring tabs with FLIP using
  `--duration-fast` / `--ease-smooth-out`. Preserve its reduced-motion treatment.
- Workspace tabs distinguish visibility from command focus: the active tab in the focused pane is
  raised above the canvas with a hairline; an active tab in another pane has a quiet neutral fill;
  and a merely open, inactive tab stays unfilled until hover. Exactly one tab is the command target
  for global actions such as Escape. The fixed tab strip scrolls horizontally when needed and must
  always hide vertical overflow.
- Workspace navigation behaves like a browser window: an ordinary open (a menu item, a link, a
  record) replaces what the focused island's active tab shows, and that tab keeps its own Back /
  Forward history. Back and Forward are the two arrow buttons at the start of every island's tab
  strip (disabled when there is nowhere to go), Alt+Left / Alt+Right outside text fields, and the
  mouse's back / forward buttons. A new tab opens only on request. The "+" after an island's last
  tab means the same in every island and is never a no-op: it opens the new-tab palette
  (`components/shell/new-tab-palette.tsx`, also Alt+T for the focused island), a searchable list of
  every navigation screen and a New form for every entity the viewer may create (the island's
  current entity first). Enter or a click opens the pick as a new tab of that island, Shift+Enter
  or a Shift-click in a new island beside it; a screen that is already open is marked and activated.
  The other requests: a middle- or Ctrl/Cmd-click on a menu item, a middle-click on a list row
  (Ctrl/Cmd- and Shift-click on a row stay selection), "Open in new tab" in a row's context menu,
  batch "Open" over selected rows, a reference picker's open and "+ New" buttons (the form being
  edited and its waiting picker stay open), or `openRoute(link, { newWorkspaceTab: true })`.
  Click modifiers follow the browser's and live in one place, `placementForClick`
  (`lib/open-placement.ts`): plain = the active tab, middle or Ctrl/Cmd = a new tab, Shift = a new
  island beside the focused one (the browser's "new window"). Do not add a second "+" to a tab
  strip or give it another meaning; creating a record belongs to the list's New button, the
  navigation section's actions and the palette's Create group.
  A surface that is already open is activated rather than duplicated, and a tab holding unsaved
  edits is never replaced, not even by the browser's own Back / Forward; the route opens beside it.
  An island keeps at most 15 tabs: past that it quietly closes its least recently used tab that is
  neither active nor dirty. A tab's context menu offers "Close other tabs".
- Phase (`defineApp({ flavor: "phase" })`) changes only tokens: Onest, tighter radii and an ink and
  lime palette. It shares the sidebar, links, extension outlets and mobile tabs with the standard
  flavor; do not fork a component for it. Scope its tokens to `html[data-onno-flavor="phase"] body`
  so they reach portaled menus too.
- The desktop sidebar (`shell/desktop-navigation.tsx`) is one 240px column: the app's mark and name
  (opens home), every authored section, then `shell.navigation.footer`, `shell.navigation.actions`
  and the account with notifications. Section titles are small, muted and fold their block; the
  choice is remembered per browser. The active row follows the focused tab and is neutral, never
  brand-coloured. A section with `collapsible: false` keeps its title as a caption; one with
  `pinned: "bottom"` stays under the account. The toggle hides the whole sidebar and never moves: it is
  the shell's, pinned to the window's top left corner. The page slides over the menu, which stays where it
  is, and the first tab strip opens room for the toggle and notifications. Pages and extensions drive it
  with `useSidebar()`. An app's own `navigationComponent` replaces the sidebar and
  gets no toggle.
- `Segmented` uses one measured sliding pill with the same motion tokens; first paint and geometry
  changes snap, value changes tween. KPI value cards and `Stat` use `AnimatedNumber`; both
  primitives must retain their reduced-motion guards.
- Notification triggers and server-emitted notification indicator islands share
  `NotificationBadgeMotion`; keep the trigger stationary and animate only its dot/count badge.
- Keep notification rows quiet and single-purpose: one avatar/type icon, one title/body hierarchy,
  and a lightweight destination affordance rather than a repeated type chip. The notification bell
  owns unread state; do not repeat it across workspace tabs or navigation.
- Toast calls use the local `toast` API and render through the one Base UI `Toaster`; do not mount
  another host. Base UI owns the manager, focus, swipe state, measurements, and lifecycle
  attributes; `index.css` composes those attributes into the onno stack motion. Keep the surface
  monochrome and borderless (the dark theme uses the raised `secondary` surface); semantic status
  colour belongs to the icon well and detail markers. Actual actions use the filled button;
  acknowledgement/dismiss controls use the quiet button. Prefer a server-side
  `CommandResult` with `.title(...)`/`.detail(...)` over a bare message when an outcome benefits from a
  title, explanation, or details.
- Toasts stay clear of what is fixed at the edge: `--onno-bottom-navigation`, the safe areas and
  `--onno-toast-keyboard`. A state that lasts (no connection, a new version) keeps one toast under a
  stable id and removes it when the state ends.
- One failed request, one toast (#505). `fetchJson` toasts a failure by default and marks the
  `ApiError` `notified`; the decision is each call's own, so callers sharing one in-flight GET get
  a toast if any of them is not silent, and only one. A caller with its own wording passes
  `{ silent: true }`; a catch block that ends a user action reports through `notifyError` instead
  of calling `toast.error`, so it adds a toast only where none was shown — including what the api
  layer leaves to its caller (network errors, field errors without an inline form, typed feedback).
  Typed feedback becomes a toast of its kind under its own title (input errors and details listed
  below it), not a bare message. Command surfaces (record actions, list commands and batch actions,
  the shell's `onno://` actions) report through `useCommandFeedback().notifyError` instead, so typed
  feedback keeps its dialog. The same feedback object is shown once, wherever it is presented
  (`claimFeedback` in `lib/feedback-toast.tsx`).
- A lapsed session (401) is never toasted in this package: the api layer hands it to the auth
  recovery, every catch skips it with `isSessionLapse`, and a raw `fetch` passes its 401 to
  `handleUnauthorized()` (both in `lib/api.ts`). With unsaved edits the sign-in covers the workspace
  (`components/auth/session-expired.tsx`) instead of replacing it.
- Phones: a control at the screen's edge adds the safe-area inset (`env(safe-area-inset-*)`), never
  disables zoom, and its touch target may reach past its drawing. A list toolbar gives the title and
  actions the first row and the filters the second; its row count shows whole or not at all.
- The shell logo's empty `onno://` action is a semantic home intent. Resolve it through
  `shell.home`; only apps that declare a `/` page land on `/`.
- A destination without an icon shows `SCREEN_ICON` (its entity kind's icon for an entity), the same in
  the sidebar, its tab, the palette and the phone tabs; never a bare circle.
- Esc closes the topmost layer only (overlay before page).
- Keyboard shortcuts must work under non-Latin layouts (match on key position, not character).
- No hardcoded English in chrome — every string goes through the `UiMessages` key set.
- App and starter components import host primitives from `@onno/ui` (`Button`, `Segmented`,
  `Select`, …) — never rebuild lookalikes.

### Shared button settings

Use `Button` (exported from `@onno/ui`) for inbox, list and connection
actions. `variant="subtle" size="toolbar"` is the compact neutral pill. Its automatic
outline is solid; set `outlineStyle="solid"`, `"dashed"`, `"dotted"` or `"none"` to
choose explicitly. `outlineStyle="auto"` preserves the variant default. Configure these
appearances in `components/ui/button.tsx`, not individual page class strings. Filter
triggers reuse `buttonVariants` for the same dimensions and neutral appearance.

List selection checkboxes retain a 16px visible box and use a transparent 36px hit area.
Unchecked boxes use an opaque background and a muted-foreground border so row hover and
selection fills do not muddy their appearance. Pointer events stay on the checkbox, not row navigation.

`Badge` accepts an optional configured hex `color`, using the shared `enumPillStyle` contrast calculation. CRM contact stages and entity tags use this filled pill treatment; unknown colors fall back to the semantic badge variant.

Components can anchor a shared `PopoverContent` to an existing field using `PopoverAnchor` with `asChild`. Use this for input-driven suggestion popovers without adding a separate trigger button; preserve input focus via the popover autofocus callbacks. CRM controls use the `@onno/ui` buttons, labels, inputs, selects, and popovers.

List rows (`[data-onno-row]`) and the picker's rows (`[data-onno-pick-row]`) share one treatment in `index.css`.
Hover is a neutral overlay. A chosen row, whether selected (`data-onno-selected`), highlighted in the
picker or the one "Open in list" came from (`data-onno-focused`, #410), has one quiet tint,
`--row-chosen`: the brand colour greyed with the ink, so any brand stays readable. Neighbouring selected
rows drop the line between them and read as one block. The focused row starts a little stronger on
arrival (not under reduced motion). Both are background layers over an authored `rowStyle` tone. Do not
add other row highlights or leading bars; reuse these attributes.

Use `DatePicker` for date-only values and `DateTimePicker` for local date plus 24-hour time.
Both share `DateInput` and the calendar; the legacy `DatePicker includeTime` prop remains supported.

The record header (`data-record-header` in `record-form.tsx`) is one sticky bar at the top: title,
Posted badge, then `entity.form.actions`, history and record actions, Cancel, Post and Write. Write
is the only filled button. There is no footer bar; a failed save scrolls to the first problem (a field, a line's cell or the form message) and focuses it. ⌘S / Ctrl+S writes from any field. On phones the bar is one
row: Back (for Cancel), the title over the Posted badge, ⋯, Post and Write; the record's commands (whatever
their `placement`), History, and posting again what is posted are in the ⋯ menu,
and Post too where long labels would leave the title under 120px (`useRoomForTitle`). Field groups are titled blocks on the panel, not cards, on the same left
gutter as the title; `recordPanels` and the comments follow under them. `entity.form.aside` sits
beside them and wraps under them when the pane is narrow.

Tabular sections and relations use `TabularSectionEditor` in `record-form.tsx`; its widths and paste rules
are in `line-grid.ts`, which the row groups of `CommandFormDialog` size their columns with too.

- **Three layouts, by the room it has.** Where the columns fit, the page scrolls and the header row sticks
  under the record bar. In a narrower pane the table scrolls sideways in a frame of its own, with the row
  number and first column frozen. Under 600px each row is stacked as labelled fields.
- **Widths.** Text and references take the spare width; numbers, dates and choices keep to what they hold. A
  column's `width` customization decides instead (`"full"` grows, `"half"` does not). A header never gets
  narrower than its longest word.
- **Cells** reuse `AttrControl`. In the table a control has no frame until its cell is hovered, focused,
  invalid or missing a required value (`.onno-lines` and `.onno-field` in `index.css`), and the room for its
  hidden buttons goes to the value; on touch screens frames and icons always show. A locked cell is plain
  text. Numeric columns align right. Every one-line cell is 36px tall.
- **Keys.** Tab goes from cell to cell, past the clear, open, calendar and row buttons; Enter does the same
  from a one-line cell and adds a row after the last; ↑ ↓ change row in text, number, reference and checkbox
  cells; ⌘/Ctrl+Enter opens the record a reference cell holds; ⌘/Ctrl+D duplicates the row, ⌘/Ctrl+Shift+Backspace removes it. The `HintIcon` beside the title
  lists them. Preserve native picker, textarea and IME key handling.
- **Paste.** Tab-separated cells land from the focused cell on and add rows (300 at most in one paste).
  Text, number, date, boolean and enum (by label) cells take a value that fits; references, uploads and
  locked columns do not, and the footer says how many were not taken, with Undo.
  Blank cells clear what they land on. A number with more digits than the form can hold is not taken.
  Undo of a paste or a removal goes away once the rows, or a header value they depend on, change elsewhere.
- Row keys must survive insertion/removal so neighboring picker state and focus stay attached to the same
  row. Row actions are Duplicate and Remove, muted. Localize them through `UiMessages`.

Forms with tabular sections use the available pane width rather than the scalar form's
`max-w-2xl` cap. Keep section titles and counts unbroken.

### Lists on a phone

Below 768px `EntityListView` shows the same columns as two-line rows (64px, `PHONE_ROW_H`), never as a
table that scrolls sideways. `phoneRowLayout` places them: an image leads; the first text or reference
is the title; the money column (or the only number) and the status stand at the right edge; the rest
is the second line, in column order. A band's own column is left out under it. An app's
`render` still draws its value. A picker (`selectMode`) keeps its table.

The head is one row: title and count, search, ⋯ and New. Search takes the row while it is open. Every
command, Select and the exports are named in the ⋯ sheet; do not put unlabelled icons in the row.
Under it one rail scrolls: view switcher, sort, group by, filters. Touch and hold a row, or ⋯ → Select,
starts choosing rows; the head then shows the count and Select all, the rail the actions for them: Open,
Delete, then the commands under their groups' names. A changed order or filter drops the rows, not the
choosing. With `listFilters: "menu"` the `FilterMenu` button stands in the head, its chips under the rail.
Commands placed on a row stay in the record and in that rail.

### Bottom tab bar

The page runs to the screen's bottom edge and scrolls behind the bar. The frame publishes the covered
height as `--onno-page-inset-bottom`: page scrollers end with that padding, a full-height list extends
under the bar and pads its own scroll body, and `useFillHeight` subtracts it. A surface that
scrolls by itself must do one of the two, so its last row can always rise above the bar. A short
gradient dims content at the edge; every label has one weight, so the bar holds still while the pill glides; the bar has no line and no band of its own. Tabs are as wide as their
labels need. A tap on the open tab scrolls its page to the top. A page outside the tabs belongs to More.

### CRM workspace sizing

CRM chat layouts respond to the widget container, not only the browser viewport. Keep the list, history and composer within the host's allocated height (`min-h-0` throughout). The composer stays in document flow; only history and long lists scroll. Under 720px use a list-to-chat drill-in with a visible back control; under 1100px contact details overlay the chat with focus restoration. Keep secondary actions behind the conversation actions disclosure so contact names remain legible.

Use real borders for CRM pane outlines inside clipped containers. Outer Tailwind rings extend beyond the box and are cut off by the workspace and contact-slot overflow boundaries.

Keep `FacetSheet` mounted with its controlled `open` prop; conditionally removing it skips Vaul’s exit animation. Closed sheets must not intercept Escape. CRM chat slides begin on user navigation, not initial loading or a compact-layout breakpoint change.

Top-level mobile section switches use a quick 120ms fade, never a horizontal slide. Opening details and returning to a retained parent use the shared directional slide.

The mobile bottom-bar shell occupies `100dvh` and places Back inside the page title/actions header through a shared `data-onno-page-header` hook (`lib/mobile-header.ts`).
The route-local shell portal owns the accessible 44px control and preserves dirty-form confirmation;
headerless/loading/error pages retain a fallback Back row. Desktop headers are unchanged.
The shell allocates its page viewport,
and a measured reservation for the floating bottom navigation. Each retained route owns its page scroller;
full-height list/workspace surfaces consume that allocation and scroll only their inner panes.
Content-sized forms and dashboards may scroll within the route viewport. The bottom menu has a transparent wrapper, safe-area clearance, and a gap above
the screen edge. Reserve its actual measured height, never guessed padding, for full-height surfaces.

Compact CRM composers use a full-width account selector, an accessible icon Send button,
and a compact retry action. Keep attachment actions disabled when unavailable, with the reason on their hover wrapper;
never open the file picker while the channel is unavailable or the file limit is reached. Preserve message history space and keep the composer in flow.

The CRM chat header centers the contact name between balanced action areas. The profile avatar
on the right opens contact details; do not add a duplicate sidebar toggle or a generic history
subtitle. Compact layouts show those details as a third full-width navigation page with Back;
desktop keeps the same contact content in its aside.

`WorkspaceToolbar` is the canonical configurable layout for operational workspace controls.
Its ordered regions are start/center/end/secondary/overflow, with optional compact overrides.
Callers supply already-authorized nodes; layout never changes permission or command semantics.
A custom list renderer can opt into `toolbarPlacement="renderer"` and place `props.toolbar`
in its own pane, including empty feeds. Never rebuild a second search/filter state in a widget.

List toolbars may use `compactPresentation="sheet"`: touch layouts and toolbar containers
narrower than 560px show one full-width 36px search
field and a matching Filters button, with other controls in a bottom sheet. Avoid stacking
multiple desktop chip/select rows above a phone list. Nested facet sheets use Vaul's
nested root; Escape dismisses only the topmost dialog.

Compact workspace filter chips, select triggers and search use a shared 36px visible height, field radius, neutral fill and solid border. Search text remains 16px to avoid mobile browser focus zoom; its placeholder matches the 14px control labels. Do not enlarge individual CRM dropdowns independently.

`ResponsiveActionPanel` composes canonical Popover and FacetSheet primitives. It anchors to its
trigger on desktop, uses a tablet modal and a phone sheet. Use it for compact filter panels and
workspace action menus; container width selects control density, viewport selects overlay type.
It is exported from `@onno/ui`.

For command menus, use `ResponsiveActionPanel presentation="actions"`. Desktop menus match the
context menu with compact, left-aligned icon rows, field-radius corners and accent highlights.
Touch menus keep a minimum 44px target and omit the confirmation footer. The default `controls`
presentation keeps Done for filter/configuration sheets. Both retain the shared close button and
swipe dismissal.

FacetSheet supplies DialogPortalContext to its contents, as DialogShell does. Nested popovers
and selects must portal into that modal subtree so editing their forms is not treated as an
outside interaction that dismisses the owning sheet.

CRM voice media uses the shared `VoicePlayer` widget for audio attachments: semantic muted surfaces, field radius, pill playback controls, a keyboard-accessible seek slider, elapsed time, playback speed, and optional download action. Native audio supplies playback underneath the themed controls.
