import type { ComponentType } from "react";

/** Stable outlets supplied by the shell and the CRM. Applications may render additional namespaced outlets. */
export type ExtensionSlotName = "shell.account.settings" | "shell.navigation.actions" | "shell.navigation.footer" | "entity.list.context-menu" | "entity.list.actions" | "entity.list.selection" | "entity.form.actions" | "entity.form.aside" | "crm.chat.header" | "crm.chat.composer" | "crm.chat.aside" | "crm.chat.context-menu" | "crm.chat.message.actions" | "crm.chat.message.context-menu" | "crm.chat.timeline.start" | "crm.contact.actions" | "crm.contact.profile" | "crm.contact.page.aside" | "crm.inbox.toolbar" | (string & {});
/** A stored file an outlet puts in the reply's attachment tray (`ExtensionContext.insertDraft`). */
export type DraftFile = { readonly url: string; readonly filename: string; readonly contentType?: string; readonly size?: number };

export interface ExtensionContext {
  readonly surface: "entity-list" | "entity-form" | "crm-chat" | (string & {});
  readonly kind?: string;
  readonly name?: string;
  readonly recordId?: string;
  readonly record?: Readonly<Record<string, unknown>>;
  readonly selectedIds?: readonly string[];
  readonly workspaceKey?: string;
  readonly route?: string;
  /** The record commands the surface offers (CRM: the conversation's), with their current state. */
  readonly actions?: readonly {id:string;title:string;enabled:boolean}[];
  readonly permissions: Readonly<Record<string, boolean>>;
  readonly refresh?: () => void | Promise<unknown>;
  readonly openRecord?: (kind: string, name: string, id: string) => void;
  /**
   * Adds text, and optionally files already stored through `/api/media` (a generated PDF), to the reply.
   * `html` is the same text formatted (a letter template): an email reply keeps it, other channels send the text.
   * Host preserves the draft and enforces its length and attachment limits. This never sends a message.
   */
  readonly insertDraft?: (text: string, files?: readonly DraftFile[], html?: string | null) => void;
  /** Only named commands supplied by this outlet are accepted. Backend authorization still applies. */
  readonly execute?: (command: string, input: Readonly<Record<string, unknown>>) => Promise<unknown>;
  readonly closeMenu?: () => void;
  /**
   * How the surface is currently being read, for outlets that offer a view control rather than an
   * action. Values are the contribution's own to name and are plain strings so they survive a
   * reload or a shared link; a contribution that only acts never touches this.
   */
  readonly view?: {
    get(key: string): string | undefined;
    set(key: string, value: string | undefined): void;
  };
}
export interface ExtensionProps { context: ExtensionContext }
export interface UiExtension {
  /** A unique namespaced contribution ID (the tie-breaker for equal `order`). */
  id: string;
  slot: ExtensionSlotName;
  order?: number;
  visible?: (context: ExtensionContext) => boolean;
  component: ComponentType<ExtensionProps>;
}
export type ExtensionSlotLayout = "toolbar" | "stack";
export interface ExtensionSlotProps {
  name: ExtensionSlotName;
  context: ExtensionContext;
  /**
   * How contributions sit together: `toolbar` in a row beside the host's controls, `stack` one under
   * another as unframed sections. The framework's own outlets have one; a custom outlet without it
   * is an unstyled block.
   */
  layout?: ExtensionSlotLayout;
  /** Merged over the layout's classes. */
  className?: string;
}
