# Configuration Reference

<!-- GENERATED FILE — do not edit by hand.
     Tables come from each starter's spring-configuration-metadata.json (the
     @ConfigurationProperties Javadoc). Prose comes from docs/_config/. Regenerate with
     `./gradlew generateConfigDocs`; `./gradlew check` fails if this file drifts. -->

Every `onno.*` configuration property, by module, with type and default. Each integration starter is
auto-configured on the classpath and gated by its own `onno.<module>.enabled` flag (default `true`).
Standard Spring keys (`spring.datasource.*`, `spring.mail.*`,
`spring.security.oauth2.client.*`) are used where noted and are not repeated here.

> **You don't edit the tables below.** They are generated from each starter's
> `@ConfigurationProperties` Javadoc via `spring-configuration-metadata.json`. To change a row, edit
> the property's Javadoc (description) or add a default in that module's
> `META-INF/additional-spring-configuration-metadata.json`, then run `./gradlew generateConfigDocs`.
> Editorial prose lives in `docs/_config/`.

## Core — `onno-framework-starter` (`OnnoProperties` prefix `onno`, `WebProperties` prefix `onno.web`, `RecordAccessProperties` prefix `onno.access.records`)

| Property | Type | Default | Meaning |
| --- | --- | --- | --- |
| `onno.access.records.create-indexes` | `Boolean` | `true` | Create an index for every column a record policy scopes by (if missing), so a scoped list never degrades to a full table scan. Skipped when `onno.schema.mode` does not resolve to `apply` (blank counts as `apply`); the statements are then logged as a warning. On PostgreSQL the indexes are built in the background with `CREATE INDEX CONCURRENTLY`, so neither startup nor writes wait, and an index left invalid by an interrupted build is rebuilt; other databases build them at startup. |
| `onno.access.records.log-denials` | `Boolean` | `false` | Log every request denied because the record lies outside the caller's record scope (the 404s that are indistinguishable from a missing record) at DEBUG on `su.onno.service.RecordAccess`, with the subject, entity and id — for troubleshooting a policy. |
| `onno.cluster.channel` | `String` | `onno_cluster_events` | Postgres `LISTEN`/`NOTIFY` channel carrying cross-node entity-change notices. Must be a bare identifier (`[A-Za-z0-9_]`); an invalid value falls back to the default. |
| `onno.cluster.enabled` | `Boolean` | `true` | Master switch for the cross-node event bus. When `false`, a local-only no-op bus is used and live-UI (SSE) updates do not propagate between nodes. |
| `onno.cluster.max-payload-bytes` | `Integer` | `7000` | Soft cap (bytes) kept below Postgres's 8000-byte `NOTIFY` limit. A larger event first drops its natural key, then degrades to a coarse "something changed" notice rather than failing. |
| `onno.cluster.node-id` | `String` | — | Stable id identifying this node when filtering out its own `NOTIFY` echoes. Defaults to a random per-JVM UUID; set it only if you want a deterministic id in logs. |
| `onno.cluster.poll-timeout` | `Duration` | `5s` | How long the listener blocks waiting for notifications before looping to re-check for shutdown. Bounds shutdown latency; does not affect delivery speed. |
| `onno.cluster.reconnect-backoff-max` | `Duration` | `30s` | Upper bound on the exponential backoff between reconnect attempts after the listener drops. |
| `onno.history.enabled` | `Boolean` | `true` | Whether field-level change history is recorded for catalogs and documents that opt in with `@Catalog(history = true)` / `@Document(history = true)`. Entities that have not opted in are never recorded. Set to `false` to stop recording everywhere (the `onno_record_history` table is then not created and the history panel and `/api/history` endpoint disappear) without touching the model. |
| `onno.period-close.enabled` | `Boolean` | `true` | Enables period close: documents dated on or before a closed date cannot be created, changed, deleted, posted, reposted or unposted. With no period closed nothing is rejected. Set to `false` to remove the service and every check. |
| `onno.posting.max-attempts` | `Integer` | `10` | How many times a post, repost or unpost is attempted when PostgreSQL aborts it because of a concurrent transaction (deadlock `40P01` or serialization failure `40001`). Every attempt starts over in a new transaction and runs `handlePosting` again; the waits in between are random and grow to at most half a second. `1` reports the first such failure to the caller. Inside a transaction the caller opened there is always only one attempt. |
| `onno.repository.deletion-check` | `String` | `warn` | Boot-time check that flags catalog/document repository finders which may return soft-deleted (`deletionMark = true`) rows into business logic: `warn` (default — log a warning), `strict` (fail startup), or `off`. A finder is exempt when it is deletion-scoped (a `...AndDeletionMarkFalse` derived query, a `@Query` filtering `deletion_mark`, or a delegate to `findAllActive()` / `findActiveBy*`) or annotated `@su.onno.repository.IncludesDeleted`. |
| `onno.scan-packages` | `List<String>` | — | Packages scanned for `@Catalog`, `@Document`, `@AccumulationRegister`, `@InformationRegister`, `@Enumeration`, `@Constant`, and `@ScheduledJob` types. Scheduled jobs must also be registered as Spring beans. Leave unset to scan from your `@SpringBootApplication` package. This is the core scan property; there is no `onno.base-packages` alias. |
| `onno.schema.allow-destructive` | `Boolean` | `false` | Allow `apply` to execute data-losing changes (dropped tables/columns, narrowing type changes). Off by default: such changes are logged and skipped. |
| `onno.schema.mode` | `String` | `apply` | What to do about differences between the metadata model and the database at startup: `apply` (default — execute safe changes, report destructive ones), `plan` (log the plan, change nothing), `validate` (fail startup on any difference or unapplied migration), or `off`. |
| `onno.schema.search-indexes` | `String` | `auto` | Which PostgreSQL trigram (`pg_trgm`) indexes back the list/ref-picker substring search: `auto` (default — the system code/description/number columns plus every attribute declared `@Attribute(searchIndex = true)`) or `off` (none). Indexes the framework owns but no longer declares are dropped, and missing ones are built with `CREATE INDEX CONCURRENTLY` on a background thread after startup. Search still covers every String attribute; this only decides which columns are index-backed. |
| `onno.security.secret-key` | `String` | — | Encryption key for `@Attribute(secret = true)` values. Any passphrase works (it is hashed to a 256-bit AES key). Required only when an entity declares a secret attribute; supply it from an environment variable, never hard-code it. |
| `onno.web.batch.parallelism` | `Integer` | `4` | Maximum number of records a batch resolves in parallel per request. Each id runs its own transaction on a worker thread, so keep this comfortably below the datasource's `maximum-pool-size` or the fan-out will starve the JDBC pool. `1` runs the set sequentially. Parallel document deletes reverse postings concurrently, which can contend on the same accumulation-register rows — lower this (or set `1`) if you hit lock timeouts on heavily-shared registers. |
| `onno.web.dev-mode` | `Boolean` | — | Live-reload dev mode. When on, the `ready` ack of the `/api/events` SSE stream marks the server as a development instance, and the web client answers a server restart (a changed `bootId` across a stream reconnect) with a full page reload — so a devtools restart cycle ends with the browser refreshing itself: save a file, see the change. Unset (the default) auto-detects: dev mode turns on exactly when `spring-boot-devtools` is on the classpath — present under `bootRun`/exploded-classpath runs, absent from the production boot jar — so a plain deployment never reloads a user's page on redeploy. Set explicitly to force it either way (e.g. `true` for a hosted preview instance that rebuilds without devtools). |
| `onno.web.dev-reload-trigger` | `String` | `.onno-reload` | The dev-mode reload trigger file, resolved against the working directory. While dev mode is on, touching this file (`touch .onno-reload`) broadcasts a `reload` event over the `/api/events` SSE stream and every connected browser does a full refresh — an explicit "refresh now" for scripts and agents, with no HTTP endpoint or CSRF dance. Ignored outside dev mode. |
| `onno.web.enabled` | `Boolean` | `true` | Master switch for the web starter: the REST API, the event stream and the served UI. The service layer it calls (query/command services, access control) stays on, so MCP, import and application code keep working. Also gated on a `MetadataRegistry` bean being present. |
| `onno.web.list.export-roles` | `List<String>` | `ADMIN` | Roles permitted to download lists, in addition to ordinary entity and record read access. |
| `onno.web.list.export-row-limit` | `Integer` | `10000` | Maximum matching data rows in a CSV or XLSX export (1 to 500,000). Larger exports are rejected. |
| `onno.web.list.page-size` | `Integer` | `50` | Default rows returned per keyset window. Clamped to the server ceiling (500). |
| `onno.web.read-only` | `Boolean` | `false` | When true, the application accepts no writes: every create, update, delete, post/unpost and command — over REST, MCP and starter endpoints alike — is rejected with `403`, and the model reports no write rights so the UI renders read-only. |

