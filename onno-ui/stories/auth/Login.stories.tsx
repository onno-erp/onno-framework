import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import {
  DefaultLogin, LoginButton, LoginLayout, PasswordLogin, SignInMethods, SsoButtons, useLoginMethods,
  type LoginMethods,
} from "@onno/ui";
import { KeyRound, Mail } from "@onno/ui/icons";
import { mockApi } from "../../.storybook/msw";

/**
 * The login page and the parts an app's own login page (`defineApp({ login: MyLogin })`) is
 * composed from. `DefaultLogin` is the framework's page; `LoginLayout` is its branded frame;
 * `SignInMethods` offers what the server reports (`GET /api/ui/login`); `PasswordLogin`,
 * `SsoButtons` and `LoginButton` are the pieces. These render before sign-in: no model, no data hooks.
 */
const meta = {
  title: "Auth/Login",
  component: DefaultLogin,
  parameters: { layout: "fullscreen", onno: { model: false, route: "/login" } },
} satisfies Meta<typeof DefaultLogin>;

export default meta;
type Story = StoryObj<typeof meta>;

const keycloak = { id: "keycloak", label: "Sign in with Keycloak", url: "/oauth2/authorization/keycloak" };
const google = { id: "google", label: "Continue with Google", url: "/oauth2/authorization/google", iconUrl: null };

const methods = (over: Partial<LoginMethods> = {}): LoginMethods => ({
  passwordEnabled: true,
  providers: [],
  mode: "database",
  demoAccounts: [],
  ...over,
});

/** The default page over what the server offers (recorded from the bookstore: password + demo accounts). */
function ServerLogin() {
  const { data } = useLoginMethods();
  // A recording without `/api/ui/login` replays an empty body; show the loading state, not a crash.
  const methods = data && Array.isArray(data.providers) ? data : null;
  return <DefaultLogin methods={methods} error={null} from="/" />;
}

export const Default: Story = {
  args: { methods: null, error: null, from: "/" },
  render: () => <ServerLogin />,
};

/** Password only. */
export const PasswordOnly: Story = { args: { methods: methods(), error: null, from: "/" } };

/** Password plus SSO providers: the user picks a method first. */
export const PasswordAndSso: Story = { args: { methods: methods({ providers: [keycloak, google] }), error: null, from: "/" } };

/** SSO only: the provider is the primary action. */
export const SsoOnly: Story = { args: { methods: methods({ passwordEnabled: false, providers: [keycloak], mode: "oidc" }), error: null, from: "/" } };

/** Demo accounts as one-tap buttons (`onno.ui.login.demo-accounts`). */
export const DemoAccounts: Story = {
  args: {
    methods: methods({
      demoAccounts: [
        { label: "Admin", username: "admin@onnobooks.local", password: "admin" },
        { label: "Manager", username: "manager@onnobooks.local", password: "manager" },
      ],
    }),
    error: null,
    from: "/",
  },
};

/** An error carried back from a failed SSO round-trip. */
export const WithError: Story = {
  args: { methods: methods({ providers: [keycloak] }), error: "The identity provider refused the sign-in.", from: "/" },
};

/** Still loading the methods (or they could not be loaded). */
export const MethodsUnavailable: Story = { args: { methods: null, error: null, from: "/" } };

/** Wrong credentials: the server answers 401, the form shows its message. */
export const WrongPassword: Story = {
  args: { methods: methods(), error: null, from: "/" },
  beforeEach: mockApi(http.post("/api/auth/login", () => HttpResponse.json({ message: "Wrong email or password" }, { status: 401 }))),
};

/** An app's own login page: the layout with a custom headline and its own button set. */
export const CustomComposition: Story = {
  args: { methods: null, error: null, from: "/" },
  render: () => (
    <LoginLayout title="Onno Books" subtitle="Staff sign-in for the bookstore back office." footer="© Onno Books">
      <div className="space-y-3">
        <h1 className="text-2xl font-medium">Welcome back</h1>
        <SsoButtons providers={[keycloak]} primaryFirst />
        <LoginButton label="Email me a sign-in code" icon={<Mail className="size-4" />} onClick={() => undefined} />
        <LoginButton label="Use a security key" icon={<KeyRound className="size-4" />} disabled onClick={() => undefined} />
      </div>
    </LoginLayout>
  ),
};

/** The method picker on its own, inside the layout. */
export const MethodPicker: Story = {
  args: { methods: null, error: null, from: "/" },
  render: () => (
    <LoginLayout>
      <SignInMethods methods={methods({ providers: [keycloak, google] })} />
    </LoginLayout>
  ),
};

/** The password form on its own. */
export const PasswordForm: Story = {
  args: { methods: null, error: null, from: "/" },
  render: () => (
    <div className="mx-auto max-w-sm p-8">
      <PasswordLogin demoAccounts={[{ label: "Admin", username: "admin@onnobooks.local", password: "admin" }]} />
    </div>
  ),
};
