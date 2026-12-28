// The onno ESLint plugin: conventions of @onno/ui that the type checker cannot see, as lint errors
// whose message states the fix. Plain ESM with no imports, so `@onno/ui/eslint` adds nothing to an
// app's runtime bundle and needs only ESLint itself (an optional peer dependency).
//
//   // eslint.config.js of an app built with the su.onno.ui Gradle plugin
//   import tseslint from "typescript-eslint";
//   import onno from "@onno/ui/eslint";
//   export default tseslint.config(...tseslint.configs.recommended, onno.configs.app);

/** Subpaths of the @onno packages an app may import; everything else under them is private. */
const PUBLIC_SUBPATHS = ["@onno/ui/icons", "@onno/ui/vite", "@onno/ui/eslint"];

const docs = (description) => ({ description, url: "https://github.com/onno-erp/onno-framework/blob/main/onno-ui/README.md#linting" });

/** The string a Literal or a TemplateLiteral starts with, or null for any other expression. */
function leadingText(node) {
  if (!node) return null;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral") return node.quasis[0].value.cooked ?? node.quasis[0].value.raw;
  return null;
}

function propertyName(node) {
  if (!node || node.computed) return null;
  if (node.key.type === "Identifier") return node.key.name;
  if (node.key.type === "Literal") return String(node.key.value);
  return null;
}

/** `truck` → `Truck`, `file-text` → `FileText`, `arrow_right` → `ArrowRight`. */
function pascal(name) {
  return name.split(/[^A-Za-z0-9]+/).filter(Boolean).map((part) => part[0].toUpperCase() + part.slice(1)).join("");
}

const noPrivateImports = {
  meta: {
    type: "problem",
    docs: docs("Import @onno packages through their public entry points, never their private source files."),
    schema: [{
      type: "object",
      properties: {
        allow: { type: "array", items: { type: "string" } },
        lucide: { type: "boolean" },
      },
      additionalProperties: false,
    }],
    messages: {
      privatePath: "`{{source}}` is a private file of `{{pkg}}`, not an extension contract. Import from `{{pkg}}`{{icons}}. If what you need is not exported, it is a framework change (export it deliberately), not a deep import.",
      sourceTree: "`{{source}}` reaches into the @onno/ui source tree. Import from `@onno/ui` or `@onno/ui/icons` instead.",
      lucide: "Import icons from `@onno/ui/icons` (it re-exports every Lucide icon), not `lucide-react`: the app then uses the framework's Lucide version and needs no dependency of its own.",
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    const allowed = new Set([...PUBLIC_SUBPATHS, ...(options.allow ?? [])]);
    const lucide = options.lucide ?? true;
    function check(sourceNode) {
      const source = leadingText(sourceNode);
      if (source === null || (sourceNode.type === "TemplateLiteral" && sourceNode.expressions.length)) return;
      const scoped = /^(@onno\/[^/]+)\/.+/.exec(source);
      if (scoped && !allowed.has(source)) {
        context.report({ node: sourceNode, messageId: "privatePath", data: {
          source, pkg: scoped[1], icons: scoped[1] === "@onno/ui" ? " (or `@onno/ui/icons` for icons)" : "",
        } });
      } else if (/(^|\/)onno-ui\/src(\/|$)|node_modules\/@onno\//.test(source)) {
        context.report({ node: sourceNode, messageId: "sourceTree", data: { source } });
      } else if (lucide && (source === "lucide-react" || source.startsWith("lucide-react/"))) {
        context.report({ node: sourceNode, messageId: "lucide" });
      }
    }
    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => node.source && check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
    };
  },
};

