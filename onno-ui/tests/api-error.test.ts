import { describe, expect, it } from "vitest";
import { ApiError, parseApiError } from "../src/lib/api-error";

const response = (body: unknown, status = 400) => new Response(JSON.stringify(body), { status });

describe("shared HTTP error parser", () => {
  it("reads a problem with its code, field and form errors", async () => {
    const error = await parseApiError(response({ title: "Bad Request", detail: "Cannot save", code: "validation",
      fieldErrors: { amount: ["Must be positive"] }, formErrors: ["Dates overlap", "Credit limit exceeded"] }));
    expect(error.message).toBe("Cannot save");
    expect(error.detail).toBe("Cannot save");
    expect(error.fieldErrors).toEqual({ amount: ["Must be positive"] });
    expect(error.formErrors).toEqual(["Dates overlap", "Credit limit exceeded"]);
    expect(error.code).toBe("validation");
  });

  it("keeps command feedback from the extension and from an older body", async () => {
    const feedback = { severity: "warning", message: "Approval blocked" };
    expect((await parseApiError(response({ detail: feedback.message, feedback }, 422))).feedback).toEqual(feedback);
    expect((await parseApiError(response(feedback, 422))).feedback).toEqual(feedback);
  });

  it("has no specific detail for a title-only problem or a hidden server error", async () => {
    const titleOnly = await parseApiError(response({ title: "Forbidden", detail: "Forbidden", code: "access_denied" }, 403));
    expect(titleOnly.message).toBe("Forbidden");
    expect(titleOnly.detail).toBeUndefined();
    const hidden = await parseApiError(response({ title: "Internal Server Error",
      detail: "An unexpected server error occurred", code: "internal_error" }, 500));
    expect(hidden.detail).toBeUndefined();
    // The server's English placeholder is replaced by the chrome's (localizable) text.
    expect(hidden.message).toBe("Something went wrong on the server. Try again.");
    const deliberate = await parseApiError(response({ title: "Bad Gateway", detail: "Gmail is unavailable" }, 502));
    expect(deliberate.detail).toBe("Gmail is unavailable");
    expect(deliberate.message).toBe("Gmail is unavailable");
  });

  it("tolerates older, empty, non-JSON and malformed bodies", async () => {
    const older = await parseApiError(response({ error: "Bad Request", message: "Legacy" }));
    expect(older.message).toBe("Legacy");
    expect(older.detail).toBe("Legacy");
    const html = await parseApiError(new Response("<html>bad gateway</html>", { status: 502 }));
    expect(html.message).toBe("Something went wrong on the server. Try again.");
    expect(html.detail).toBeUndefined();
    for (const body of [null, [], { detail: {}, message: 1, fieldErrors: { x: 1 }, formErrors: {} }]) {
      const error = await parseApiError(response(body));
      expect(error.message).toBe("400");
      expect(error.detail).toBeUndefined();
      expect(error.fieldErrors).toBeUndefined();
      expect(error.formErrors).toEqual([]);
    }
  });

  it("treats a directly constructed ApiError message as detail unless it is a bare status", async () => {
    expect(new ApiError("Too many attempts", 423).detail).toBe("Too many attempts");
    expect(new ApiError("403 Forbidden", 403).detail).toBeUndefined();
    expect(new ApiError("403", 403).detail).toBeUndefined();
    expect(new ApiError("An unexpected server error occurred", 500).detail).toBeUndefined();
    // A non-onno server's title-only problem without `code` still has no specific detail.
    const thirdParty = await parseApiError(response({ type: "about:blank", title: "Forbidden", detail: "Forbidden" }, 403));
    expect(thirdParty.code).toBeUndefined();
    expect(thirdParty.detail).toBeUndefined();
  });
});