## Web — `onno-web-starter` (`UiProperties` prefix `onno.ui`, `UpdateProperties` prefix `onno.web.update-check`, `MediaProperties` prefix `onno.media`, `CommentProperties` prefix `onno.comments`)

| Property | Type | Default | Meaning |
| --- | --- | --- | --- |
| `onno.comments.enabled` | `Boolean` | `true` | Whether the comments endpoint, its storage table, and the detail-page comments panel are wired at all. Turn it off to drop the feature from every entity without touching the model. |
| `onno.comments.max-length` | `Integer` | `4000` | Largest comment body accepted, in characters. The server rejects a longer body with 422; the compose box mirrors the limit client-side. Defaults to 4000. |
| `onno.comments.mentions.enabled` | `Boolean` | `true` | Whether `@`-mentions are parsed, resolved and offered in the compose typeahead. Turn it off to keep plain-text comments without touching `onno.comments.enabled`; existing mention tokens then degrade to their plain label text. |
| `onno.comments.mentions.per-entity-limit` | `Integer` | `5` | Largest number of matches pulled from any one entity before the suggestions are merged and ranked, bounding the per-keystroke scan. Defaults to 5. |
| `onno.comments.mentions.suggestion-limit` | `Integer` | `8` | Largest number of suggestions a single `/api/mentions` typeahead response returns across all readable entities. Defaults to 8. |
| `onno.media.allowed-content-types` | `List<String>` | — | Content types the endpoint accepts. Entries may be exact (`image/png`) or a wildcard subtype (`image/*`). Empty means accept any type. Uploads require write access to their persisted owner; set an allow-list to restrict accepted formats, for example to images only. |
| `onno.media.enabled` | `Boolean` | `true` | Whether the upload endpoint and the default filesystem storage are wired at all. |
| `onno.media.filesystem.directory` | `String` | — | Directory the filesystem backend writes uploads beneath. Defaults to `onno-media` under the JVM temp dir; set an absolute, persistent path in production. |
| `onno.media.max-file-size` | `DataSize` | `10MB` | Largest single upload accepted. Also raises Spring's 1&nbsp;MB multipart default to match, so uploads up to this size reach the controller instead of being rejected by the container. |
| `onno.media.public-base-path` | `String` | `/api/media` | URL prefix for references returned by HTTP uploads. It must route to the protected `GET /api/media/{key}` endpoint, including when a custom storage backend is used. |
| `onno.notifications.assignments.enabled` | `Boolean` | `true` | Whether writing an AssigneeField pointing at a user raises a notification. |
| `onno.notifications.enabled` | `Boolean` | `true` | Whether the notifications endpoint, its storage table, the built-in producers, and the shell's bell + timeline panel are wired at all. Turn it off to drop the feature entirely without touching the model. |
| `onno.notifications.mentions.enabled` | `Boolean` | `true` | Whether comment `@`-mentions of a user raise a notification. |
| `onno.notifications.page-size` | `Integer` | `100` | Rows fetched per timeline window (the bell panel scrolls these keyset windows). Defaults to 100; the shared hard ceiling is 500. |
| `onno.notifications.replies.enabled` | `Boolean` | `true` | Whether replying to a user's comment raises a notification for that user. |
| `onno.notifications.retention-days` | `Integer` | `90` | How many days a <em>read</em> notification is kept before the daily retention sweep deletes it. Unread notifications are never pruned. `0` disables pruning (keep read history forever). Defaults to 90. |
| `onno.ui.branding.app-icon-url` | `String` | — | Icon of the installed app: a square, opaque PNG of at least 512 px with the mark inside the middle 80%, since phones crop it to their own shape. Blank uses the favicon, or onno's icon. An iPhone needs this one; it does not show an SVG. |
| `onno.ui.branding.app-name` | `String` | — | App name shown in the shell and on the login screen; blank uses "onno". |
| `onno.ui.branding.dark` | `Map<String,String>` | — | Dark-theme color overrides, same keys as `light`. |
| `onno.ui.branding.favicon-url` | `String` | — | Favicon URL. |
| `onno.ui.branding.light` | `Map<String,String>` | — | Light-theme color overrides (page, surface, border, primary), as hex. |
| `onno.ui.branding.logo-height` | `Integer` | — | Fixed logo height in px. |
| `onno.ui.branding.logo-url` | `String` | — | Logo image URL for the light theme. |
| `onno.ui.branding.logo-url-dark` | `String` | — | Logo image URL for the dark theme; blank reuses the light logo. |
| `onno.ui.branding.logo-width` | `Integer` | — | Fixed logo width in px; unset keeps the intrinsic aspect ratio. |
| `onno.ui.branding.mark-framed` | `Boolean` | `true` | Whether the compact mark sits in a framed tile. |
| `onno.ui.branding.mark-url` | `String` | — | Compact square mark shown beside the app name in the sidebar (light theme). |
| `onno.ui.branding.mark-url-dark` | `String` | — | Compact mark for the dark theme; blank reuses the light mark. |
| `onno.ui.locale` | `String` | `en` | The chrome language: a built-in message bundle to base every chrome string on, so a deployment localizes the whole shell with one line instead of a full `onno.ui.messages` map. Resolution layers three levels, later wins: the English DEFAULTS → the `locale` bundle → any explicit getMessages per-key override. `"en"` (the default) uses the built-in English defaults with no bundle file. Other values load `classpath:/su/onno/web/messages/messages-<locale>.properties` (a UTF-8 properties file); onno ships `ru`. An app can add its own locale — or override a shipped one — by putting `messages-<locale>.properties` on the classpath at `onno/messages/` (that location wins over the bundled file). A missing bundle is a no-op (falls back to the English defaults). |
| `onno.ui.login.demo-accounts` | `List<DemoAccount>` | — | One-tap sign-in shortcuts shown on the login screen; empty (default) shows none. |
| `onno.ui.messages` | `Map<String,String>` | — | Overrides for the framework's own chrome strings — action buttons, confirmation dialogs, the login screen, empty/loading states, and client-side validation messages. Keys come from DEFAULTS (e.g. `login.title`, `action.new`); each value replaces the English default. The resolved map labels the server-built descriptors and is handed to the web client via `GET /api/config`, so a one-language deployment can fully localize the shell without patching framework code. Because the keys contain dots, quote them in YAML so they bind as literal map keys (e.g. `"action.new": "Новый"` nested under `onno.ui.messages`); in a properties file use bracket notation instead (`onno.ui.messages[action.new]=Новый`). NOTE: the key set is fixed. Only keys present in DEFAULTS are ever read — an unknown key (a guessed `form.save` / `list.new`) is stored but never consumed, so it silently does nothing. The authoritative list lives in `UiMessages.DEFAULTS` (real keys are `action.save` — whose default is "Write" — `action.new`, `list.search`, …). Grep that class before writing a localization pass. |
| `onno.ui.path` | `String` | `/ui` | URL prefix the SPA is mounted under. Baked into the served `index.html` so the web client adopts it as its router basename and deep-link prefix; the bare root redirects here. Default `/ui`; set to `/` to mount the app at the web root. |
| `onno.ui.theme` | `Map<String,String>` | — | Free-form theme key/values served verbatim from `GET /api/theme`. |
| `onno.ui.time-zone` | `String` | `` | The display time zone for `Instant` fields: an IANA zone id such as `Europe/Moscow`. An `Instant` is stored and transported as an absolute UTC moment; the web client renders and edits it as wall time in this zone, so every viewer of a single-site deployment sees the same clock. Empty (the default) uses each viewer's browser zone. `LocalDate`, `LocalDateTime` and `LocalTime` fields are zone-less wall values and are never shifted. An unknown zone id fails startup. |
| `onno.web.update-check.enabled` | `Boolean` | `true` | Master switch. When false no outbound call is ever made and the notice never appears. |
| `onno.web.update-check.initial-delay` | `Duration` | `1m` | Delay before the first check, so startup is never blocked on a network round-trip. |
| `onno.web.update-check.interval` | `Duration` | `24h` | How often to poll after the first check. Floored at 60s. |
| `onno.web.update-check.url` | `String` | `https://cloud.onno.su/releases/v1/latest` | The onno-cloud endpoint that announces the latest release (see onno-cloud's ReleaseController). |

## Auth — `onno-auth-starter` (`OnnoAuthProperties`, prefix `onno.auth`)

| Property | Type | Default | Meaning |
| --- | --- | --- | --- |
| `onno.agent.api-key` | `String` | — | Server-side key for the provider at `onno.agent.base-url`. |
| `onno.agent.background-enabled` | `Boolean` | `false` | Enable AgentRuntime for application jobs using a server-side provider key. Independent of chat. Each run needs a named service identity and an explicit set of allowed lookups. |
| `onno.agent.base-url` | `String` | — | Base URL of a Chat Completions-compatible provider, without `/chat/completions`. Takes precedence over the OpenAI settings. |
| `onno.agent.enabled` | `Boolean` | `false` | Allow signed-in users to chat on a server-side provider key. Off by default, so a key that merely exists in the environment is never spent. |
| `onno.agent.model` | `String` | — | Model id sent to the provider at `onno.agent.base-url`. |
| `onno.agent.openai.api-key` | `String` | — | Server-side OpenAI API key. Falls back to the `OPENAI_API_KEY` environment variable. |
| `onno.agent.openai.host-id` | `UUID` | — | Stable UUID of this installation. Set it to let users connect their own ChatGPT account when no server-side key is configured. |
| `onno.agent.openai.model` | `String` | — | Responses-compatible model used with the API key. Falls back to `OPENAI_MODEL`, then `gpt-6.1-terra`. |
| `onno.agent.permissions.commands` | `Level` | `ask` | Run application commands and local component actions. Supports `off`, `ask` or `automatic`, as for `onno.agent.permissions.save`. These actions cannot be undone from the chat. |
| `onno.agent.permissions.delete` | `Level` | `ask` | Delete records and restore deleted ones: `off`, `ask` or `automatic`, as for `onno.agent.permissions.save`. |
| `onno.agent.permissions.post` | `Level` | `ask` | Post and unpost documents: `off`, `ask` or `automatic`, as for `onno.agent.permissions.save`. |
| `onno.agent.permissions.save` | `Level` | `ask` | Create and change records. `off`: never. `ask`: the user confirms what the assistant prepared. `automatic`: the user may also let it act without asking; text in a record or an attached file can then mislead it with nobody checking. |
| `onno.agent.requests-per-day` | `Integer` | `0` | Messages per chat user or runs per background identity per UTC day on a server-side key, counted separately per application instance. 0 means no limit. |
| `onno.agent.requests-per-minute` | `Integer` | `0` | Messages per chat user or runs per background identity per UTC minute on a server-side key, counted separately per application instance. 0 means no limit. |
| `onno.agent.workspace-access` | `Boolean` | `true` | Let the assistant use application lookups and screen context, sent to the AI provider. Changes depend on `onno.agent.permissions` and the user. `false` keeps chat and background runs to plain text without tools. |
| `onno.auth.additional-csrf-ignored-paths` | `List<String>` | — | Additional CSRF-exempt Ant path patterns, combined with mandatory framework exemptions, legacy csrf-ignored-paths and AuthPathsContributor beans. Does not grant anonymous access; configure public paths separately. Ignored in resource-server mode. |
| `onno.auth.additional-public-paths` | `List<String>` | — | Additional public Ant path patterns, combined with the mandatory framework paths and legacy public-paths. |
| `onno.auth.csrf-ignored-paths` | `List<String>` | — | Legacy CSRF-exempt Ant path patterns in the cookie-based modes (in-memory, database, OIDC). Combined with the mandatory `/api/auth/login` exemption and `additional-csrf-ignored-paths`; custom or empty values cannot remove the login exemption. Prefer `onno.auth.additional-csrf-ignored-paths` for new configurations. Does not grant anonymous access; configure public paths separately. Ignored in resource-server mode, where CSRF is already disabled. |
| `onno.auth.database.password-min-length` | `Integer` | `8` | Minimum password length, in characters, for a password an account holder or an administrator chooses. Generated one-time passwords are never shorter than 16. |
| `onno.auth.database.seed-password-change-required` | `Boolean` | `true` | Whether accounts seeded from `onno.auth.users` on first boot must set a new password at first sign-in. Keep it on: the configured password sits in a file. Turning it off requires every seed password to satisfy the password policy. |
| `onno.auth.demo.auto-login-username` | `String` | — | In-memory username to authenticate automatically on every anonymous API request. Blank (the default) disables auto-login. The named user must exist in `onno.auth.users` (`in-memory` mode) or in the account store (`database` mode). This bypasses password login and is intended only for public, non-sensitive demos. |
| `onno.auth.embedding.cross-site-cookies` | `Boolean` | `false` | Whether the readable CSRF cookie should use `SameSite=None; Secure` for a cross-site iframe. Disabled by default. The servlet session cookie must be configured the same way through `server.servlet.session.cookie.*`, and HTTPS is required. |
| `onno.auth.embedding.frame-ancestors` | `List<String>` | — | Content-Security-Policy `frame-ancestors` sources allowed to embed the app, for example `'self'` and `https://www.example.com`. Empty (the default) keeps Spring Security's `X-Frame-Options: DENY`. Configuring this list disables that legacy header and emits the explicit CSP directive instead. Cross-site session-based apps must also use HTTPS cookies with `SameSite=None`. |
| `onno.auth.enabled` | `Boolean` | `true` | Master switch for the auth starter. When false, no SecurityFilterChain is contributed and the application can wire its own. |
| `onno.auth.mode` | `Mode` | `in-memory` | Which authentication backend the starter wires. Selecting a mode only changes how identities are authenticated — the `/api/**`-requires-auth model is the same across all of them. <ul> <li>IN_MEMORY (default) — username/password against `onno.auth.users`, session cookie, JSON `/api/auth/login`. Zero external dependencies; accounts live in configuration, so use it for development and demos only.</li> <li>DATABASE — username/password against accounts stored in the application database (table `onno_auth_user`), managed at runtime: create, disable, change roles, reset passwords, force a password change, sign out everywhere. The `onno.auth.users` list only seeds the first accounts into an empty store.</li> <li>OIDC — server-side OpenID Connect authorization-code login against any standard provider (Keycloak, Zitadel, …). Keeps the session-cookie model; "login" becomes a redirect to `/oauth2/authorization/{registrationId}`. Configure the provider with the standard `spring.security.oauth2.client.*` properties.</li> <li>RESOURCE_SERVER — stateless bearer-token validation. The client obtains tokens from the IdP directly and sends `Authorization: Bearer ...`. Configure with `spring.security.oauth2.resourceserver.jwt.issuer-uri`.</li> </ul> |
| `onno.auth.oidc.logout-path` | `String` | `/logout` | Path the SPA navigates to for RP-initiated logout in OIDC mode. A GET here clears the local session and redirects to the IdP's end-session endpoint. Surfaced to the SPA via `/api/auth/me` as `logoutUrl`. |
| `onno.auth.oidc.post-logout-redirect-uri` | `String` | `{baseUrl}` | Where the IdP sends the browser after ending its session. `{baseUrl}` expands to the app's own origin (scheme://host:port), so the user lands back on the SPA shell. This value must be registered under the IdP client's valid post-logout redirect URIs. |
| `onno.auth.oidc.principal-claim` | `String` | — | Token claim used as the authenticated principal name. Defaults from the preset. |
| `onno.auth.oidc.provider` | `Provider` | `keycloak` | Provider preset that supplies default registration id, principal claim, and role sources. |
| `onno.auth.oidc.registration-id` | `String` | — | `spring.security.oauth2.client.registration.*` id used to build the login URL (`/oauth2/authorization/{registrationId}`) surfaced to the SPA. Defaults from the preset (e.g. `keycloak`, `zitadel`); required for CUSTOM in OIDC client mode and unused by stateless resource-server JWT validation. |
| `onno.auth.oidc.roles.client-id` | `String` | — | Keycloak preset: client id whose roles are mapped; required when `clientRoles` is true. |
| `onno.auth.oidc.roles.client-roles` | `Boolean` | `false` | Keycloak preset: also map client-level roles (`resource_access.<clientId>.roles`). |
| `onno.auth.oidc.roles.prefix` | `String` | `ROLE_` | Prefix prepended to each mapped role so `hasRole(..)` works (Spring convention). |
| `onno.auth.oidc.roles.realm-roles` | `Boolean` | `true` | Keycloak preset: map realm-level roles (`realm_access.roles`). |
| `onno.auth.oidc.roles.sources` | `List<RoleSource>` | — | Explicit role sources. When empty, the Provider preset supplies defaults. Each source names a claim and the shape of its value. |
| `onno.auth.public-paths` | `List<String>` | — | Public API/config endpoints permitted without authentication so the login screen can render and authenticate. The SPA shell itself (everything outside `/api/**`) is public by default; only `/api/**` requires a session. Legacy configuration: custom values are combined with the mandatory framework paths. Prefer `onno.auth.additional-public-paths` for new configurations. The defaults are: `/error`, `/api/theme`, `/api/config`, `/api/branding`, `/api/auth/login`, `/api/auth/login/{method}` and `/api/auth/login/{method}/challenge` (application login methods), `/api/auth/me`, `/api/auth/csrf`, `/api/ui/login`. |
| `onno.auth.session.remember-me.allow-ephemeral-key` | `Boolean` | `false` | When key is blank, allow the app to start anyway with a built-in non-secret dev key. Off by default so a multi-node deployment fails fast instead of silently signing cookies a load-balanced peer can't verify. Turn on only for single-node/dev — never with a real secret expectation. |
| `onno.auth.session.remember-me.enabled` | `Boolean` | `true` | Whether to issue and honour the persistent remember-me cookie. |
| `onno.auth.session.remember-me.key` | `String` | — | Secret that signs the remember-me cookie. Set a stable, non-guessable value in production so cookies survive restarts, can't be forged, and validate across every node of a horizontally-scaled deployment. When blank, startup fails fast unless allowEphemeralKey is set (a blank key would otherwise sign cookies with a secret that peer nodes reject, breaking login under a load balancer). |
| `onno.auth.session.remember-me.validity` | `Duration` | `14d` | How long the remember-me cookie stays valid. Defaults to 14 days. |
| `onno.auth.session.timeout` | `Duration` | `8h` | Idle session timeout for the cookie-based modes, applied to the servlet container. Slides on each request. Defaults to 8 hours (a working day) instead of Spring's 30 minutes so parked-but-open tabs don't silently lose their session. Ignored in RESOURCE_SERVER. |
| `onno.auth.users` | `List<User>` | — | Configured user accounts. Empty by default — the starter ships no built-in users. In `in-memory` mode these are the only accounts and live as long as the configuration does. In `database` mode they are copied into the empty account store once, on first boot, and ignored afterwards. Ignored in `oidc` and `resource-server` modes. |

OIDC and resource-server modes also read the standard `spring.security.oauth2.client.*` /
`spring.security.oauth2.resourceserver.*` properties.

## MCP — `onno-mcp-starter` (`OnnoMcpProperties`, prefix `onno.mcp`)

| Property | Type | Default | Meaning |
| --- | --- | --- | --- |
| `onno.mcp.enabled` | `Boolean` | `true` | Master switch. When false, no MCP transport, server, or tools are contributed. |
| `onno.mcp.endpoint` | `String` | `/mcp` | Servlet path the streamable-HTTP MCP transport is mounted at. MCP clients connect here. |
| `onno.mcp.instructions` | `String` | `` | Optional instructions string sent to clients describing how to use the server. When blank, a sensible default is generated. |
| `onno.mcp.posting-enabled` | `Boolean` | `true` | Expose posting tools (post/unpost a document, posting preview). Posting has ledger side-effects, so this is gated separately from ordinary writes. |
| `onno.mcp.server-name` | `String` | `onno` | Name advertised to MCP clients in the initialize handshake. |
| `onno.mcp.server-version` | `String` | `0.1.0` | Version advertised to MCP clients. |
| `onno.mcp.writes-enabled` | `Boolean` | `true` | Expose write tools (create/update catalog and document records). |

## Import — `onno-import-starter` (`OnnoImportProperties`, prefix `onno.import`)

| Property | Type | Default | Meaning |
| --- | --- | --- | --- |
| `onno.import.enabled` | `Boolean` | `true` | Master switch for import endpoints and services. |
| `onno.import.max-file-bytes` | `Long` | — | Maximum accepted CSV file size in bytes. Defaults to 5 MiB. |
| `onno.import.max-rows` | `Integer` | `10000` | Maximum data rows processed by one import request. |
| `onno.import.preview-rows` | `Integer` | `20` | Maximum data rows returned from preview. |

## Print — `onno-print-starter` (`OnnoPrintProperties`, prefix `onno.print`)

| Property | Type | Default | Meaning |
| --- | --- | --- | --- |
| `onno.print.batch.max-records` | `Integer` | `200` | Most records one batch print request may include; larger selections are rejected. |
| `onno.print.enabled` | `Boolean` | `true` | Master switch for print forms. When false, no PrintService, print endpoints or record "Print" actions are registered, even if PrintForm beans exist. |
| `onno.print.pdf.gotenberg.timeout` | `Duration` | `60s` | Timeout of one Gotenberg conversion request. |
| `onno.print.pdf.gotenberg.url` | `URI` | — | Base URL of a Gotenberg service (for a local one, port 3000 on localhost). Setting it enables PDF output. |
| `onno.print.pdf.libreoffice.command` | `String` | — | The soffice executable (a name on the PATH or an absolute path, e.g. /Applications/LibreOffice.app/Contents/MacOS/soffice). Setting it enables PDF output. |
| `onno.print.pdf.libreoffice.timeout` | `Duration` | `120s` | Timeout of one LibreOffice conversion. |
| `onno.print.templates.enabled` | `Boolean` | `true` | Whether holders of `print.templates.manage` may upload replacement templates (stored in the onno_print_templates table) that take precedence over the built-in ones. |
| `onno.print.templates.max-size` | `DataSize` | `10MB` | Largest accepted uploaded template. |

## onno-crm-channels-starter

| Property | Type | Default | Meaning |
| --- | --- | --- | --- |
| `onno.crm.channels.gmail.client-file` | `String` | — | Google OAuth client JSON file outside the application artifact. Defaults to `.config/onno/gmail-client.json` under the JVM's `user.home` directory. |
| `onno.crm.channels.gmail.enabled` | `Boolean` | `false` | Enable the Gmail OAuth adapter. Each connected account (shared or personal) authorizes its own mailbox and gets its own inbox. |
| `onno.crm.channels.gmail.history-import.enabled` | `Boolean` | `false` | Import each mailbox's older mail once, as read history with its files left in Gmail. |
| `onno.crm.channels.gmail.history-import.labels` | `List<String>` | — | Gmail labels whose threads are imported, in this order; `INBOX` by default, add `SENT` for archived threads the studio answered. |
| `onno.crm.channels.gmail.history-import.skip-categories` | `List<String>` | — | Gmail categories left out; `CATEGORY_PROMOTIONS` and `CATEGORY_SOCIAL` (newsletters, social-network notices) by default. |
| `onno.crm.channels.gmail.history-import.threads-per-round` | `Integer` | `20` | Threads one mailbox imports per synchronization round (a round runs every 15 seconds). |
| `onno.crm.channels.gmail.initial-import-days` | `Integer` | `90` | Age limit, in days, of the Inbox messages a mailbox's first import brings in. 0 removes the age limit. A re-scan after Gmail's history expired starts from the mailbox's latest imported email instead. |
| `onno.crm.channels.gmail.initial-import-limit` | `Integer` | `500` | Most Inbox messages a mailbox's first import brings in, newest first. A re-scan after Gmail's history expired applies it to Inbox and to sent mail. 0 removes the count limit. |
| `onno.crm.channels.gmail.redirect-uri` | `String` | `http://127.0.0.1:8090/api/crm/gmail/callback` | Exact registered Google OAuth callback URI; use HTTPS in deployments. |
| `onno.crm.channels.gmail.signature.enabled` | `Boolean` | `false` | Add the sending mailbox's Gmail signature to outgoing CRM email (HTML and plain text). |
| `onno.crm.channels.gmail.tokens-file` | `String` | — | Private writable Google token JSON file. Defaults to `.config/onno/gmail-tokens.json` under the JVM's `user.home` directory. |
| `onno.crm.channels.instagram.activation-cutoff` | `Instant` | — | UTC instant (for example `2026-11-12T09:00:00Z`) from which Instagram messages are imported; messages sent earlier are never imported, even in a conversation that receives a new message later. Used only to seed the account's persisted cutoff in `onno_crm_ig_sync` when it has none; a persisted cutoff is never changed by this property, a restart, a reconnect or pause/resume. When unset, the cutoff is the moment synchronization is first enabled for the account. |
| `onno.crm.channels.instagram.conversation-pages-per-poll` | `Integer` | `4` | Conversation-list pages (25 conversations each) one poll may read. Polling starts at the most recently updated conversation and stops at the account's checkpoint; a longer backlog continues on the next poll, which first rechecks the newest conversations. |
| `onno.crm.channels.instagram.enabled` | `Boolean` | `false` | Enable the single-account Instagram polling adapter. |
| `onno.crm.channels.instagram.threads-per-poll` | `Integer` | `20` | Conversations whose recent messages one poll may download. Conversations unchanged since their last download are skipped and do not count. |
| `onno.crm.channels.instagram.tokens-file` | `String` | — | Private Instagram token JSON file. Defaults to `.config/onno/instagram-tokens.json` under the JVM's `user.home` directory. |
| `onno.crm.channels.telegram.enabled` | `Boolean` | `false` | Enable the Telegram bot adapter: one server-configured bot that serves ordinary bot chats and, when the bot has business mode, per-user Telegram business connections. |
| `onno.crm.channels.telegram.regular-chats-enabled` | `Boolean` | `true` | Accept ordinary (non-business) private chats with the bot into a shared Telegram inbox. When false the bot serves Telegram business connections only: ordinary chats are ignored, no ordinary inbox is created, and replies to existing ordinary chats are not sent. |
| `onno.crm.channels.telegram.token` | `String` | — | Bot token; supply through external secret configuration. |
| `onno.crm.channels.whatsapp.enabled` | `Boolean` | `false` | Enable the single-number WhatsApp Cloud API adapter. |
| `onno.crm.channels.whatsapp.tokens-file` | `String` | — | Private WhatsApp token and webhook signing JSON file. Defaults to `.config/onno/whatsapp-tokens.json` under the JVM's `user.home` directory. |

## Enterprise connectors (`su.onno.enterprise`, separate repo)

Gated by `onno.<connector>.enabled` (e.g. `onno.tochka.enabled`, `onno.yookassa.enabled`). Each reads its
own `onno.<connector>.*` block (base URL, credentials/tokens, timeouts, retry, token cache). See the
[onno-enterprise](https://github.com/onno-erp/onno-enterprise) module READMEs.
