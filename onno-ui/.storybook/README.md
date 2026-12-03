# Storybook for @onno/ui

```bash
npm run storybook          # replay: no backend, http://localhost:6006
npm run storybook:record   # record: proxies /api to a live backend and rewrites fixtures/
npm run build-storybook    # static build into storybook-static/
```

## How a story gets its data

`preview.tsx` wraps every story in `OnnoProviders` (`onno-providers.tsx`): the providers the
authenticated shell puts around a page (query client, theme, messages, auth, app config, time range,
notifications, presence, command feedback, dirty forms, quick create), a `MemoryRouter`, and a gate
that waits for `/api/ui/model`. `parameters.onno` sets `app`, `route` and `model: false`.

**Replay (default).** `msw.ts` starts Mock Service Worker with `mock-api.ts`, which answers
`/api/**` from `fixtures/`: one JSON file per API path, one entry per query string (keys from
`fixture-keys.ts`). A read gets the response recorded for the same query; time parameters
(`from`, `to`, `asOf`, `at`) are keyed as hours relative to now, so "last 30 days" recorded last
month still matches today. Failing an exact match it takes the same query without times, then any
response recorded for the path, then an empty collection. Writes succeed without persisting.
A story overrides reads for itself with `beforeEach: mockApi(http.get(...))`.

**Record.** `ONNO_STORYBOOK_RECORD=1` (the `storybook:record` script) turns off MSW and makes
`onno-fixtures.ts` proxy `/api/**` to `ONNO_BACKEND` (default `http://localhost:8091`, the example's
`npm run dev:backend`), signed in as `ONNO_STORYBOOK_USER` / `ONNO_STORYBOOK_PASSWORD` (default the
example's demo admin). Every GET and read-only POST it answers is written to `fixtures/`; writes go
to the backend, so don't press Save or Post while recording. Open each story you added or changed,
let it settle, and commit the fixture diff.

Record ids differ between backend databases, so stories never hard-code a UUID: they read the
first record with `useRecords(entity, { limit: 1 })` (see `stories/records/record-host.tsx`).
