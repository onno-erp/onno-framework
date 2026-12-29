import type { CommandFeedback } from "./types";
import type { UndoSteps } from "./undo-history";
import { translateOutsideReact } from "./messages-outside-react";

/** The server's public detail of a failure whose real cause stays in its log (OnnoProblems.UNEXPECTED). */
const UNEXPECTED = "An unexpected server error occurred";

/** A failed API call, decoded from the server's problem+json body by {@link parseApiError}. */
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    /** Per-field validation messages, keyed by attribute field name. */
    public fieldErrors?: Record<string, string[]>,
    /** Typed expected command rejection (a CommandRejectedException, HTTP 422). */
    public feedback?: CommandFeedback,
    /** Messages about the whole form rather than one field. */
    public formErrors: string[] = [],
    /** The stable `code` extension (`not_found`, `validation`, `period_closed`, …). */
    public code?: string,
    /**
     * The server's own message, only when it says something specific: absent for a bare status, a
     * title-only problem and a hidden 5xx. Show it when present, otherwise your own localized text.
     */
    public detail?: string,
  ) {
    super(message);
    // Direct `new ApiError(message, status)` callers (e.g. custom AppBackend) pass their own
    // message without the 7th `detail` arg; parseApiError always passes all 7 arguments so an
    // explicit `undefined` stays `undefined` for title-only problems, bare statuses and hidden 5xx.
    if (arguments.length < 7 && detail === undefined && message.trim()
        && message !== UNEXPECTED && !/^\d{3}(?:\s|$)/.test(message)) {
      this.detail = message;
    }
  }

  /**
   * True once this failure has been shown to the user — by the api layer's toast or by a caller's
   * {@code notifyError}. Whoever shows it sets the flag, so nobody shows it a second time (#505).
   */
  notified = false;

  /** An undo that stopped halfway (`undo_partial`): what takes back the part that was done. */
  undo?: UndoSteps;
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function messages(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

const SEVERITIES = ["info", "success", "warning", "error"];

/**
 * The one decoder of a failed response: an RFC 9457 problem (`detail`, `code`, `fieldErrors`,
 * `formErrors`, `feedback`), an older `{message, error}` body, or no JSON at all.
 */
export async function parseApiError(response: Response): Promise<ApiError> {
  let body: Record<string, unknown> = {};
  try { body = object(await response.json()) ?? {}; } catch { /* proxy, empty or non-JSON response */ }
  const title = text(body.title);
  const own = text(body.detail) ?? text(body.message);
  const detail = own && own !== title && own !== text(body.error) && own !== UNEXPECTED ? own : undefined;
  // A server failure without a reason of its own reads in the user's language, not as the
  // server's English placeholder or a bare status.
  const message = response.status >= 500 && !detail
    ? translateOutsideReact()("error.unexpected")
    : own ?? title ?? text(body.error) ?? `${response.status} ${response.statusText}`.trim();
  const fields: Record<string, string[]> = {};
  for (const [field, value] of Object.entries(object(body.fieldErrors) ?? {})) {
    const errors = messages(value);
    if (errors.length) fields[field] = errors;
  }
  // A command rejection carries its feedback in the `feedback` extension.
  const candidate = object(body.feedback) ?? body;
  const feedback = SEVERITIES.includes(String(candidate.severity))
    ? candidate as unknown as CommandFeedback : undefined;
  const error = new ApiError(message, response.status, Object.keys(fields).length ? fields : undefined,
    feedback, messages(body.formErrors), text(body.code), detail);
  error.undo = object(body["@undo"]) as UndoSteps | undefined;
  return error;
}
