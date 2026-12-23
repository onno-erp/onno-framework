# onno-error-starter

The one HTTP error contract of onno Spring MVC applications: every failure of the framework's
endpoints, and every typed `su.onno.error` exception wherever it is thrown, answers an RFC 9457
problem (`application/problem+json`), independent of `server.error.include-message` and stacktrace
settings. `onno-web-starter` and `onno-auth-starter` depend on it, so an application with either
gets it; a headless MVC application adds it directly. It has no properties. The wire contract is also in
[HEADLESS_READ_API.md](../docs/HEADLESS_READ_API.md#http-errors-and-domain-exceptions).

```kotlin
implementation("su.onno:onno-error-starter:$onnoVersion")
```

To answer the typed exceptions differently, declare your own `OnnoExceptionHandler` (or
`OnnoFrameworkExceptionHandler`) bean, or an advice with a higher precedence. A security filter
writes the same body with `OnnoProblems.write(response, status, code, message)`.

## The contract

```json
{
  "type": "urn:onno:error:validation",
  "title": "Bad Request",
  "status": 400,
  "detail": "Cannot save",
  "instance": "urn:uuid:584c3159-90c1-4e84-b707-8e11bf808a4f",
  "code": "validation",
  "fieldErrors": { "quantity": ["Must be positive"] },
  "formErrors": ["Dates overlap"]
}
```

`detail` is the message to show; `code` is the stable machine identifier (clients must not match
`detail` text); `instance` is an opaque occurrence id, also written to the server log for a 5xx.

Core and service code throw typed exceptions from `su.onno.error`, never HTTP types:

| Exception | Status | `code` | Extensions |
| --- | --- | --- | --- |
| `InvalidRequestException` | 400 | `invalid_request` | |
| `ValidationException` | 400 | `validation` | `fieldErrors`, `formErrors`, `field` |
| `UnauthenticatedException` | 401 | `unauthenticated` | |
| `AccessDeniedException` | 403 | `access_denied` | |
| `NotFoundException` | 404 | `not_found` | |
| `ConflictException` | 409 | `conflict` | |
| `DocumentStateException` (also `PostedDocumentDeletionException`) | 409 | `document_state` | |
| `OptimisticLockException` (also Spring's `OptimisticLockingFailureException` on framework controllers) | 409 | `optimistic_lock` | |
| `InsufficientBalanceException` | 409 | `insufficient_balance` | `register`, `resource`; `dimensions`, `shortfall` only for a caller who may read the whole register |
| `PeriodClosedException` | 409 | `period_closed` | `scope`, `closedThrough`, `operation`, `documentDate` |
| `OperationRejectedException` | 422 | `operation_rejected` | |
| `CommandRejectedException` | 422 | `operation_rejected` | `feedback`, `fieldErrors`, `formErrors` |
| `UnsupportedCapabilityException` | 501 | `unsupported_capability` | |
| `FrameworkException`, an unexpected failure | 500 | `internal_error` | |
| `PasswordPolicy.InvalidPasswordException` (auth: a refused new password) | 400 | `password_policy` | `fieldErrors`, `formErrors` |

The shortfall of an `InsufficientBalanceException` gives the register's balance away, and posting
needs no read right on the registers it moves. So the balance key and shortfall go only to a caller
a `BalanceDisclosure` bean admits; `onno-web-starter`'s admits one who may read the register (its
`RoleGrants` read right, and no `RecordAccessPolicy` narrowing it). Without such a bean nobody is
admitted.

The other codes come from the boundary itself: `http_error` (a `ResponseStatusException`, an MVC
binding or parsing error, an unknown route, method or body type under `/api/`), `cursor_scope` (400, a
cursor issued for another feed or access scope), and the auth filters' `unauthenticated` (401),
`access_denied` (403, also a CSRF refusal), `session_revoked` (401, a database account changed or
disabled) and `password_change_required` (403).

`ServiceException(Status, …)` of the service layer is an `OnnoException` too; its status picks the
category (`PAYLOAD_TOO_LARGE` is 413 `payload_too_large`). A failed post, repost or unpost still
rolls back as a whole.

The boundary is two advices. `OnnoExceptionHandler` answers an `OnnoException` wherever it is
thrown, application controllers included. `OnnoFrameworkExceptionHandler` covers only the
framework's own controllers (`su.onno.*`): `ResponseStatusException` and MVC binding and parsing
errors (`http_error`; a `@Valid` body is `validation` with `fieldErrors`), `IllegalArgumentException`
(400 `invalid_request`) and anything unexpected (500). An
application controller's other failures — a Spring Security `AccessDeniedException`, an
`IllegalArgumentException` — stay with Spring and the application, and Boot's
`spring.mvc.problemdetails.enabled` keeps working for them; the framework's own controllers answer
the problem above even when it is enabled (their advice runs ahead of Boot's). A request under
`/api/` that no controller takes — an unknown route (404), an unsupported method (405, with `Allow`)
or body type (415) — gets the same problem (`http_error`) from `OnnoApiRoutingErrors`, first in Spring
MVC's resolver chain; outside `/api/` those stay Spring's and the application's. API security filters
(authentication, access and CSRF denial, an expired database session) write the same problem body.

A 5xx detail never carries SQL, class names, causes or stack traces: an `internal_error` says only
"An unexpected server error occurred" and the cause is logged with the `instance` id. A deliberate
5xx with a message of its own (a `ResponseStatusException(BAD_GATEWAY, "Gmail is unavailable")`, an
`UnsupportedCapabilityException`) keeps it.

In the browser, `parseApiError(response)` from `@onno/ui` decodes any failed response into an
`ApiError` (`status`, `code`, `message`, `fieldErrors`, `formErrors`, `feedback`, and `detail` — the
server's message only when it says something specific, absent for a bare status, a title-only
problem or a hidden 5xx). Show `detail` when present and your own localized text otherwise; the
`@onno/ui` API layer, record forms (form-level errors above the footer) and the starters' screens do.
A 5xx without a reason of its own carries the chrome's localized `error.unexpected` text as
`message`, never the server's English placeholder.

**Migrating a client.** Read `detail` instead of `message` and `code` instead of `error`. A 422
command rejection carries its feedback in `feedback` instead of being the feedback itself. A
period-closed conflict is `code: period_closed` (was `error: period-closed`). The application
login-method endpoints (`/api/auth/login/{method}[/challenge]`) answer problems too: an unknown
method is 404, a refused sign-in 401 with the method's message as `detail`. In Java, catch the typed
exceptions instead of `ResponseStatusException`, `IllegalArgumentException` or
`IllegalStateException` messages; the web starter's `ServiceExceptionHandler`,
`CommandRejectedExceptionHandler`, `PeriodClosedExceptionHandler` and
`OnnoValidationExceptionHandler` are replaced by the two advices.
`OnnoExceptionHandler` runs ahead of application advices with the default order, so an application
advice that handled `ServiceException` (now an `OnnoException`) needs a higher precedence to keep
doing so. Posting a document type that is not `Postable` is a 409 `document_state` (was an
`IllegalArgumentException`). CRM contact refusals (an invalid email or phone, an identity of another
contact) stay 422, as `operation_rejected`; binding an inbox another account owns is a 409.
Provider SPIs keep their contract: a CRM transport or channel command that refuses with an
`IllegalArgumentException` is still a 422 the user can act on.
