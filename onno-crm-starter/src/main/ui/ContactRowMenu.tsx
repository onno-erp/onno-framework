import { text as t, useTranslate } from "@onno/ui";
import type { ChatGroup, GroupChange } from "./chatGroups";
import { ExtensionSlot, Button, Icon, Input, openRoute, toast, useCommandPresentations, type EntityRecord } from "@onno/ui";
import { crmCommand } from "./crmModel";
import { request } from "./CrmWorkspace";
import type { ReactNode } from "react";
import {
  ContextMenu, ContextMenuButton, ContextMenuCheckboxItem, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuSub, ContextMenuTrigger,
} from "@onno/ui";
import { useEffect, useState } from "react";
import { FolderInput, FolderMinus, FolderPlus, MessageSquare, MoreHorizontal, type LucideIcon } from "@onno/ui/icons";

/** A conversation command as the workspace offers it (GET …/conversations/{id}/actions). */
type RowCommand = { id: string; title: string; enabled: boolean; visible?: boolean; group?: string; inputs?: boolean };

/**
 * A conversation row's menu (onno's `ContextMenu`): open, move to a chat group (or start one), its commands, and
 * contributions. It opens on right-click, from the keyboard, and from the row's own "⋯" button, which the inbox shows
 * on hover and keeps visible on touch screens, where there is no right-click to discover.
 */