const iconComponent = {
  meta: {
    type: "problem",
    docs: docs("`icon` takes an imported Lucide component, never an icon-name string."),
    schema: [],
    messages: {
      named: "`icon` takes an imported Lucide component, not the name \"{{name}}\". Write `import { {{component}} } from \"@onno/ui/icons\"` and pass `icon: {{component}}` (or `icon={ {{component}} }`).",
    },
  },
  create(context) {
    function insideCva(node) {
      for (let at = node.parent; at; at = at.parent) {
        if (at.type === "CallExpression" && at.callee.type === "Identifier" && at.callee.name === "cva") return true;
      }
      return false;
    }
    function report(node, value) {
      const name = leadingText(value);
      if (name === null || !name.trim() || insideCva(node)) return;
      context.report({ node: value, messageId: "named", data: { name, component: pascal(name) || "Truck" } });
    }
    return {
      Property(node) {
        if (propertyName(node) === "icon") report(node, node.value);
      },
      JSXAttribute(node) {
        if (node.name.type !== "JSXIdentifier" || node.name.name !== "icon" || !node.value) return;
        const value = node.value.type === "JSXExpressionContainer" ? node.value.expression : node.value;
        report(node, value);
      },
    };
  },
};

const noRawApiFetch = {
  meta: {
    type: "problem",
    docs: docs("Read and write onno data through the typed hooks or `api`, not a raw fetch of /api."),
    schema: [],
    messages: {
      rawFetch: "Don't call the onno REST API with a raw `fetch(\"{{path}}…\")`: it bypasses the CSRF header, error toasts, typed results and live refresh. Use the typed hooks from `@onno/ui` (`useRecords`, `useRecord`, `useAggregate`, `useBalance`, `useCommand`, the write hooks) or its `api` client; behaviour the hooks lack belongs in a Java `Commands` bean.",
    },
  },
  create(context) {
    const isFetch = (callee) =>
      (callee.type === "Identifier" && callee.name === "fetch")
      || (callee.type === "MemberExpression" && !callee.computed && callee.property.type === "Identifier"
        && callee.property.name === "fetch" && callee.object.type === "Identifier"
        && (callee.object.name === "window" || callee.object.name === "globalThis" || callee.object.name === "self"));
    return {
      CallExpression(node) {
        if (!isFetch(node.callee)) return;
        const path = leadingText(node.arguments[0]);
        if (path !== null && /^\/api(\/|\?|$)/.test(path)) context.report({ node, messageId: "rawFetch", data: { path: "/api" } });
      },
    };
  },
};

const notifyCaughtError = {
  meta: {
    type: "problem",
    docs: docs("Report a caught failure with notifyError, so one failed request shows one toast (#505)."),
    schema: [],
    messages: {
      toast: "Report the caught `{{name}}` with `notifyError({{name}})` from lib/notify-error, not `toast.error`: the api layer may already have toasted this ApiError, and the user would see the failure twice (#505). Word it yourself with `notifyError({{name}}, { fallback })` or `{ format }`.",
    },
  },
  create(context) {
    /** Names bound to a caught failure, innermost last. */
    const caught = [];
    const catchParam = (fn) => (fn.params[0]?.type === "Identifier" ? fn.params[0].name : null);
    const isPromiseCatch = (fn) =>
      fn.parent?.type === "CallExpression" && fn.parent.arguments[0] === fn
      && fn.parent.callee.type === "MemberExpression" && !fn.parent.callee.computed
      && fn.parent.callee.property.type === "Identifier" && fn.parent.callee.property.name === "catch";
    const isToastError = (callee) =>
      callee.type === "MemberExpression" && !callee.computed && callee.object.type === "Identifier"
      && callee.object.name === "toast" && callee.property.type === "Identifier" && callee.property.name === "error";
    function references(node, name) {
      if (!node || typeof node !== "object") return false;
      if (node.type === "Identifier") return node.name === name;
      for (const key of Object.keys(node)) {
        if (key === "parent" || key === "loc" || key === "range") continue;
        if (key === "property" && node.type === "MemberExpression" && !node.computed) continue;
        if (key === "key" && node.type === "Property" && !node.computed) continue;
        const child = node[key];
        if (Array.isArray(child) ? child.some((each) => references(each, name)) : child && typeof child.type === "string" && references(child, name)) return true;
      }
      return false;
    }
    const enterFn = (fn) => { if (isPromiseCatch(fn)) caught.push(catchParam(fn)); };
    const exitFn = (fn) => { if (isPromiseCatch(fn)) caught.pop(); };
    return {
      CatchClause: (node) => caught.push(node.param?.type === "Identifier" ? node.param.name : null),
      "CatchClause:exit": () => caught.pop(),
      ArrowFunctionExpression: enterFn,
      "ArrowFunctionExpression:exit": exitFn,
      FunctionExpression: enterFn,
      "FunctionExpression:exit": exitFn,
      CallExpression(node) {
        if (!isToastError(node.callee)) return;
        const name = caught.findLast((each) => each && node.arguments.some((arg) => references(arg, each)));
        if (name) context.report({ node, messageId: "toast", data: { name } });
      },
    };
  },
};

