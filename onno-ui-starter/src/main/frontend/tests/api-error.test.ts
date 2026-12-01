import { describe, expect, it } from "vitest";
import { parseApiError } from "../src/lib/api-error";

const response = (body: unknown, status = 400) => new Response(JSON.stringify(body), { status });
describe("shared HTTP error parser", () => {
  it("prefers ProblemDetail and keeps field and form errors", async () => {
    const error = await parseApiError(response({ detail: "Cannot save", message: "old", code: "validation",
      fieldErrors: { amount: ["Must be positive"] }, formErrors: ["Dates overlap", "Credit limit exceeded"] }));
    expect(error.message).toBe("Cannot save");
    expect(error.fieldErrors).toEqual({ amount: ["Must be positive"] });
    expect(error.formErrors).toEqual(["Dates overlap", "Credit limit exceeded"]);
    expect(error.code).toBe("validation");
  });
  it("keeps action feedback in both new and legacy responses", async () => {
    const feedback = { severity: "warning", presentation: "dialog", message: "Approval blocked" };
    expect((await parseApiError(response({ detail: feedback.message, feedback }, 422))).feedback).toEqual(feedback);
    expect((await parseApiError(response(feedback, 422))).feedback).toEqual(feedback);
  });
  it("tolerates legacy, empty, non-JSON and malformed data", async () => {
    expect((await parseApiError(response({ message: "Legacy" }))).message).toBe("Legacy");
    expect((await parseApiError(new Response("<html>bad gateway</html>", { status: 502 }))).message).toBe("502");
    for (const body of [null, [], { detail: {}, message: 1, fieldErrors: { x: 1 }, formErrors: {} }]) {
      const error = await parseApiError(response(body));
      expect(error.message).toBe("400");
      expect(error.fieldErrors).toBeUndefined();
      expect(error.formErrors).toEqual([]);
    }
  });
});