export function ContactRowMenu({ id, canEdit, onOpen, groups, groupKey, conversationId, onGroupChange, workspaceKey, record, showOpen = true, children }: {
  workspaceKey?: string; record?: Readonly<Record<string,unknown>>;
  /** Offer "Open conversation" (an app's own menu may leave it out). */
  showOpen?: boolean;
  groups?: ChatGroup[]; groupKey?: string; conversationId?: string; onGroupChange?: (change: GroupChange) => Promise<void>;
  id: string; canEdit: boolean; onOpen: () => void; children: ReactNode;
}) {
  useTranslate();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const close = () => setOpen(false);
  const changeGroup = async (change: GroupChange) => {
    if (!onGroupChange || busy) return;
    setBusy(true);setError("");
    try {await onGroupChange({...change,conversationId});close();setCreating(false);setLabel("");}
    catch(e) {setError((e as Error).message);} finally {setBusy(false);}
  };
  const openChanged = (next: boolean) => {
    if (!id) return;
    if (next) { setCreating(false); setError(""); }
    setOpen(next);
  };
  // The conversation's own commands (the app's Commands<Conversation> bean), read when the menu opens:
  // one-click ones are listed here, grouped ones under their group's submenu.
  const [commands, setCommands] = useState<RowCommand[]>([]);
  useEffect(() => {
    if (!open || !workspaceKey || !conversationId) return;
    let live = true;
    void request<RowCommand[]>(`/inbox-workspaces/${encodeURIComponent(workspaceKey)}/conversations/${conversationId}/actions`)
      .then(items => { if (live) setCommands(items.filter(item => item.visible !== false)); })
      .catch(() => { if (live) setCommands([]); });
    return () => { live = false; };
  }, [open, workspaceKey, conversationId]);
  const execute = async (key: string, inputs: Readonly<Record<string, unknown>> = {}) => {
    if (!workspaceKey || !conversationId) throw new Error(t("crm.error.action"));
    return crmCommand<{ message?: string; severity?: string }>(
      `/api/crm/inbox-workspaces/${encodeURIComponent(workspaceKey)}/conversations/${conversationId}/actions/${encodeURIComponent(key)}`, { inputs });
  };
  const run = async (command: RowCommand) => {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const result = await execute(command.id);
      if (result?.message) toast.success(result.message);
      close();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  // Presented like the entity's own menus: a command's icon comes from the app's customization of the
  // conversation entity (`entities.CrmConversations.commands`), and "hidden" ones are left out.
  const presentation = useCommandPresentations("catalogs", "CrmConversations");
  const icon = (command: RowCommand) => {
    const declared: unknown = presentation[command.id]?.icon;
    let resolved: LucideIcon | null | undefined;
    // A Lucide icon is a forwardRef object; a function picks one per record (typed for the app's records).
    if (typeof declared === "function") {
      try { resolved = (declared as (row: EntityRecord) => LucideIcon | null | undefined)((record ?? {}) as EntityRecord); } catch { resolved = null; }
    } else resolved = declared as LucideIcon | undefined;
    return resolved ? <Icon icon={resolved} size={16} /> : null;
  };
  const oneClick = commands.filter(command => !command.inputs && presentation[command.id]?.placement !== "hidden");
  const ungrouped = oneClick.filter(command => !command.group);
  const commandGroups = [...new Set(oneClick.map(command => command.group).filter(Boolean))] as string[];
  // Its result decides whether the menu closes: a refused move or command keeps it open with the reason.
  const commandItem = (command: RowCommand) => <ContextMenuItem key={command.id} closeOnSelect={false} disabled={busy || !command.enabled} onSelect={() => void run(command)}>
    {icon(command)}<span className="min-w-0 truncate">{command.title}</span></ContextMenuItem>;
  if (!id) return <div data-row-menu-host>{children}</div>;
  return <ContextMenu open={open} onOpenChange={openChanged}>
    <ContextMenuTrigger data-row-menu-host>
      {children}
      <ContextMenuButton>
        <Button type="button" variant="ghost" size="toolbar" data-row-menu-trigger
          className="size-7 shrink-0 rounded-pill p-0 text-muted-foreground hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground"
          aria-label={t("crm.chat.rowMenu")} tooltip={t("crm.chat.rowMenu")}>
          <MoreHorizontal className="size-4" aria-hidden="true" />
        </Button>
      </ContextMenuButton>
    </ContextMenuTrigger>
    <ContextMenuContent aria-label={t("crm.chat.rowMenu")} width={208}>
      {showOpen && <ContextMenuItem onSelect={onOpen}><MessageSquare aria-hidden="true" />{t("crm.contact.openConversation")}</ContextMenuItem>}
      {onGroupChange && <ContextMenuSub icon={<FolderInput aria-hidden="true" />} label={t("crm.group.move")} width={240}>
        {!!groups?.length && <div className="max-h-64 overflow-y-auto">
          {groups.map(group => <ContextMenuCheckboxItem key={group.key} checked={group.key === groupKey} disabled={busy}
            onSelect={() => { if (group.key === groupKey) close(); else void changeGroup({operation:"move",key:group.key}); }}>
            <span className="min-w-0 truncate">{group.label}</span></ContextMenuCheckboxItem>)}
        </div>}
        {!!groups?.length && <ContextMenuSeparator />}
        {groupKey && <ContextMenuItem closeOnSelect={false} disabled={busy} onSelect={() => void changeGroup({operation:"move",key:null})}><FolderMinus aria-hidden="true" />{t("crm.group.remove")}</ContextMenuItem>}
        {creating ? <form className="space-y-2 p-2" onSubmit={event => {event.preventDefault();void changeGroup({operation:"create",label});}}>
          <Input autoFocus aria-label={t("crm.group.name")} placeholder={t("crm.group.name")} maxLength={80} value={label} onChange={(event: { target: { value: string } }) => setLabel(event.target.value)} />
          <Button size="sm" type="submit" disabled={busy || !label.trim()}>{t("crm.group.createAndMove")}</Button>
        </form> : <ContextMenuItem closeOnSelect={false} disabled={busy} onSelect={() => setCreating(true)}><FolderPlus aria-hidden="true" />{t("crm.group.new")}</ContextMenuItem>}
        {error && <p role="alert" className="p-2 text-xs text-destructive-text">{error}</p>}
      </ContextMenuSub>}
      {(showOpen || onGroupChange) && oneClick.length > 0 && <ContextMenuSeparator />}
      {ungrouped.map(commandItem)}
      {commandGroups.map(group => <ContextMenuSub key={`group:${group}`} label={group} width={220}>
        {oneClick.filter(command => command.group === group).map(commandItem)}
      </ContextMenuSub>)}
      {!onGroupChange && error && <p role="alert" className="p-2 text-xs text-destructive-text">{error}</p>}
      <ExtensionSlot name="crm.chat.context-menu" context={{surface:"crm-chat",kind:"catalogs",name:"crm_conversations",recordId:conversationId,record:record??{id:conversationId,customer:id},workspaceKey,openRecord:(kind,name,id)=>openRoute(`onno://${kind}/${name}/${id}`),permissions:{canWrite:canEdit},closeMenu:close,
        actions:commands.map(command => ({ id: command.id, title: command.title, enabled: command.enabled && !busy })),
        execute:(key, inputs) => { if (!commands.some(command => command.id === key && command.enabled)) return Promise.reject(new Error(t("crm.error.action"))); return execute(key, inputs); }}} />
    </ContextMenuContent>
  </ContextMenu>;
}