const PALETTE = "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
const RAW_COLOR = new RegExp(`(?<![\\w-])(?:[\\w-]+:)*((?:text|bg|border|ring|outline|fill|stroke|from|via|to|divide|decoration|accent|caret|shadow)-(?:${PALETTE})-\\d{2,3})(?![\\w-])`);
const HEAVY_WEIGHT = /(?<![\w-])(?:[\w-]+:)*(font-(?:semibold|bold|extrabold|black))(?![\w-])/;

const designTokens = {
  meta: {
    type: "problem",
    docs: docs("Class names use the theme's tokens: semantic colours and the 400/500 weights (DESIGN.md)."),
    schema: [],
    messages: {
      color: "`{{cls}}` is a fixed Tailwind palette colour: it ignores the theme (`onno.ui.theme.*`) and dark mode. Use a semantic token: `text-success-text`/`bg-success/15`, `text-warning-text`/`bg-warning/10`, `text-destructive-text`, `text-info-text`, `bg-primary`, `text-muted-foreground` (DESIGN.md › Tokens).",
      weight: "`{{cls}}`: the type scale has regular 400 and medium 500 only. Use `font-medium` (DESIGN.md › Tokens).",
    },
  },
  create(context) {
    const check = (node, text) => {
      const color = RAW_COLOR.exec(text);
      if (color) context.report({ node, messageId: "color", data: { cls: color[1] } });
      const weight = HEAVY_WEIGHT.exec(text);
      if (weight) context.report({ node, messageId: "weight", data: { cls: weight[1] } });
    };
    return {
      Literal(node) { if (typeof node.value === "string") check(node, node.value); },
      TemplateElement(node) { check(node, node.value.cooked ?? node.value.raw); },
    };
  },
};

const buttonTooltip = {
  meta: {
    type: "suggestion",
    docs: docs("A Button explains what it does in a `tooltip`, or opts out with `tooltip={false}`."),
    schema: [],
    messages: {
      missing: "This Button has no `tooltip`. Say what it does, e.g. `tooltip=\"Post the order and write its movements\"` (shown on hover and keyboard focus; an icon-only button also uses it as its accessible name). If the label already says everything (Cancel, Close), write `tooltip={false}`.",
    },
  },
  create(context) {
    // Only the @onno/ui Button: an app's own `Button` component is not ours to judge.
    const buttons = new Set();
    return {
      ImportDeclaration(node) {
        const from = node.source.value;
        if (typeof from !== "string" || !(from === "@onno/ui" || /(^|\/)ui\/button$/.test(from) || from === "./button")) return;
        for (const spec of node.specifiers) {
          if (spec.type === "ImportSpecifier" && spec.imported.name === "Button") buttons.add(spec.local.name);
        }
      },
      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier" || !buttons.has(node.name.name)) return;
        // A spread may carry the tooltip; trust it rather than guess.
        const covered = node.attributes.some((a) =>
          a.type === "JSXSpreadAttribute" || (a.name?.type === "JSXIdentifier" && a.name.name === "tooltip"));
        if (!covered) context.report({ node: node.name, messageId: "missing" });
      },
    };
  },
};

