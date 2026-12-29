# onno-auth-starter

Spring Boot (Spring Security) starter that secures a onno application's HTTP API. It contributes a
`SecurityFilterChain`, a small JSON auth API (`/api/auth/*`), and — depending on the selected mode —
a database-backed account store, an in-memory (config-file) user list, server-side OIDC login, or
stateless JWT validation.

The model is deliberately SPA-friendly: **everything outside `/api/**` is public** (so the SPA shell
and login screen can load), **`/api/**` requires an authenticated session**, and a handful of
bootstrap `/api/**` endpoints are whitelisted so login can happen at all. **The authorization model is
identical across all modes** — only *how* an identity is established changes.

## Authentication modes

`onno.auth.mode` selects exactly one backend; each contributes its own `SecurityFilterChain` and the
others stay dormant.

| Mode | Value | How you log in | Session | Extra deps active |
|------|-------|----------------|---------|-------------------|
| Database (recommended) | `database` | `POST /api/auth/login` against accounts in the table `onno_auth_user`, managed at runtime | Cookie (`JSESSIONID`) | a `DataSource` |
| In-memory (default) | `in-memory` | `POST /api/auth/login` against `onno.auth.users` | Cookie (`JSESSIONID`) | none |
| Keycloak OIDC login | `oidc` | Full-page redirect to Keycloak (authorization-code) | Cookie (`JSESSIONID`) | `spring-boot-starter-oauth2-client` |
| Resource server | `resource-server` | Client gets a token from Keycloak, sends `Authorization: Bearer …` | Stateless | `spring-boot-starter-oauth2-resource-server` |

