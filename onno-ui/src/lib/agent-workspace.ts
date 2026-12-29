import { useMemo } from "react";
import { useLocation } from "react-router";
import { customizationsFor } from "./entity-customizations";
import { entityIcon, useAppConfig, useNavigation } from "./app-config";
import type { AppModel, ModelEntity } from "./app-model";
import type { IconSource } from "./icons";
import { useMessages } from "../providers/messages-provider";
import type { Translate } from "./messages";
import { useModel } from "./model-store";
import { navigationLinks } from "./navigation-tree";
import type { AgentComponentSnapshot } from "./agent-tools";

/** What the user has in front of them, sent along with a message so "this order" means something. */
export interface AgentScreen {
  path: string;
  pages: { path: string; title: string }[];
  components?: AgentComponentSnapshot[];
}

/** Where a link in a reply leads. */
export interface AgentDestination {
  /** The link itself, safe to hand to `openRoute`. */
  link: string;
  /** What it is called in the app: the entity (of a record too) or the page. */
  title?: string;
  icon?: IconSource;
}

export interface AgentWorkspaceView {
  screen: AgentScreen;
  /** The entity on screen and whether one of its records is open. */
  current?: { entity: ModelEntity; record: boolean };
  /** The entity to suggest questions about: the one on screen, else the first document. */
  subject?: ModelEntity;
  /**
   * What an `onno://` link of the assistant opens, or null when it is not a place the user can go.
   * The scheme also carries actions (post, delete, sign out, run a command, open any address), and a
   * reply is not trusted to perform one: only records, lists, New forms and the app's own pages pass.
   */
  destination: (link: string) => AgentDestination | null;
  /** The title of what a tool is looking at (`documents/orders`, a register's name). */
  titleOf: (subject: string) => string | undefined;
}

const SCHEME = "onno://";
const RECORD_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const entityAt = (entities: readonly ModelEntity[], path: string) => {
  const [kind, name] = path.split("/").filter(Boolean);
  return entities.find(entity => entity.route === `/${kind}/${name}`);
};

/** {@link AgentWorkspaceView.destination} as a plain function, over the entity routes and page paths the user has. */
export function agentDestination<E extends Pick<ModelEntity, "kind" | "route">>(
  link: string, entities: readonly E[], pages: readonly { path: string }[],
): { entity?: E; path: string } | null {
  if (!link.startsWith(SCHEME)) return null;
  const [path] = `/${link.slice(SCHEME.length)}`.split("?");
  if (pages.some(page => page.path === path)) return { path };
  const [kind, name, record, ...rest] = path.slice(1).split("/");
  const entity = entities.find(each => each.route === `/${kind}/${name}`);
  if (!entity || rest.length) return null;
  if (record === undefined) return { entity, path };
  return entity.kind !== "registers" && (record === "new" || RECORD_ID.test(record)) ? { entity, path } : null;
}

const NO_ENTITIES: ModelEntity[] = [];

/** The application as the assistant's chat needs it: the current screen, and what links and tools point at. */
export function useAgentWorkspace(): AgentWorkspaceView {
  const model: AppModel | null = useModel();
  const navigation = useNavigation(model);
  const { app } = useAppConfig();
  const location = useLocation();
  const t = useMessages();
  const entities = model?.entities ?? NO_ENTITIES;

  const links = useMemo(() => (navigation ?? []).flatMap(section => navigationLinks(section.items)), [navigation]);
  const pages = useMemo(() => {
    // Navigation may link one page twice.
    const byPath = new Map(links.filter(link => !entityAt(entities, link.path)).map(link => {
      const path = link.path.split("?")[0];
      return [path, { path, title: link.label, icon: link.icon }];
    }));
    return [...byPath.values()];
  }, [links, entities]);

  return useMemo(() => {
    const [, , , record] = location.pathname.split("/");
    const entity = entityAt(entities, location.pathname);
    return {
      screen: { path: location.pathname, pages: pages.map(({ path, title }) => ({ path, title })) },
      current: entity && { entity, record: !!record && RECORD_ID.test(record) },
      subject: entity && entity.kind !== "registers" ? entity : entities.find(each => each.kind === "documents"),
      destination: link => {
        const found = agentDestination(link, entities, pages);
        if (!found) return null;
        // A page opens by its path; `onno://` links the shell follows from a click are entity screens only.
        if (found.entity) {
          const { title } = found.entity;
          return { link, title: found.path.endsWith("/new") ? t("tab.new", { entity: customizationsFor(app.entities, found.entity).reduce((name, c) => c.singular || name, title) }) : title, icon: entityIcon(app, found.entity) };
        }
        const page = pages.find(({ path }) => path === found.path);
        return { link: found.path, title: page?.title, icon: page?.icon };
      },
      titleOf: subject => (entityAt(entities, subject) ?? entities.find(each => each.logicalName === subject))?.title,
    };
  }, [app, entities, location.pathname, pages, t]);
}

const ACTIVITIES: Record<string, string> = {
  describe_entity: "agent.activity.search",
  find_records: "agent.activity.search",
  summarize_records: "agent.activity.search",
  get_record: "agent.activity.read",
  read_balance: "agent.activity.read",
  open_in_app: "agent.activity.open",
  propose_changes: "agent.activity.propose",
  propose_actions: "agent.activity.propose",
};

/** What the assistant is doing, in words; a tool this client does not know reads as thinking. */
export function describeActivity(
  activity: { tool: string; subject?: string } | undefined, titleOf: AgentWorkspaceView["titleOf"], t: Translate,
): string {
  const key = activity && ACTIVITIES[activity.tool];
  const subject = activity?.subject && titleOf(activity.subject);
  return key && subject ? t(key, { subject }) : t("agent.thinking");
}