/** Native controls an app must not draw, and the @onno/ui component that replaces each. */
const NATIVE_TAGS = {
  select: "`SelectField` (options in, value out), or `RefSelect` for a choice of records",
  option: "`SelectField` with an `options` array",
  textarea: "`Textarea`",
  table: "`EntityList` for an entity's records, or `DataTable` for rows the page computes",
  progress: "`Meter`",
  meter: "`Meter`",
  dialog: "`ActionDialog` for a confirmation or a short form, or `DialogShell`",
};
const NATIVE_INPUT_TYPES = {
  date: "`DatePicker`",
  "datetime-local": "`DateTimePicker`",
  time: "`TimePicker`",
  checkbox: "`Checkbox` or `Switch`",
  radio: "`Segmented` or `SelectField`",
  color: "`ColorPicker`",
};
const BLOCKING_DIALOGS = { confirm: "`ActionDialog`", prompt: "`ActionDialog` with a `Field`", alert: "`toast` or `Notice`" };

const noNativeControls = {
  meta: {
    type: "problem",
    docs: docs("Controls come from @onno/ui: a native one ignores the theme, the phone sheets and the rest of the app."),
    schema: [],
    messages: {
      tag: "`<{{tag}}>` is the browser's own control: it does not follow the app's look, dark mode or phone layout. Import {{use}} from \"@onno/ui\".",
      input: "`type=\"{{type}}\"` draws the browser's own picker. Import {{use}} from \"@onno/ui\".",
      blocking: "`{{name}}()` freezes the page and cannot be styled. Use {{use}} from \"@onno/ui\".",
    },
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier") return;
        const tag = node.name.name;
        if (Object.hasOwn(NATIVE_TAGS, tag)) {
          context.report({ node: node.name, messageId: "tag", data: { tag, use: NATIVE_TAGS[tag] } });
          return;
        }
        if (tag !== "input" && tag !== "Input") return;
        const attribute = node.attributes.find((a) => a.type === "JSXAttribute" && a.name.name === "type");
        const value = attribute?.value?.type === "JSXExpressionContainer" ? attribute.value.expression : attribute?.value;
        const type = leadingText(value);
        if (type !== null && Object.hasOwn(NATIVE_INPUT_TYPES, type)) {
          context.report({ node: attribute, messageId: "input", data: { type, use: NATIVE_INPUT_TYPES[type] } });
        } else if (tag === "input" && type !== "file" && type !== "hidden") {
          context.report({ node: node.name, messageId: "tag", data: { tag, use: "`Input`" } });
        }
      },
      CallExpression(node) {
        const { callee } = node;
        const name = callee.type === "Identifier" ? callee.name
          : callee.type === "MemberExpression" && !callee.computed && callee.object.type === "Identifier"
            && ["window", "globalThis"].includes(callee.object.name) ? callee.property.name : null;
        if (!name || !Object.hasOwn(BLOCKING_DIALOGS, name)) return;
        // A local function or parameter called `confirm` is the app's own.
        if (callee.type === "Identifier") {
          for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
            if (scope.set.get(name)?.defs.length) return;
          }
        }
        context.report({ node: callee, messageId: "blocking", data: { name, use: BLOCKING_DIALOGS[name] } });
      },
    };
  },
};

const CLS = (body) => new RegExp(`(?<![\\w-])(?:[\\w-]+:)*(${body})(?![\\w-])`);
const SURFACE = [
  ["shadow", CLS("shadow(?:-(?:sm|md|lg|xl|2xl|inner))?")],
  ["radius", CLS("rounded(?:-(?:t|b|l|r|tl|tr|bl|br))?(?:-(?:sm|md|lg|xl|2xl|3xl|full|\\[[^\\]]+\\]))?")],
  ["size", CLS("text-\\[[\\d.]+(?:px|rem|em)\\]")],
  ["gradient", CLS("bg-(?:gradient|linear|radial|conic)(?:-[\\w-]+)?")],
  ["hex", CLS("(?:text|bg|border|ring|fill|stroke|from|via|to)-\\[#[0-9a-fA-F]{3,8}\\]")],
  ["caps", CLS("uppercase")],
];
/** Attributes whose text is class names; other strings ("a rounded sum") are prose. */
const CLASS_HOLDERS = /^(?:class|className|.*ClassName)$/;
const CLASS_CALLS = new Set(["cn", "cx", "clsx", "cva", "twMerge"]);

