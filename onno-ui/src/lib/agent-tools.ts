import { createContext, useContext, useLayoutEffect, useRef } from "react";
import { SurfacePathContext } from "./tab-titles";

type Values = { string: string; number: number; boolean: boolean; "string[]": string[] };
type Parameters = Record<string, keyof Values>;
type Input<P extends Parameters> = { [K in keyof P]: Values[P[K]] };

/** A local view action. Keep business writes and outbound messages in authorized server commands. */
export interface AgentScreenAction<P extends Parameters = Parameters> {
  /** The button the user sees when confirming this action. */
  title: string;
  /** Tell the model when to use the action and what its arguments mean. */
  description: string;
  /** All fields are required. The component checks business constraints such as valid row IDs. */
  parameters: P;
  run(input: Input<P>): void | Promise<void>;
}

/** A named component on the focused page. Only the data returned by context is shared. */
export interface AgentComponentTools<A extends Record<string, Parameters> = Record<string, Parameters>> {
  name: string;
  context?: () => Record<string, unknown>;
  actions?: { [K in keyof A]: AgentScreenAction<A[K]> };
}

export interface AgentComponentSnapshot {
  name: string;
  context: Record<string, unknown>;
  actions: { name: string; description: string; parameters: Parameters }[];
}

/** Delivered once with the immediate answer, never loaded out of conversation history. */
export interface AgentScreenProposal {
  component: string;
  action: string;
  input: Record<string, unknown>;
  automatic: boolean;
}

export interface LocalScreenAction {
  title: string;
  input: Record<string, unknown>;
  apply(): Promise<"done" | "stale" | "failed">;
}

function matches(value: unknown, type: keyof Values) {
  if (type === "string[]") return Array.isArray(value) && value.every(item => typeof item === "string");
  return typeof value === type && (type !== "number" || Number.isFinite(value));
}

function describe(tools: AgentComponentTools, enabled: boolean): AgentComponentSnapshot {
  return {
    name: tools.name,
    context: tools.context?.() ?? {},
    actions: enabled ? Object.entries(tools.actions ?? {}).map(([name, { description, parameters }]) =>
      ({ name, description, parameters })) : [],
  };
}

type Registration = () => AgentComponentTools;

/** One instance per authenticated workspace. Only the focused pane and the chat share it. */
export class AgentComponents {
  private readonly mounted = new Set<Registration>();

  register(read: Registration) {
    this.mounted.add(read);
    return () => { this.mounted.delete(read); };
  }

  capture(enabled: boolean) {
    const targets = new Map<string, { read: Registration; stamp: string }>();
    const components: AgentComponentSnapshot[] = [];
    for (const read of this.mounted) {
      const component = describe(read(), enabled);
      if (targets.has(component.name)) throw new Error("Duplicate agent component");
      const stamp = JSON.stringify(component);
      targets.set(component.name, { read, stamp });
      components.push(JSON.parse(stamp) as AgentComponentSnapshot);
    }
    return {
      components,
      bind: (proposal: AgentScreenProposal): LocalScreenAction | undefined => {
        const { component, action, input } = proposal;
        const target = targets.get(component);
        const offered = components.find(each => each.name === component)?.actions.find(each => each.name === action);
        if (!target || !this.mounted.has(target.read) || !offered || !input || typeof input !== "object" || Array.isArray(input)
            || Object.keys(input).length !== Object.keys(offered.parameters).length
            || !Object.entries(offered.parameters).every(([key, type]) =>
              Object.prototype.hasOwnProperty.call(input, key) && matches(input[key], type))) return;
        const title = target.read().actions?.[action]?.title;
        if (!title) return;
        let used = false;
        return {
          title, input,
          apply: async () => {
            if (used || !this.mounted.has(target.read)) return "stale";
            used = true;
            try {
              const current = target.read();
              const handler = current.actions?.[action];
              if (!handler || title !== handler.title || JSON.stringify(describe(current, enabled)) !== target.stamp
                  || [...this.mounted].some(read => read !== target.read && read().name === component)) return "stale";
              await handler.run(input as Input<Parameters>);
              return "done";
            } catch {
              return "failed";
            }
          },
        };
      },
    };
  }
}

export const AgentComponentScope = createContext<AgentComponents | null>(null);

/**
 * Expose deliberate context and local controls for this page. Pass null to withdraw them.
 * Changing the component name, route, mounted instance or exposed state expires a pending action.
 */
export function useAgentTools<const A extends Record<string, Parameters>>(tools: AgentComponentTools<A> | null) {
  const scope = useContext(AgentComponentScope);
  const path = useContext(SurfacePathContext);
  const latest = useRef(tools);
  const name = tools?.name;
  useLayoutEffect(() => {
    latest.current = tools;
    // A pending review may outlive this page. Release its component state on unmount.
    return () => { latest.current = null; };
  });
  useLayoutEffect(() => {
    if (!scope || !name) return;
    return scope.register(() => latest.current!);
  }, [scope, path, name]);
}
