# onno-web-starter

Shared HTTP error handling for onno Spring MVC applications. Included automatically by
`onno-ui-starter` and `onno-auth-starter`; a headless MVC application can add
`implementation("su.onno:onno-web-starter:<version>")` directly. No properties are required.

## HTTP errors and domain exceptions

`onno-web-starter` supplies one `OnnoExceptionHandler` for Spring MVC. UI and auth include it
transitively, including auth-only applications. Core remains independent of HTTP. Expected
service/SPI failures extend `su.onno.error.OnnoException`; controllers may still use
`ResponseStatusException`. Both are translated to `application/problem+json` (RFC 9457), without
requiring `server.error.include-message` or stacktrace settings:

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

| Domain failure | HTTP status |
| --- | --- |
| `InvalidRequestException`, `ValidationException` | 400 |
| `UnauthenticatedException` | 401 |
| `AccessDeniedException` | 403 |
| `NotFoundException` | 404 |
| `ConflictException`, `DocumentStateException`, `OptimisticLockException`, `InsufficientBalanceException` | 409 |
| `OperationRejectedException`, `ActionRejectedException` | 422 |
| `UnsupportedCapabilityException` | 501 |
| `FrameworkException`, unexpected failure | 500 |

`instance` is an opaque occurrence URI and does not echo inaccessible record IDs.
`code` is a machine-readable identifier; clients must not match `detail` text. Standard MVC errors
(malformed JSON, parameter binding, unsupported methods/media types) use the same schema and retain
headers such as `Allow`. Unexpected failures have a generic public detail and are logged server-side;
SQL, exception class names, causes and stack traces are not sent to clients. API security filters
use the same problem factory for authentication, access/CSRF denial and expired database sessions.

`InsufficientBalanceException` exposes `register()`, `dimensions()`, `resource()` and positive
`shortfall()`. Their values also appear as problem extensions. A failed post/repost/unpost still
rolls back atomically. Missing process instances/work items are 404, ownership conflicts are 409,
and candidate/access denials are 403. Generic command version conflicts throw the public
`su.onno.repository.OptimisticLockException`; Spring Data repositories may still throw
`OptimisticLockingFailureException`, which the shared handler also maps to 409.

Action rejection keeps its existing UI presentation in a `feedback` extension; `fieldErrors` and
`formErrors` also appear at the top level. Successful action results and per-row batch/import
reports are unchanged. The frontend's `parseApiError` reads problem details and legacy
`message`/`error`/action-feedback bodies. Record forms render every form-level error, including
responses without field errors, and avoid duplicate save-error toasts.

Migration: HTTP clients should read `detail` instead of `message`, `code` instead of `error`, and
`feedback` instead of treating a 422 body as the feedback itself. Java callers should catch typed
domain exceptions instead of HTTP exceptions or matching `IllegalStateException` messages.
The old UI validation/action advice classes are replaced by the shared web advice.
