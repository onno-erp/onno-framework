import { Component, type ReactNode } from "react";
import type { ExtensionSlotLayout, ExtensionSlotProps } from "./extension-types";
import { useAppConfig } from "./app-config";
import { SectionVariantContext } from "./section-variant";
import { cn } from "./utils";

const LAYOUTS: Record<string, ExtensionSlotLayout> = {
  "shell.navigation.actions": "toolbar",
  "shell.navigation.footer": "stack",
  "entity.list.actions": "toolbar",
  "entity.list.selection": "toolbar",
  "entity.form.actions": "toolbar",
  "entity.form.aside": "stack",
};
const LAYOUT_CLASS: Record<ExtensionSlotLayout, string> = {
  toolbar: "flex flex-wrap items-center gap-2",
  stack: "flex min-w-0 flex-col gap-6",
};

class ExtensionBoundary extends Component<{children:ReactNode}, {failed:boolean}> {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){return this.state.failed ? <span role="status" className="text-xs text-muted-foreground">Extension unavailable</span> : this.props.children;}
}

/**
 * A named outlet for the app's contributions (`defineApp({ extensions })`). Renders each
 * contribution declared for this slot whose `visible` predicate accepts the context, in `order`;
 * an outlet with none renders nothing. Contributions share the host context but each has its own
 * error boundary, so a throwing one degrades to a small notice instead of taking the surface down.
 */
export function ExtensionSlot({name,context,layout=LAYOUTS[name],className}:ExtensionSlotProps) {
  const extensions = useAppConfig().app.extensions ?? [];
  const visible=extensions.filter(entry=>{
    if(entry.slot!==name)return false;
    try{return !entry.visible||entry.visible(context);}catch{return false;}
  }).sort((a,b)=>(a.order??0)-(b.order??0)||a.id.localeCompare(b.id));
  if(!visible.length)return null;
  const body=<div data-extension-slot={name} className={cn(layout&&LAYOUT_CLASS[layout],className)||undefined}>{visible.map(entry=>{
    const Body=entry.component;
    return <ExtensionBoundary key={`${entry.id}:${context.surface}:${context.route??""}:${context.workspaceKey??""}:${context.kind??""}:${context.name??""}:${context.recordId??""}`}><Body context={context}/></ExtensionBoundary>;
  })}</div>;
  return layout==="stack" ? <SectionVariantContext.Provider value="plain">{body}</SectionVariantContext.Provider> : body;
}