const appSurface = {
  meta: {
    type: "problem",
    docs: docs("An app's own markup keeps the shell's surfaces: no shadows, three radii, the type scale."),
    schema: [],
    messages: {
      shadow: "`{{cls}}`: surfaces are flat islands with a border; only overlays cast shadows. Use `Section` from \"@onno/ui\", or drop the class.",
      radius: "`{{cls}}` bypasses the theme's shape. Use `rounded-panel` (cards), `rounded-field` (rows, wells, controls) or `rounded-pill` (chips, dots, bars).",
      size: "`{{cls}}` is off the type scale. Use `text-xs` (12), `text-sm` (13), `text-base` (14), `text-2xl` (24) or `text-display` (32).",
      gradient: "`{{cls}}`: surfaces are flat. Use `bg-card`, `bg-muted` or a semantic tint such as `bg-success/10`.",
      hex: "`{{cls}}` is a fixed colour: it ignores the theme and dark mode. Use a semantic token (`text-success-text`, `bg-warning/15`) or a component's `tone`.",
      caps: "`{{cls}}`: labels are sentence case. Drop it; `text-xs text-muted-foreground` already reads as a label.",
    },
  },
  create(context) {
    const check = (node, text) => {
      for (const [messageId, pattern] of SURFACE) {
        const found = pattern.exec(text);
        if (found) context.report({ node, messageId, data: { cls: found[1] } });
      }
    };
    /** Every string inside a class-name expression: branches, templates, `cn()` arguments, maps. */
    function strings(node) {
      if (!node || typeof node !== "object") return;
      if (node.type === "Literal") { if (typeof node.value === "string") check(node, node.value); return; }
      if (node.type === "TemplateElement") { check(node, node.value.cooked ?? node.value.raw); return; }
      if (node.type === "BinaryExpression") {
        if (node.operator === "+") { strings(node.left); strings(node.right); }
        return; // `tone === "rounded"` compares, it does not style
      }
      if (node.type === "ConditionalExpression") { strings(node.consequent); strings(node.alternate); return; }
      if (node.type === "CallExpression") return; // cn()/cva() are visited themselves
      for (const key of context.sourceCode.visitorKeys[node.type] ?? []) {
        const child = node[key];
        if (Array.isArray(child)) child.forEach(strings);
        else strings(child);
      }
    }
    return {
      JSXAttribute(node) {
        if (node.name.type === "JSXIdentifier" && CLASS_HOLDERS.test(node.name.name)) strings(node.value);
      },
      CallExpression(node) {
        if (node.callee.type === "Identifier" && CLASS_CALLS.has(node.callee.name)) node.arguments.forEach(strings);
      },
    };
  },
};

const plugin = {
  meta: { name: "@onno/ui/eslint" },
  rules: {
    "no-private-imports": noPrivateImports,
    "icon-component": iconComponent,
    "no-raw-api-fetch": noRawApiFetch,
    "notify-caught-error": notifyCaughtError,
    "design-tokens": designTokens,
    "button-tooltip": buttonTooltip,
    "no-native-controls": noNativeControls,
    "app-surface": appSurface,
  },
  configs: {},
};

/**
 * For an app's own UI (src/main/ui) on @onno/ui. It configures no parser: pair it with the app's
 * TypeScript setup (`typescript-eslint`), which an onnoUiInit app already type-checks with.
 */
plugin.configs.app = {
  name: "onno/app",
  files: ["**/*.{js,jsx,ts,tsx}"],
  plugins: { onno: plugin },
  rules: {
    "onno/no-private-imports": "error",
    "onno/icon-component": "error",
    "onno/no-raw-api-fetch": "error",
    "onno/no-native-controls": "error",
    "onno/design-tokens": "error",
    "onno/app-surface": "error",
    "onno/button-tooltip": "warn",
  },
};

export const rules = plugin.rules;
export const configs = plugin.configs;
export default plugin;
