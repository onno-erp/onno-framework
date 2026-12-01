export type ActionSeverity = "info" | "success" | "warning" | "error";
export type ActionPresentation = "toast" | "dialog" | "inline";

export interface ActionFeedback {
  severity: ActionSeverity;
  presentation: ActionPresentation;
  title?: string | null;
  message?: string | null;
  details?: string[];
  fieldErrors?: Record<string, string[]>;
  formErrors?: string[];
  dismissLabel?: string | null;
  keepFormOpen?: boolean;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public fieldErrors?: Record<string, string[]>,
    public feedback?: ActionFeedback,
    public formErrors: string[] = [],
    public code?: string,
  ) { super(message); }

  /** Set by the presenter so callers do not show duplicate notifications. */
  notified = false;
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}
function messages(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/** The one HTTP error decoder: RFC 9457, legacy application errors, and non-JSON fallbacks. */
export async function parseApiError(response: Response, fallback?: string): Promise<ApiError> {
  let body: Record<string, unknown> = {};
  try { body = object(await response.json()) ?? {}; } catch { /* proxy/empty/non-JSON response */ }
  const message = [body.detail, body.message, body.title, body.error]
    .find((value): value is string => typeof value === "string" && !!value.trim())
    ?? fallback ?? `${response.status} ${response.statusText}`.trim();
  const fields: Record<string, string[]> = {};
  for (const [field, value] of Object.entries(object(body.fieldErrors) ?? {})) {
    const errors = messages(value);
    if (errors.length) fields[field] = errors;
  }
  const candidate = object(body.feedback) ?? body;
  let feedback: ActionFeedback | undefined;
  if (["info", "success", "warning", "error"].includes(String(candidate.severity)) &&
      ["toast", "dialog", "inline"].includes(String(candidate.presentation))) {
    feedback = candidate as unknown as ActionFeedback;
  }
  return new ApiError(message, response.status, Object.keys(fields).length ? fields : undefined,
    feedback, messages(body.formErrors), typeof body.code === "string" ? body.code : undefined);
}
