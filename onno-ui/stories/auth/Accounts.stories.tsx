import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { ChangePassword, UserAccounts } from "@onno/ui";
import { mockApi } from "../../.storybook/msw";

/**
 * Account administration for `onno.auth.mode=database`: `UserAccounts` lists, creates, re-roles,
 * disables and resets runtime-managed accounts (administrators); `ChangePassword` is the signed-in
 * user's own password change. In other auth modes each shows a short note instead of a form.
 */
const meta = {
  title: "Auth/Accounts",
  component: UserAccounts,
  parameters: { layout: "padded" },
  decorators: [(Story) => <div className="max-w-3xl"><Story /></div>],
} satisfies Meta<typeof UserAccounts>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The user list as the bookstore serves it. */
export const Users: Story = {};

/** A heading and help text of the app's own. */
export const WithTitleAndHint: Story = {
  args: { title: "Staff accounts", hint: "Who can sign in to the back office, and with which roles." },
};

/** An auth mode without runtime-managed accounts (in-memory, OIDC): a note, no form. */
export const NotManaged: Story = {
  beforeEach: mockApi(http.get("/api/auth/users", () => HttpResponse.json({ message: "Accounts are not managed here" }, { status: 404 }))),
};

/** The signed-in user's own password change. */
export const OwnPassword: Story = {
  render: (args) => <ChangePassword {...args} />,
  beforeEach: mockApi(http.get("/api/auth/password-policy", () => HttpResponse.json({ minLength: 10 }))),
};

/** Password change where the mode does not support it. */
export const OwnPasswordUnsupported: Story = {
  render: (args) => <ChangePassword {...args} />,
  beforeEach: mockApi(http.get("/api/auth/password-policy", () => new HttpResponse(null, { status: 404 }))),
};
