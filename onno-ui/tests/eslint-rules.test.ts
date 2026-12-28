// The onno ESLint rules (@onno/ui/eslint), run through ESLint's RuleTester under Vitest.
import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import onno, { configs, rules } from "../eslint-plugin/index.js";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    ecmaVersion: "latest",
    sourceType: "module",
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

tester.run("no-private-imports", rules["no-private-imports"], {
  valid: [
    `import { EntityList, useRecords } from "@onno/ui";`,
    `import { Truck } from "@onno/ui/icons";`,
    `import { onno } from "@onno/ui/vite";`,
    `import onno from "@onno/ui/eslint";`,
    `import { CrmInbox } from "@onno/crm";`,
    `import { orders } from "./entities/Orders";`,
    `export { useRecords } from "@onno/ui";`,
    { code: `import { Truck } from "lucide-react";`, options: [{ lucide: false }] },
    { code: `import { x } from "@onno/crm/extra";`, options: [{ allow: ["@onno/crm/extra"] }] },
  ],
  invalid: [
    {
      code: `import { RecordForm } from "@onno/ui/src/components/entities/record-form";`,
      errors: [{ messageId: "privatePath", data: { source: "@onno/ui/src/components/entities/record-form", pkg: "@onno/ui", icons: " (or `@onno/ui/icons` for icons)" } }],
    },
    { code: `import { api } from "@onno/ui/src/lib/api";`, errors: [{ messageId: "privatePath" }] },
    { code: `import { CrmComposer } from "@onno/crm/CrmComposer";`, errors: [{ messageId: "privatePath" }] },
    { code: `export * from "@onno/ui/src/index";`, errors: [{ messageId: "privatePath" }] },
    { code: `const m = import("@onno/ui/src/views/app-shell");`, errors: [{ messageId: "privatePath" }] },
    { code: `import { Icon } from "../../../onno-ui/src/lib/icons";`, errors: [{ messageId: "sourceTree" }] },
    { code: `import x from "../node_modules/@onno/ui/src/index";`, errors: [{ messageId: "sourceTree" }] },
    { code: `import { Truck } from "lucide-react";`, errors: [{ messageId: "lucide" }] },
  ],
});

tester.run("icon-component", rules["icon-component"], {
  valid: [
    `import { Truck } from "@onno/ui/icons"; const orders = { icon: Truck };`,
    `const nav = { label: "Ops", icon: Activity, path: "/ops" };`,
    `const c = { icon: (row) => row.urgent ? Flame : null };`,
    `<Button icon={Truck} />;`,
    `const button = cva("btn", { variants: { size: { sm: "h-8", icon: "h-10 w-10" } } });`,
    `const o = { [icon]: "truck" };`,
  ],
  invalid: [
    {
      code: `const orders = { icon: "truck" };`,
      errors: [{ messageId: "named", data: { name: "truck", component: "Truck" } }],
    },
    {
      code: `defineApp({ pages: [{ path: "/ops", component: Ops, icon: "file-text" }] });`,
      errors: [{ messageId: "named", data: { name: "file-text", component: "FileText" } }],
    },
    { code: "const c = { \"icon\": `truck` };", errors: [{ messageId: "named" }] },
    { code: `<NavigationLink icon="truck" />;`, errors: [{ messageId: "named" }] },
    { code: `<NavigationLink icon={"arrow_right"} />;`, errors: [{ messageId: "named", data: { name: "arrow_right", component: "ArrowRight" } }] },
  ],
});

tester.run("no-raw-api-fetch", rules["no-raw-api-fetch"], {
  valid: [
    `const { rows } = useRecords("Orders", { where: { total: { gte: 100 } } });`,
    `fetch("https://example.com/api/rates");`,
    `fetch("/static/logo.svg");`,
    `fetch(url);`,
    `fetch("/apis");`,
  ],
  invalid: [
    { code: `fetch("/api/list/documents/Orders?limit=50");`, errors: [{ messageId: "rawFetch" }] },
    { code: "await fetch(`/api/catalogs/${name}/${id}`, { method: \"PUT\" });", errors: [{ messageId: "rawFetch" }] },
    { code: `window.fetch("/api/auth/me");`, errors: [{ messageId: "rawFetch" }] },
    { code: `globalThis.fetch("/api?x=1");`, errors: [{ messageId: "rawFetch" }] },
  ],
});

tester.run("notify-caught-error", rules["notify-caught-error"], {
  valid: [
    `try { await save(); } catch (failure) { notifyError(failure); }`,
    `try { await save(); } catch (failure) { toast.error("Couldn't save"); }`,
    `try { await save(); } catch { toast.error("Couldn't save"); }`,
    `if (!date) toast.error("Pick a close date");`,
    `load().catch((e) => notifyError(e, { fallback: "Could not load" }));`,
    `load().then((rows) => toast.error(rows.length));`,
    `try { a(); } catch (e) { toast.error(other.e); }`,
  ],
  invalid: [
    { code: `try { await save(); } catch (failure) { toast.error(String(failure)); }`, errors: [{ messageId: "toast", data: { name: "failure" } }] },
    { code: `try { await save(); } catch (e) { if (live) toast.error(e instanceof Error ? e.message : "Failed"); }`, errors: [{ messageId: "toast" }] },
    { code: `load().catch((err) => toast.error(err.message));`, errors: [{ messageId: "toast", data: { name: "err" } }] },
    { code: `load().catch(function (err) { toast.error(\`Couldn't load: \${err}\`); });`, errors: [{ messageId: "toast" }] },
    { code: `try { a(); } catch (outer) { try { b(); } catch (inner) { toast.error(outer.message); } }`, errors: [{ messageId: "toast", data: { name: "outer" } }] },
  ],
});

