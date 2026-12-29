import { text as t, useTranslate } from "@onno/ui";
import {
  Button, ContextMenu, ContextMenuButton, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger, DialogShell, Input, Label,
  Popover, PopoverContent, PopoverTrigger, toast,
} from "@onno/ui";
import { useState } from "react";
import { useId, type ReactNode } from "react";
import { FolderPlus, MoreHorizontal, Pencil, Trash2 } from "@onno/ui/icons";
import type { ChatGroup, GroupChange } from "./chatGroups";

/**
 * The conversation list's visible "New group" button. It creates a chat group exactly as the row menu's
 * "New group…" does — the server starts every group with a chat — so the open chat moves into it, and
 * the form says which one before anything changes.
 */
export function NewChatGroup({change,conversationId,contactName}:{change:(body:GroupChange)=>Promise<void>;conversationId:string|null;contactName:string}) {
  useTranslate();
  const [open,setOpen]=useState(false);
  const [label,setLabel]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const nameId=useId(), hintId=useId();
  const create=async()=>{
    if(busy||!label.trim()||!conversationId)return;
    setBusy(true);setError("");
    try {await change({operation:"create",label:label.trim(),conversationId});setOpen(false);setLabel("");}
    catch(e){setError((e as Error).message);} finally{setBusy(false);}
  };
  return <Popover open={open} onOpenChange={(value:boolean)=>{if(busy)return;setOpen(value);if(value)setError("");}}>
    <PopoverTrigger asChild><Button type="button" size="toolbar" variant="ghost"><FolderPlus className="size-4" aria-hidden="true" />{t("crm.group.newFolder")}</Button></PopoverTrigger>
    <PopoverContent className="w-64 max-w-[calc(100vw-32px)] space-y-2 rounded-panel p-3" align="start" sideOffset={8} aria-label={t("crm.group.newFolder")}>
      <form className="space-y-2" onSubmit={(event:{preventDefault:()=>void})=>{event.preventDefault();void create();}}>
        <Label htmlFor={nameId} className="block text-xs text-muted-foreground">{t("crm.group.name")}</Label>
        <Input id={nameId} autoFocus value={label} maxLength={80} disabled={busy} aria-describedby={hintId}
          onChange={(event:{target:{value:string}})=>setLabel(event.target.value)} />
        <p id={hintId} className="text-xs leading-5 text-muted-foreground">{conversationId ? t("crm.group.startsWith",{name:contactName}) : t("crm.group.needsChat")}</p>
        <div className="flex justify-end gap-2">
          <Button type="button" size="toolbar" variant="subtle" disabled={busy} onClick={()=>setOpen(false)}>{t("crm.group.cancel")}</Button>
          <Button type="submit" size="toolbar" disabled={busy||!label.trim()||!conversationId}>{t("crm.group.create")}</Button>
        </div>
      </form>
      {error&&<p role="alert" className="text-xs text-destructive-text">{error}</p>}
    </PopoverContent>
  </Popover>;
}

/**
 * A chat group's menu: rename or delete it. `children` is what it belongs to (right-click, or the keyboard); `button`
 * adds a visible "…" after them. Renaming asks for the name in a dialog; deleting keeps the group's chats in the inbox.
 */
export function ChatGroupMenu({group,change,button=false,className,children}:{
  group:ChatGroup;change:(body:GroupChange)=>Promise<void>;button?:boolean;className?:string;children?:ReactNode;
}) {
  useTranslate();
  const [renaming,setRenaming]=useState(false);
  const [label,setLabel]=useState(group.label);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const nameId=useId(), formId=useId();
  const canRename=!!label.trim()&&label.trim()!==group.label;
  const rename=async()=>{
    if(busy||!canRename)return;
    setBusy(true);setError("");
    try {await change({operation:"rename",key:group.key,label:label.trim()});setRenaming(false);}
    catch(e){setError((e as Error).message);} finally{setBusy(false);}
  };
  const remove=async()=>{
    if(busy)return;
    setBusy(true);
    try {await change({operation:"delete",key:group.key});}
    catch(e){toast.error((e as Error).message);} finally{setBusy(false);}
  };
  return <>
    <ContextMenu>
      <ContextMenuTrigger className={className}>
        {children}
        {button&&<ContextMenuButton><Button className="ml-auto size-8 shrink-0 p-0" size="sm" variant="ghost" aria-label={t("crm.group.options")} tooltip={t("crm.group.options")}><MoreHorizontal className="size-4" aria-hidden="true" /></Button></ContextMenuButton>}
      </ContextMenuTrigger>
      <ContextMenuContent aria-label={t("crm.group.options")} width={208}>
        <ContextMenuItem disabled={busy} onSelect={()=>{setLabel(group.label);setError("");setRenaming(true);}}><Pencil aria-hidden="true" />{t("crm.group.rename")}</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" className="items-start" disabled={busy} onSelect={()=>void remove()}><Trash2 className="mt-0.5" aria-hidden="true" />
          <span><span className="block">{t("crm.group.delete")}</span><span className="block text-xs text-muted-foreground">{t("crm.group.deleteHint")}</span></span></ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
    <DialogShell open={renaming} onOpenChange={(value:boolean)=>{if(!busy&&!value)setRenaming(false);}} size="sm" dismissable={!busy} title={t("crm.group.renameTitle")}
      footer={<div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" disabled={busy} onClick={()=>setRenaming(false)}>{t("crm.group.cancel")}</Button>
        <Button type="submit" form={formId} disabled={busy||!canRename}>{t("crm.group.save")}</Button>
      </div>}>
      <form id={formId} className="space-y-1.5" onSubmit={(event:{preventDefault:()=>void})=>{event.preventDefault();void rename();}}>
        <Label htmlFor={nameId}>{t("crm.group.name")}</Label>
        <Input id={nameId} autoFocus value={label} maxLength={80} disabled={busy} onChange={(event:{target:{value:string}})=>setLabel(event.target.value)} />
        {error&&<p role="alert" className="text-xs text-destructive-text">{error}</p>}
      </form>
    </DialogShell>
  </>;
}
