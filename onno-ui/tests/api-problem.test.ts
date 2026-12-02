import { expect, it } from "vitest";
import { parseApiError } from "@/lib/api";

it("keeps form-only validation messages and unwraps command feedback", async () => {
  const feedback = { severity: "warning", message: "Dates overlap" };
  const error = await parseApiError(new Response(JSON.stringify({
    detail: "Cannot save",
    formErrors: ["Dates overlap"],
    feedback,
  }), { status: 422 }));
  expect(error).toMatchObject({
    message: "Cannot save",
    status: 422,
    formErrors: ["Dates overlap"],
    feedback,
  });
  expect(error.fieldErrors).toBeUndefined();
});