describe("@onno/ui/eslint", () => {
  it("exports an app config that enables the app-facing rules", () => {
    expect(onno.rules).toBe(rules);
    expect(configs.app.plugins?.onno).toBe(onno);
    expect(Object.keys(configs.app.rules ?? {}).sort()).toEqual([
      "onno/app-surface",
      "onno/button-tooltip",
      "onno/design-tokens",
      "onno/icon-component",
      "onno/no-native-controls",
      "onno/no-private-imports",
      "onno/no-raw-api-fetch",
    ]);
  });
});

tester.run("design-tokens", rules["design-tokens"], {
  valid: [
    `const a = "text-success-text bg-success/15 font-medium";`,
    `const b = <div className="bg-warning/10 text-warning-text hover:bg-primary" />;`,
    `const c = cn("text-muted-foreground", ok && "text-destructive");`,
    "const d = `border-border ${x} text-info-text`;",
    `const e = "amber-500 is a colour name in prose";`,
  ],
  invalid: [
    { code: `const a = "bg-amber-500/10 px-2";`, errors: [{ messageId: "color", data: { cls: "bg-amber-500" } }] },
    { code: `<p className="text-sm dark:text-emerald-400" />;`, errors: [{ messageId: "color", data: { cls: "text-emerald-400" } }] },
    { code: "const t = `hover:bg-blue-500 ${x}`;", errors: [{ messageId: "color" }] },
    { code: `<h1 className="text-sm font-semibold" />;`, errors: [{ messageId: "weight", data: { cls: "font-semibold" } }] },
    { code: `const b = "md:font-bold";`, errors: [{ messageId: "weight", data: { cls: "font-bold" } }] },
  ],
});

tester.run("button-tooltip", rules["button-tooltip"], {
  valid: [
    `import { Button } from "@onno/ui"; const a = <Button tooltip="Post the order">Post</Button>;`,
    `import { Button } from "@onno/ui"; const a = <Button tooltip={false}>Cancel</Button>;`,
    `import { Button } from "@onno/ui"; const a = <Button {...props}>Save</Button>;`,
    `import { Button as B } from "../ui/button"; const a = <B tooltip={t("x")}>Save</B>;`,
    // An app's own Button is not the @onno/ui one.
    `import { Button } from "./my-button"; const a = <Button>Save</Button>;`,
  ],
  invalid: [
    { code: `import { Button } from "@onno/ui"; const a = <Button onClick={go}>Post</Button>;`, errors: [{ messageId: "missing" }] },
    { code: `import { Button as B } from "../ui/button"; const a = <B size="icon"><X /></B>;`, errors: [{ messageId: "missing" }] },
  ],
});

tester.run("no-native-controls", rules["no-native-controls"], {
  valid: [
    `const a = <SelectField value={v} onChange={set} options={options} />;`,
    `const a = <Input type="search" />;`,
    `const a = <input type="file" onChange={pick} />;`,
    `const a = <button type="button" onClick={go}>12A</button>;`,
    `function run(confirm) { return confirm(); }`,
    `import { confirm } from "./dialogs"; confirm("x");`,
    `api.confirm(id);`,
  ],
  invalid: [
    { code: `const a = <select value={v}><option value="1">One</option></select>;`, errors: [{ messageId: "tag" }, { messageId: "tag" }] },
    { code: `const a = <table />;`, errors: [{ messageId: "tag" }] },
    { code: `const a = <input value={v} />;`, errors: [{ messageId: "tag" }] },
    { code: `const a = <input type="date" />;`, errors: [{ messageId: "input", data: { type: "date", use: "`DatePicker`" } }] },
    { code: `const a = <Input type={"checkbox"} />;`, errors: [{ messageId: "input" }] },
    { code: `if (window.confirm("Sure?")) go();`, errors: [{ messageId: "blocking" }] },
    { code: `alert("Done");`, errors: [{ messageId: "blocking" }] },
  ],
});

tester.run("app-surface", rules["app-surface"], {
  valid: [
    `const a = <div className="rounded-panel border bg-card p-4 text-sm" />;`,
    `const a = <div className={cn("rounded-field", on && "bg-muted")} />;`,
    `const a = <p title="A rounded shadow, uppercase">rounded</p>;`,
    `const a = <div className={kind === "uppercase" ? "text-xs" : "text-sm"} />;`,
  ],
  invalid: [
    { code: `const a = <div className="rounded-xl p-4 shadow-sm" />;`, errors: [{ messageId: "shadow" }, { messageId: "radius", data: { cls: "rounded-xl" } }] },
    { code: `const a = <div className={cn("p-4", on && "md:rounded-lg")} />;`, errors: [{ messageId: "radius" }] },
    { code: "const a = <div className={`text-[11px] ${x}`} />;", errors: [{ messageId: "size" }] },
    { code: `const a = <div className="bg-gradient-to-b" />;`, errors: [{ messageId: "gradient" }] },
    { code: `const a = <div className="text-[#ff0000]" />;`, errors: [{ messageId: "hex" }] },
    { code: `const a = <th className={on ? "uppercase" : ""} />;`, errors: [{ messageId: "caps" }] },
  ],
});