Both OAuth2 starters are on the classpath but stay inert until `mode` selects them and the matching
`spring.security.oauth2.*` properties are present, so an in-memory deployment pays only the jars. The
in-memory mode below is unchanged from earlier versions; jump to [Keycloak](#keycloak-oidc--resource-server)
for the OIDC/resource-server modes.

## Enabling

The starter is **on by default** — adding it to the classpath activates the filter chain. Configure
at least one user:

```yaml
onno:
  auth:
    users:
      - username: admin
        password: "s3cret"      # plaintext here; BCrypt-hashed at startup
        roles: [ADMIN, USER]
```

Auto-configuration (`OnnoAuthAutoConfiguration`) runs **before** Spring Boot's
`SecurityAutoConfiguration` / `UserDetailsServiceAutoConfiguration` and contributes a
`PasswordEncoder` (BCrypt), a `UserDetailsService` (in-memory), an `AuthenticationManager`
(`DaoAuthenticationProvider`), the `SecurityFilterChain`, and the `AuthApiController`. Every bean is
`@ConditionalOnMissingBean`, so the consuming app can override any piece. Set `onno.auth.enabled=false`
to contribute nothing and wire your own security.

### Configuration keys

| Key | Default | Purpose |
|-----|---------|---------|
| `onno.auth.enabled` | `true` | Master switch. When `false`, no `SecurityFilterChain` is contributed and the app wires its own. |
| `onno.auth.mode` | `in-memory` | Backend: `database`, `in-memory`, `oidc`, or `resource-server`. See [modes](#authentication-modes). |
| `onno.auth.database.password-min-length` | `8` | `database` mode: minimum length of a password a holder or administrator chooses. |
| `onno.auth.database.seed-password-change-required` | `true` | `database` mode: accounts seeded from `onno.auth.users` must set a new password at first sign-in. When `false`, every seed password must satisfy the policy or startup fails. |
| `onno.auth.additional-public-paths` | — | Your Ant patterns permitted without authentication, combined with the framework's public paths below (which always stay public) and the implicit "everything outside `/api/**`". `onno.auth.public-paths` is the older name for the same thing and is also combined. |
| `onno.auth.additional-csrf-ignored-paths` | — | Additional CSRF-exempt Ant patterns in cookie-based modes. Combined with the mandatory `/api/auth/login` exemption, legacy `onno.auth.csrf-ignored-paths`, and `AuthPathsContributor` beans. Does not grant anonymous access. |
| `onno.auth.users[*].username` | — | `in-memory`: an account. `database`: a first-boot seed, copied into the empty store once and ignored afterwards. |
| `onno.auth.users[*].password` | — | Plaintext password; BCrypt-encoded at startup. Missing username **or** password fails startup. |
| `onno.auth.users[*].roles` | `[]` | Role names (stored as `ROLE_*` authorities by Spring's `User.roles(...)`). |
| `onno.auth.demo.auto-login-username` | — | **Public demos only:** authenticate every anonymous API request as this configured in-memory user, without sending its password to the browser. Blank disables it. |
| `onno.auth.embedding.frame-ancestors` | `[]` | CSP sources allowed to embed the app (for example `['self', https://www.example.com]`). Empty keeps `X-Frame-Options: DENY`; a non-empty list replaces it with an explicit `Content-Security-Policy: frame-ancestors …`. |
| `onno.auth.embedding.cross-site-cookies` | `false` | Put `SameSite=None; Secure` on the readable CSRF cookie. Enable only for an HTTPS cross-site iframe, together with equivalent `server.servlet.session.cookie.*` settings. |
| `onno.auth.session.timeout` | `8h` | Idle session timeout for the cookie modes (`in-memory`, `oidc`), applied to the servlet container and **overriding** Spring Boot's 30-minute default. Slides on every request. Ignored in `resource-server` (stateless). |
| `onno.auth.session.remember-me.enabled` | `true` | In-memory only: issue a persistent remember-me cookie on login and re-authenticate from it after the session lapses. |
| `onno.auth.session.remember-me.validity` | `14d` | How long the remember-me cookie stays valid. |
| `onno.auth.session.remember-me.key` | — | Secret signing the remember-me cookie. **Set a stable value** so cookies survive restarts and can't be forged. When blank, startup **fails fast** unless `allow-ephemeral-key=true`. |
| `onno.auth.session.remember-me.allow-ephemeral-key` | `false` | Dev escape hatch: when `true`, a blank `key` uses a built-in fixed (non-secret) dev key instead of failing startup. In-memory cookies still depend on the startup password hash when you use this fallback. Never enable in production (the key is public). |

For built-in in-memory users, set an explicit secret to keep remember-me cookies valid across restarts
and across nodes configured with the same users and secret. Changing a user's password or the secret
invalidates their existing cookies. Cookies issued by an earlier release use the previous signature
and require a fresh sign-in after upgrade. Custom user-details services keep password-hash-based signatures.

A restart therefore no longer signs these users out: a cookie stays valid for its full `validity`
until the password or the secret changes, so rotate the secret to revoke every outstanding cookie.
Treat the secret as password-equivalent and give it high entropy (32+ random bytes): the cookie
signature covers a PBKDF2 derivation of the configured password, so a leaked secret plus a captured
cookie allows offline (if slow) password guessing.

Framework public paths (always public):

```
/error
/api/theme
/api/config
/api/branding
/api/auth/login
/api/auth/me
/api/auth/csrf
/api/ui/login
```

These are the `/api/**` paths reachable unauthenticated: the login endpoint plus non-sensitive
bootstrap endpoints (theme, config, branding, current-auth-state, CSRF token, the login screen's
and methods). Everything else under
`/api/**` is `authenticated()`; everything else (the UI shell and assets) is `permitAll()`. Add your
own public patterns with `onno.auth.additional-public-paths`; they are combined with this list,
which always stays public.

## How authentication works

- **Session-based, not HTTP Basic.** Form login, HTTP Basic, and the default logout are all
  explicitly disabled. You authenticate by POSTing JSON to the login endpoint; on success the server
  saves the `SecurityContext` into the HTTP session and returns the standard `JSESSIONID` cookie.
  Send that cookie on subsequent requests.
- **Session creation policy is `IF_REQUIRED`** — a session is created on successful login.
- **Unauthorized `/api/**` requests get `401` with an RFC 9457 problem** (`code: "unauthenticated"`, no redirect
  to a login page).

### Public demo auto-login and iframe embedding

For a public, non-sensitive demo, `onno.auth.demo.auto-login-username` names one user from
`onno.auth.users`. Anonymous API requests are authenticated server-side with that user's roles, so
the browser never receives a demo password. This deliberately bypasses sign-in; do not enable it for
private or production data.

Framing stays denied unless `onno.auth.embedding.frame-ancestors` explicitly allowlists the parent
origin. For a cross-site iframe using session auth, also serve both pages over HTTPS and configure
the standard Spring Boot cookie settings:

```yaml
server:
  servlet:
    session:
      cookie:
        same-site: none
        secure: true
onno:
  auth:
    demo:
      auto-login-username: manager
    embedding:
      frame-ancestors: ["'self'", "https://www.example.com"]
      cross-site-cookies: true
```

Prefer hosting the landing page and demo under the same registrable domain. Browsers or privacy
extensions that block all third-party cookies can still prevent session-backed mutations in a
truly cross-site iframe.

### Session longevity & recovery

A long-lived SPA tab should not silently lose its session and dump the user back at login. Three
mechanisms keep a signed-in tab working:

- **Longer sliding session.** `onno.auth.session.timeout` (default `8h`, vs. Spring's 30 min) is
  applied to the container and slides on every request, so an actively-used or merely-parked-but-open
  tab keeps its session for a working day.
- **Remember-me (in-memory mode).** A successful password login also sets a signed remember-me cookie
  (`onno.auth.session.remember-me.*`). A request whose session has expired — idle past the timeout, or
  a reopened browser — is re-authenticated from that cookie by Spring's `RememberMeAuthenticationFilter`,
  so the user stays signed in without re-entering credentials. `POST /api/auth/logout` cancels the
  cookie so sign-out is final.
- **Silent re-auth (OIDC mode).** The SPA, on losing its session, redirects to the IdP authorization
  endpoint. If the IdP's SSO session is still alive the round-trip is invisible and the app reloads
  already signed in; only when both the app session **and** the SSO session are gone does the user see
  the IdP login. (Set a generous SSO Session Idle/Max on the realm to widen this window.)

The SPA's `AuthProvider` drives the client side: a 4-minute `/api/auth/me` heartbeat plus a 401 hook on
every data call route a lapsed session into recovery (remember-me re-auth, or the OIDC redirect)
instead of a dead panel. The UI shows no error toast for the 401 itself; the recovery is the answer.

### CSRF model

CSRF protection is **enabled** using `CookieCsrfTokenRepository.withHttpOnlyFalse()`:

- The token is delivered to the client in a **non-HttpOnly `XSRF-TOKEN` cookie**, readable by
  JavaScript.
- Mutating requests (`POST`/`PUT`/`PATCH`/`DELETE`) must echo it back in the **`X-XSRF-TOKEN`**
  header. (The request handler uses the raw token value — `CsrfTokenRequestAttributeHandler` — not
  the BREACH-protected encoded form.)
- **Clients that can't read the cookie** — native mobile apps in particular (iOS hides `Set-Cookie`
  from JS and there's no `document.cookie`) — fetch the token from **`GET /api/auth/csrf`** instead
  and echo it in the same header. Browser SPAs don't need it; they read the cookie directly.
- A `CsrfCookieFilter` runs on every request and materializes the deferred token, so the
  `XSRF-TOKEN` cookie is present after the **first response** to a fresh client (e.g. `GET /api/auth/me`),
  rather than only after something downstream happens to read it.
- **`POST /api/auth/login` is always exempt from CSRF** — custom or empty CSRF-exclusion
  lists cannot remove this exemption. Other mutations require the header unless explicitly exempted.

Use `onno.auth.additional-csrf-ignored-paths` for additional Ant patterns. The legacy
`onno.auth.csrf-ignored-paths` is still supported and merged, rather than replacing the mandatory
login exemption. Public access and CSRF exemptions are independent: neither implies the other.
Application-defined `/api/auth/login/{method}[/challenge]` endpoints remain CSRF-protected by default.

```yaml
onno:
  auth:
    additional-public-paths:
      - /api/public/intake
    additional-csrf-ignored-paths:
      - /api/public/intake
```

Starters may contribute endpoints without overriding a `SecurityFilterChain` or mutating bound
properties. Register one or more `su.onno.auth.spi.AuthPathsContributor` beans (the interface lives
in `onno-framework`, so a connector need not depend on the auth starter):

```java
@Bean
AuthPathsContributor intakePaths() {
    return new AuthPathsContributor() {
        @Override
        public List<String> publicPaths() {
            return List.of("/api/public/intake");
        }

        @Override
        public List<String> csrfIgnoredPaths() {
            return List.of("/api/public/intake");
        }
    };
}
```

All contributors are combined with configuration and mandatory framework paths; duplicates are
removed. Public patterns apply in every mode, including the database account-session guard.
CSRF exclusions apply only in cookie-based modes; `resource-server` keeps CSRF disabled.
Contributors affect the default onno chains, not an application-owned `SecurityFilterChain`.

### Endpoints (`AuthApiController`, base path `/api/auth`)

| Method | Path | Auth | Body | Response |
|--------|------|------|------|----------|
| `POST` | `/api/auth/login` | public, CSRF-exempt | `{"username":"...","password":"...","remember":true}` | `200` `{"authenticated":true,"username":"...","roles":["ROLE_ADMIN",...]}`; `401` problem without a detail of its own on bad credentials (the login page shows its own localized text); `400` if username/password missing. `remember` is optional (default `true`) and, when remember-me is enabled, controls whether the persistent cookie is issued |
| `POST` | `/api/auth/login/{method}/challenge` | public, CSRF-protected | the method's own JSON | The first step of an application [`LoginMethod`](#application-login-methods) (e.g. send a code): `200` with its non-secret result; `401` with the method's message as `detail` when it refuses; `404` for an unknown method; `409` in `oidc`/`resource-server` mode |
| `POST` | `/api/auth/login/{method}` | public, CSRF-protected | the method's own JSON (+ optional `remember`) | Signs in the account the `LoginMethod` names: `200` `AuthUser`; `401` (with the method's message as `detail` when it refuses) for wrong credentials and for an unknown, disabled or locked account; `404` for an unknown method; `409` in `oidc`/`resource-server` mode |
| `GET` | `/api/auth/me` | public | — | Current user, or `{"authenticated":false,"username":"","roles":[]}` when anonymous |
| `GET` | `/api/auth/csrf` | public | — | This session's CSRF token: `{"token":"...","headerName":"X-XSRF-TOKEN","parameterName":"_csrf"}`. For clients that can't read the `XSRF-TOKEN` cookie; `token` is `null` in `resource-server` mode (CSRF off) |
| `POST` | `/api/auth/logout` | authenticated (needs CSRF header) | — | `204 No Content`; cancels the remember-me cookie, clears the security context, and invalidates the session |

`roles` are the granted authorities verbatim, so they include the `ROLE_` prefix (a `USER` role
appears as `ROLE_USER`).

Every `AuthUser` response also carries three routing hints the SPA uses to render the right
affordance without knowing the server's config:

- `mode` — `"in-memory"`, `"database"`, `"oidc"`, or `"resource-server"`.
- `passwordChangeRequired` — `true` while a `database`-mode account signed in with a one-time
  password; the SPA shows only the change-password screen until it is replaced.
- `loginUrl` — where to send the browser to sign in. Non-null **only in OIDC mode**
  (`/oauth2/authorization/{registrationId}`); the server-driven login screen renders an SSO button
  per provider instead of the password form.
- `logoutUrl` — where to send the browser to sign out. Non-null **only in OIDC mode** (the
  RP-initiated-logout path, default `/logout`); see below.

In OIDC and resource-server modes there is no password manager, so `POST /api/auth/login` returns
`409 Conflict` (with the `AuthUser` so the SPA can read `loginUrl`) instead of authenticating.

## Database accounts (`mode: database`)

Config-file users never go away: whatever sits in `application.yaml` stays a valid login for as long
as the file says so, and agent-built apps tend to inherit `admin`/`admin` from a template. Database
mode makes the application database the source of truth instead:

```yaml
onno:
  auth:
    mode: database
    users:                       # first-boot seed only — remove after the first sign-in
      - username: admin@acme.test
        password: change-me-on-first-login
        roles: [ADMIN]
```

- **Store.** Accounts live in the framework-managed table `onno_auth_user` (created on startup), not
  in a catalog, so password hashes are never reachable through the generic REST, MCP, import or
  export surfaces. Replace the storage by declaring your own `UserStore` bean.
- **Seeding.** When the store is empty, each `onno.auth.users` entry is copied in once, flagged so the
  holder must replace the configured password at first sign-in. This required step also works in
  `onno.web.read-only` mode. Voluntary password changes and account administration stay blocked
  by the read-only policy when the web starter is installed. Once any account exists the list is
  ignored (a startup warning tells you to delete it). With no accounts and no seeds, startup warns
  that nobody can sign in.
- **Management.** `UserAccounts` (inject it) creates accounts with a generated one-time password,
  disables/enables them, replaces roles, resets passwords and signs an account out everywhere. The
  last enabled account holding `users.manage` (`AuthPermissions.MANAGE_USERS`, granted in the app's
  `RoleGrants`) can be neither disabled nor demoted. When no seed would hold `users.manage`, the
  first seeded account gets the first declared role that grants it (logged). When accounts already exist but
  none holds `users.manage` (for example after upgrading from the `ADMIN` superuser), startup logs a
  warning naming the roles that grant it. Account roles are
  normalized when written (`role_manager` → `MANAGER`); roles stored earlier are normalized when
  compared.
- **Immediate effect.** Each change bumps the account's security stamp. A guard filter re-reads the
  account on every request and signs out sessions issued under an older stamp (`401
  session_revoked`); remember-me cookies are bound to the stamp too.
- **Forced change.** While a one-time password is pending, every API call including the agent chat, other than non-chat `/api/auth/**`
  and the public paths answers `403 password_change_required`, and the SPA shows a change-password
  screen.
- **Policy.** Minimum length (`onno.auth.database.password-min-length`), at most 72 bytes (bcrypt),
  not equal to the username, different from the current password.
- **Identity.** Accounts are logins, not business records. Link one to an employee with an
  `IdentityLink.of(Employee.class, "email")` bean.
- **UI.** Render `@onno/ui`'s `<UserAccounts />` on an admin page (account list, create, roles,
  disable, reset, sign out) and `<ChangePassword />` wherever holders should change their own
  password.

| Method | Path | Auth | Body | Response |
|--------|------|------|------|----------|
| `GET` | `/api/auth/password-policy` | authenticated | — | `{"minLength":8}` |
| `POST` | `/api/auth/password` | authenticated | `{"currentPassword":"…","newPassword":"…"}` | `204`; the session and remember-me cookie are re-issued under the new stamp. `400` with `detail` on a wrong current password or a policy breach |
| `GET` | `/api/auth/users` | `users.manage` | — | Accounts (`id`, `username`, `roles`, `enabled`, `passwordChangeRequired`, `createdAt`, `passwordChangedAt`, `lastLoginAt`) |
| `POST` | `/api/auth/users` | `users.manage` | `{"username":"…","roles":["…"],"password":null}` | `201` `{account, temporaryPassword}` — the generated one-time password is returned only here. `409` on a duplicate username |
| `PATCH` | `/api/auth/users/{id}` | `users.manage` | `{"roles":[…]?,"enabled":bool?}` | The account. `409` when it would remove the last enabled holder of `users.manage` |
| `POST` | `/api/auth/users/{id}/reset-password` | `users.manage` | — | `{"temporaryPassword":"…"}`; the account is signed out everywhere |
| `POST` | `/api/auth/users/{id}/sign-out` | `users.manage` | — | The account; every session and remember-me cookie ends |

Not yet included (tracked in #545): password reset by e-mailed link, one-time-code login, password
expiry/history, lockout, and a login journal with an active-session list.

## End-to-end recipe (curl)

```bash
BASE=http://localhost:8080
JAR=cookies.txt

# 1) Hit any public endpoint to receive the XSRF-TOKEN cookie.
curl -s -c "$JAR" "$BASE/api/auth/me"
#   -> {"authenticated":false,"username":"","roles":[]}

# 2) Log in (CSRF-exempt). Stores JSESSIONID + a fresh XSRF-TOKEN in the jar.
curl -s -b "$JAR" -c "$JAR" \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"s3cret"}' \
  "$BASE/api/auth/login"
#   -> {"authenticated":true,"username":"admin","roles":["ROLE_ADMIN","ROLE_USER"]}

# 3) Call a protected GET — session cookie alone is enough (no CSRF on safe methods).
curl -s -b "$JAR" "$BASE/api/some/resource"

# 4) Call a protected mutation — must send the token from the cookie as X-XSRF-TOKEN.
XSRF=$(awk '/XSRF-TOKEN/ {print $7}' "$JAR")
curl -s -b "$JAR" \
  -H "X-XSRF-TOKEN: $XSRF" \
  -H 'Content-Type: application/json' \
  -d '{ ... }' \
  "$BASE/api/some/resource"

# 5) Log out (also a mutation, so it needs the CSRF header).
curl -s -b "$JAR" -X POST -H "X-XSRF-TOKEN: $XSRF" "$BASE/api/auth/logout"
```

## OIDC (Keycloak, Zitadel, …)

The `oidc` and `resource-server` modes are plain Spring Security OAuth2 — **any** standard OIDC
provider works by pointing `spring.security.oauth2.*` at its issuer. The only provider-specific
concern is how token claims carry roles, which `onno.auth.oidc` handles via a `provider` **preset**:

- **Keycloak** — roles under `realm_access.roles` (+ optional `resource_access.<client>.roles`), each
  an object wrapping a `roles` array.
- **Zitadel** — roles under `urn:zitadel:iam:org:project:roles`, an object whose **keys** are the role
  names.
- **custom** — you spell out the claim sources yourself.

> **Breaking change (vs. the earlier Keycloak-only draft):** configuration moved from
> `onno.auth.keycloak.*` to `onno.auth.oidc.*`, and `role-prefix` is now `oidc.roles.prefix`.

### `oidc` — server-side login (recommended for the SPA)

The browser session stays cookie-based; "logging in" becomes a full-page redirect to the IdP's
authorization endpoint, and Spring exchanges the code server-side.

```yaml
onno:
  auth:
    mode: oidc
    oidc:
      provider: keycloak            # keycloak | zitadel | custom (fills the role defaults below)
      # registration-id: keycloak   # preset default; must match the registration id below
      # principal-claim: preferred_username
      logout-path: /logout                    # RP-initiated logout endpoint (see below)
      post-logout-redirect-uri: "{baseUrl}"   # where the IdP returns after sign-out
      roles:
        prefix: "ROLE_"
        # Keycloak ergonomics (ignored by other presets):
        realm-roles: true           # map realm_access.roles
        client-roles: false         # also map resource_access.<client-id>.roles
        client-id: rentals-app      # required only when client-roles: true
spring:
  security:
    oauth2:
      client:
        provider:
          keycloak:
            issuer-uri: http://localhost:8080/realms/onno
        registration:
          keycloak:
            client-id: rentals-app
            client-secret: ${KEYCLOAK_CLIENT_SECRET:}
            authorization-grant-type: authorization_code
            scope: [openid, profile, email]
```

**Zitadel** is the same, with `provider: zitadel` and a Zitadel registration (roles map from the URN
claim automatically — no `roles` config needed):

```yaml
onno:
  auth:
    mode: oidc
    oidc:
      provider: zitadel             # registration-id defaults to "zitadel"
spring:
  security:
    oauth2:
      client:
        provider:   { zitadel: { issuer-uri: https://your-instance.zitadel.cloud } }
        registration:
          zitadel: { client-id: "...", client-secret: "...", scope: [openid, profile, email] }
```

On the IdP **client**, register:

- **Valid redirect URIs**: `http://localhost:8080/login/oauth2/code/{registrationId}` (the Spring
  callback — e.g. `…/login/oauth2/code/keycloak`).
- **Valid post logout redirect URIs**: `http://localhost:8080/*` (so logout can return to the app).

Roles are read from **both** the ID token / userinfo (Zitadel) and the access token (Keycloak's
default), so mapping works regardless of the IdP and any "add to ID token" mapper. The principal name
is re-keyed to `principal-claim` (default `preferred_username`) so the framework sees a real username
rather than the `sub` UUID.

#### RP-initiated logout

Clearing only the local session would leave the IdP SSO session intact, so the next "login" would
silently re-authenticate without a prompt. In OIDC mode the starter wires **RP-initiated logout**: the
SPA navigates (full page) to `logout-path` (default `/logout`), which

1. clears the local Spring session, then
2. redirects the browser to the IdP's `end_session_endpoint` with an `id_token_hint`, and
3. the IdP ends its session and redirects back to `post-logout-redirect-uri` (`{baseUrl}` → the app
   origin), landing on the SPA shell as an anonymous user.

The SPA discovers this URL from `logoutUrl` on `/api/auth/me` and switches its logout button from a
`fetch` POST to a navigation automatically — no app code changes between modes. The endpoint is a
`GET` (so a plain navigation works, symmetric with the login redirect); the only trade-off versus the
CSRF-protected POST default is that a forced sign-out is possible, which is benign.

### `resource-server` — stateless bearer tokens

For non-browser clients (or a SPA that manages its own tokens). The client obtains a token from the
IdP directly and sends it as `Authorization: Bearer …`; the app validates the JWT signature against
the issuer's JWKS on every request. No session, no CSRF.

```yaml
onno:
  auth:
    mode: resource-server
    oidc:
      provider: keycloak            # or zitadel / custom — same role presets
spring:
  security:
    oauth2:
      resourceserver:
        jwt:
          issuer-uri: http://localhost:8080/realms/onno
```

OAuth2 scopes are preserved as `SCOPE_*` authorities (matching Spring's default), with IdP roles added
on top. `/api/auth/login` and `/api/auth/logout` are inert here — token lifecycle is the client's
responsibility.

### `custom` — any other IdP

When neither preset fits, set `provider: custom` and list the role claims explicitly. Each source is a
claim path + a `shape` (`array` = a string array or a `{roles:[…]}` wrapper; `object-keys` = an object
keyed by role name). Claim paths resolve as a literal key first (so keys containing dots, like the
Zitadel URN, work) then by dotted-path walking.

`registration-id` is required only in OIDC client mode, where it builds the authorization URL. A
stateless `resource-server` using custom JWT claims has no client registration and may omit it.

```yaml
onno:
  auth:
    mode: oidc
    oidc:
      provider: custom
      registration-id: my-idp
      principal-claim: email
      roles:
        prefix: "ROLE_"
        sources:
          - { claim: "urn:zitadel:iam:org:project:123456:roles", shape: object-keys }
          - { claim: "realm_access", shape: array }
```

### OIDC config keys (`onno.auth.oidc.*`)

| Key | Default | Purpose |
|-----|---------|---------|
| `provider` | `keycloak` | Preset: `keycloak` \| `zitadel` \| `custom`. Fills registration id, principal claim, and role sources. |
| `registration-id` | preset | Matches `spring.security.oauth2.client.registration.*`; builds the OIDC login URL. Required for `custom` only in OIDC client mode; unused by resource-server JWT validation. |
| `principal-claim` | `preferred_username` | Token claim used as the authenticated principal name. |
| `logout-path` | `/logout` | OIDC RP-initiated-logout endpoint surfaced to the SPA as `logoutUrl`. |
| `post-logout-redirect-uri` | `{baseUrl}` | Where the IdP returns after sign-out; must be registered on the client. |
| `roles.prefix` | `ROLE_` | Prefix prepended to each mapped role (so `hasRole(...)` works). |
| `roles.sources[*]` | preset | Explicit `{ claim, shape }` role sources. Overrides the preset defaults. |
| `roles.realm-roles` | `true` | Keycloak preset: map `realm_access.roles`. |
| `roles.client-roles` | `false` | Keycloak preset: also map `resource_access.<client-id>.roles`. |
| `roles.client-id` | — | Keycloak preset: client whose roles are mapped; **required** when `client-roles: true`. |

### Login screen methods

The available methods are exposed to the UI through the `su.onno.auth.spi.AuthMethodsProvider` bean
(contract in `onno-framework`), so the web starter can describe the login screen without depending on
this module. `GET /api/ui/login` answers plain JSON — a password form and/or one button per SSO
provider, plus any demo accounts — and the React login screen renders it, so adding an IdP needs no
client change.

`AuthMethodsProvider` is the single source of the password flag, mode, and logout URL. To **add** a
sign-in button without replacing it — e.g. a connector that is itself an identity provider — register
an additive `su.onno.auth.spi.AuthMethodsContributor` bean; the UI appends every contributor's
`ssoProviders()` to the base list. Each `SsoProvider` carries its own `authorizationUrl`, so a button
need not follow the OIDC `/oauth2/authorization/{id}` convention (a Telegram flow can point at
`/api/auth/telegram/start`):

```java
@Bean
AuthMethodsContributor telegramLogin() {
    return () -> List.of(new SsoProvider("telegram", "Telegram", "/api/auth/telegram/start"));
}
```

A provider may also give its button a brand logo via the optional fourth argument, `iconUrl`, and a
full, already-localized label via `buttonLabel`. The mark is rendered on the **right** of the label
and flows to every client that reads the auth-methods list — not just the web login page. The
connector that owns the provider serves the asset; the framework only renders the URL it is given:

```java
@Bean
AuthMethodsContributor telegramLogin() {
    return () -> List.of(new SsoProvider(
            "telegram", "Telegram", "/api/auth/telegram/start",
            "/api/auth/telegram/logo.svg",   // iconUrl: the provider's brand logo
            false,                           // monochrome: false = keep brand colors (Telegram blue)
            "Войти через Telegram"));        // buttonLabel: full text, shown verbatim
}
```

- **`iconUrl`** is shown in **full color by default**, so a real brand logo keeps its colors. Pass
  `monochrome = true` for a single-color glyph instead: the framework then tints the SVG to the
  button's text color (as if drawn in `currentColor`), so it reads in both light and dark themes.
- **`buttonLabel`**, when set, replaces the default `"Continue with {provider}"` framing entirely —
  use it when the label is already a complete localized phrase, so it isn't double-wrapped into a
  mixed-language string. Leave it null to keep the default framing (override the wording via the
  `login.sso` key in [`onno.ui.messages`](../onno-web-starter/README.md)).

The three- and four-argument constructors remain (they default `monochrome = false` and
`buttonLabel = null`), so existing buttons need no change. When a deployment offers both a password
form and SSO buttons, the login screen splits into two steps — a method picker, then the credentials
form behind a back link — so it stays uncluttered; single-method screens render inline as before.

### Application login methods

For a sign-in that is neither a password nor an SSO redirect — a one-time code by e-mail/SMS, a
magic link, a badge scan — register a `su.onno.auth.spi.LoginMethod` bean. The method only decides
*who* the caller is; the framework then establishes the session exactly like a password login
(session-id rotation, remember-me, last-login stamp, database-mode session guard). Pair it with the
app's own React login page (`defineApp({ login })`, see [`@onno/ui`](../onno-ui/README.md#custom-login-page)).

```java
@Component
class EmailCodeLogin implements LoginMethod {
    private final OneTimeCodes codes;                  // the app's service: store, expire, throttle
    EmailCodeLogin(OneTimeCodes codes) { this.codes = codes; }

    @Override public String id() { return "code"; }   // POST /api/auth/login/code[/challenge]

    @Override public Map<String, Object> challenge(Map<String, Object> input) {
        codes.send((String) input.get("email"));        // answer the same whether or not it exists
        return Map.of("sent", true);                    // sent to the browser: never the code
    }

    @Override public String authenticate(Map<String, Object> credentials) {
        return codes.verify((String) credentials.get("email"), (String) credentials.get("code"))
                .orElseThrow(() -> new LoginRejectedException("The code is wrong or has expired"));
    }
}
```

- The returned username must be an account of the configured store (`database` or `in-memory`);
  unknown, disabled and locked accounts answer the same `401` as wrong credentials. Custom methods
  are unavailable (`409`) in `oidc`/`resource-server` modes, where the identity provider owns sign-in.
- Unlike the password login, these endpoints stay **CSRF-protected**; the SPA already holds the
  `XSRF-TOKEN` cookie from its `/api/auth/me` call. Native clients fetch it from `/api/auth/csrf`.
- The method owns abuse controls: code expiry, attempt limits and send throttling.
- Method ids are lower-case letters, digits and dashes; duplicates fail at startup.

## Gotchas

- **No default credentials.** `onno.auth.users` is empty by default — if you configure none, no one
  can log in. There is no built-in `admin`/`admin`; it only ever appears because a config file says so.
- **In-memory users are permanent.** In `in-memory` mode the config list is the account set and
  cannot be changed at runtime. Use `mode: database` for anything real.
- **Passwords are plaintext in config, hashed at startup.** Put real secrets behind environment
  variables / a secrets manager, not in committed YAML.
- **Mutations need `X-XSRF-TOKEN`.** A `403` on a `POST`/`PUT`/`PATCH`/`DELETE` almost always means a
  missing or stale CSRF header — read it from the `XSRF-TOKEN` cookie. Login is the only exemption.
- **It owns the whole chain.** The bean is `@ConditionalOnMissingBean(SecurityFilterChain.class)`, so
  if your app already defines a `SecurityFilterChain`, this starter's chain is **not** applied (its
  controller and the auth beans still are). To customize selectively, prefer overriding the narrower
  beans or `onno.auth.additional-public-paths`.
- **OIDC needs the `spring.security.oauth2.client.*` registration.** Setting `mode: oidc` without a
  configured client registration fails startup — the mode expects a `ClientRegistrationRepository`.
- **Register the post-logout redirect URI.** If `post-logout-redirect-uri` (the app origin) is not in
  the Keycloak client's *Valid post logout redirect URIs*, Keycloak refuses the redirect and the user
  is stranded on a Keycloak error page after sign-out.
- **`{baseUrl}` resolves from the request.** Behind a reverse proxy, make sure forwarded-header
  handling is on (`server.forward-headers-strategy=framework`) so `{baseUrl}` expands to the public
  origin and not the internal `http://localhost`.

There is no superuser: the application's `RoleGrants` bean decides what each role may do (an app
without one runs open — every signed-in user may do everything). IdP and account roles are
normalized the same way (`ROLE_manager` → `MANAGER`; the configured `roles.prefix` is added to the
normalized name) and matched to the declared roles, or to other names through `fromIdp(...)`.
Every `EntityAccessPolicy` constrains every role — that is how privacy boundaries hold for everyone
(for example, CRM personal-account records must use owner-scoped APIs).

## Agent chat (experimental)

A chat with an AI model for signed-in users, shown under the desktop workspace. With `onno-web-starter`
the assistant answers questions about the application's records, links to them, and opens lists,
records and prefilled New forms. It also creates and changes records, for example from an attached Excel
table, posts and unposts documents, deletes and restores records and runs the application's commands, always under the user's
own rights. **By default it does nothing without asking**: the chat shows what it prepared, up to 300 records per reply, and
the user confirms. **Undo** under the reply takes back what was done, except commands, until the user signs out.

**Permissions.** With the shield button in the chat each user sets every kind of action to *Off*, *Ask* or *Automatic*
(kept in the browser). The application sets the limit, and *Automatic* is not offered until it allows it:

```yaml
onno:
  agent:
    permissions:
      save: automatic   # create and change records
      post: ask         # the default for all four
      delete: off       # never offered
      commands: ask
```

*Automatic* means nobody checks: text in an attached file or in a record can mislead the model into changes the user
did not ask for. Allow it only where a wrong change is cheap and can be undone. Role grants, record policies, period close and
history apply to the assistant like to the user.

**What it looks up is sent to the AI provider.** It reads what the signed-in user may read (roles and
record policies apply), never `secret` attributes. If records must not leave your installation, set
`ONNO_AGENT_WORKSPACE_ACCESS=false`: the chat then sees only what the user types and attaches.

**So are attached files.** A message takes up to 5 images (PNG, JPEG, GIF, WebP), PDFs, Excel workbooks
(`.xlsx`, with `onno-web-starter`) or UTF-8 text files such as CSV, 10 MB together, of which 200 KB text. A workbook
is read as the text of its cells. The content decides what a file is, not its name. Files are
not written to disk, the database or the HTTP session: they stay in the memory of the instance that received
them for follow-up questions, up to an hour after their last use and 64 MB in all. After that the assistant asks
for the file again. The model has to support images and PDFs; one that refuses them ends in
`agent.error.fileRejected`. Files travel as Base64 in JSON, so a proxy in front of the application must accept
request bodies of 14 MB (nginx: `client_max_body_size`).

Configure one of three providers; the first match wins. Every
`onno.agent.*` property is in [CONFIGURATION.md](../docs/CONFIGURATION.md), and each can be set as an
environment variable, as below. Keep keys out of Git and browser configuration.

**Any Chat Completions-compatible provider.** Use the base URL and model id from its documentation;
onno appends `/chat/completions`.

```dotenv
ONNO_AGENT_ENABLED=true
ONNO_AGENT_BASE_URL=https://provider.example/v1
ONNO_AGENT_API_KEY=your-provider-api-key
ONNO_AGENT_MODEL=your-model-id
```

**An OpenAI API key.** `OPENAI_MODEL` is optional and must support the Responses API.

```dotenv
ONNO_AGENT_ENABLED=true
OPENAI_API_KEY=your-openai-api-key
```

Both spend your key for every signed-in user, which is why they need `ONNO_AGENT_ENABLED=true`.
There is no limit by default: set `ONNO_AGENT_REQUESTS_PER_MINUTE` or `ONNO_AGENT_REQUESTS_PER_DAY`
to cap each user's messages. Counters are per application instance and reset on restart.

**Each user's own ChatGPT account.** Generate a UUID once with `uuidgen` and keep it stable for the
installation.

```dotenv
ONNO_AGENT_OPENAI_HOST_ID=your-generated-uuid
```

**Agent** then opens a sign-in dialog. The user approves access in a new browser tab, lands on a
`http://127.0.0.1:1455/auth/callback?…` page that does not load, and pastes its address into the
dialog. The connection lasts for the onno session. See the
[Sign in with ChatGPT developer guide](https://developers.openai.com/siwc/token-sharing-open-source)
for access to ChatGPT plans in remotely hosted apps.

To run the bookstore example with a root `.env` (ignored by Git), start `npm run dev` in one terminal
and the backend in another:

```bash
( set -a; . ./.env; npm run dev:backend )
```

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/agent/status` | Whether the chat is ready, and how a user gets it ready. |
| POST | `/api/agent/connection/attempt` | Sign-in only: start an attempt and return its `authorizeUrl`. |
| POST | `/api/agent/connection/callback` | Sign-in only: finish the attempt with `{"url": "…"}`; answers the new status. |
| DELETE | `/api/agent/connection` | Sign-in only: disconnect and revoke. 502 `agent.error.revocation` means disconnected here, but the provider did not confirm. |
| GET | `/api/agent/models` | Available models and their reasoning levels. |
| GET / POST | `/api/agent/conversations` | List or create conversations. |
| GET / DELETE | `/api/agent/conversations/{id}` | Read or delete one. |
| POST | `/api/agent/conversations/messages` | Send the first message; the conversation is saved with the reply. |
| POST | `/api/agent/conversations/{id}/messages` | Send `text` and/or `files` with optional `model`, `effort` and `mode` (`guided`, `plan`, `builder`). |
| POST | `/api/agent/conversations/{id}/changes/{changesId}/apply` | Carry out what the last proposal prepared. |
| POST | `/api/agent/conversations/{id}/changes/{changesId}/undo` | Take back what was done. |
| POST | `/api/agent/conversations/{id}/stop` | End the reply being written and keep what was said. |

Both send commands stream the reply to a client that accepts `text/event-stream`; see
[the API reference](../docs/HEADLESS_READ_API.md#agent-chat). One reply may take several requests to the
provider and counts as one message toward the limits above. The model must support tool calls.
Conversations live in the onno session and end with it.

Add [`AgentToolContributor` beans](../docs/EXTENDING.md#extending-the-in-app-agent) for extra
read-only lookups. A [page](../onno-ui/README.md#agent-tools-on-a-page) can include selected context
and local actions in `screen.components`. Only share values the provider may see. The commands
permission also controls page actions. The live response may contain a single `screenAction`.
It can run once in the original component and has no chat undo.

## Background agents

Enable `onno.agent.background-enabled=true` and configure a server key using either
`onno.agent.base-url` with `api-key` and `model`, or `onno.agent.openai.api-key` (also
`OPENAI_API_KEY`). A missing server credential fails startup. The chat switch
`onno.agent.enabled` is independent. A user's ChatGPT connection is never used by jobs.
For a separate worker process with no HTTP server, set `onno.auth.enabled=false` there
to omit servlet security. Keep authentication enabled in the web application.

Inject `su.onno.agent.spi.AgentRuntime` into a job. Resolve a named service identity from
application-controlled roles, keep instructions in code and supply the work item as input.
For example, with the [dispatch lookup](../docs/EXTENDING.md#extending-the-in-app-agent) installed, the job can run this code.

```java
var worker = subjects.build("dispatch-brief", Set.of("DISPATCH_READER"));
var result = runtime.run(new AgentRuntime.Request("shop.dispatch", worker,
        "Use shop_dispatch_cutoffs and summarize today's remaining options.",
        "Prepare the afternoon brief.", Set.of("shop_dispatch_cutoffs")));
```

Here `subjects` is an `AccessSubjectResolver`. Use roles your app grants. Each call is synchronous,
outside the business transaction, with no HTTP session or conversation. Instructions and input
each allow 8,000 characters. With an empty set there are no tools. Unavailable names fail before
spending quota, as does requesting any tool with `workspace-access=false`. A run can use the web
workspace's five built-in lookups and application contributors. No chat actions are offered.

`result.id()` identifies the run, `text()` holds the final answer and `calls()` lists successful
lookup names in order. Check that required lookups ran and recheck the record before acting.
Incomplete replies fail. The same per-minute and daily limits apply separately per background
username on each instance. Each run counts once, including runs with several model turns.
The application owns scheduling, retries and delivery. See the [bookstore example](../example/README.md#order-briefs).

## Error contract

Errors, from the controllers and from the security filters alike, are RFC 9457
`application/problem+json` through `onno-error-starter`: human-readable `detail`, stable `code`
(`unauthenticated`, `access_denied`, `password_policy`, `conflict`, …). No `server.error.*` opt-in is
needed. See the
[HTTP error contract](../docs/HEADLESS_READ_API.md#http-errors-and-domain-exceptions).
