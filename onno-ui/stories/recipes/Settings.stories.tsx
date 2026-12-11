import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { StoreNameForm } from "../../../example/src/main/ui/pages/SettingsPage";
import { mockApi } from "../../.storybook/msw";

const meta = {
  title: "Recipes/Settings",
  component: StoreNameForm,
  decorators: [(Story) => <div className="max-w-lg"><Story /></div>],
} satisfies Meta<typeof StoreNameForm>;

export default meta;

/** An app-authored form backed by a typed constant. */
export const StoreName: StoryObj<typeof meta> = {
  beforeEach: () => {
    let value = "Onno Books";
    return mockApi(
      http.get("/api/settings", () => HttpResponse.json([{ name: "Store Name", type: "String", value }])),
      http.put("/api/settings", async ({ request }) => {
        const settings = await request.json() as { "Store Name": string };
        value = settings["Store Name"];
        return new HttpResponse(null, { status: 204 });
      }),
    )();
  },
};
