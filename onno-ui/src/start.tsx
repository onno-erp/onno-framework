import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import App from "./App";
import { configureTimeAxis } from "./lib/time-axis";
import type { AppDefinition } from "./lib/app-config";
import { configureBackend } from "./lib/shell-backend";
import "./index.css";

let mounted = false;

/**
 * The container keeps its root. A hot reload evaluates this module again, which resets `mounted`:
 * a second root in the same container would fight the first one over the DOM and blank the page.
 */
const ROOT = Symbol.for("onno.ui.root");
type RootContainer = HTMLElement & { [ROOT]?: Root };

/**
 * The app's UI: renders the shell with the app's declaration into `#root`. Call once, from the
 * app's entry. Every part is optional — `defineApp({})` is the framework's defaults.
 */
export function defineApp(app: AppDefinition, container: HTMLElement | null = document.getElementById("root")): void {
  if (mounted || !container) return;
  mounted = true;
  configureBackend(app.backend);
  configureTimeAxis(app.timeAxis);
  const root = ((container as RootContainer)[ROOT] ??= createRoot(container));
  root.render(
    <StrictMode>
      <App app={app} />
    </StrictMode>
  );
}
