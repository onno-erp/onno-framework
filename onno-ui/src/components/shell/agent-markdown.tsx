import { memo, useMemo } from "react";
import Markdown, { defaultUrlTransform, type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { AgentWorkspaceView } from "../../lib/agent-workspace";
import { Icon } from "../../lib/icons";
import { RouteLink } from "../pages/route-link";

/**
 * Raw HTML in a reply stays text and unsafe link schemes are dropped (react-markdown's defaults).
 * Images are left out: loading one would call an address the model chose.
 */
const components: Components = {
  p: ({ children }) => <p className="whitespace-pre-line">{children}</p>,
  h1: ({ children }) => <h3 className="text-base font-medium">{children}</h3>,
  h2: ({ children }) => <h3 className="text-base font-medium">{children}</h3>,
  h3: ({ children }) => <h4 className="font-medium">{children}</h4>,
  h4: ({ children }) => <h5 className="font-medium">{children}</h5>,
  h5: ({ children }) => <h6 className="font-medium">{children}</h6>,
  strong: ({ children }) => <strong className="font-medium">{children}</strong>,
  ul: ({ children }) => <ul className="list-disc space-y-1.5 pl-5 marker:text-muted-foreground">{children}</ul>,
  ol: ({ children, start }) => <ol start={start} className="list-decimal space-y-1.5 pl-5 marker:text-muted-foreground">{children}</ol>,
  blockquote: ({ children }) => <blockquote className="border-l-2 border-border pl-3 text-muted-foreground">{children}</blockquote>,
  hr: () => <hr className="border-border" />,
  pre: ({ children }) =>
    <pre className="overflow-x-auto rounded-field bg-muted p-2.5 text-xs [&_code]:bg-transparent [&_code]:p-0">{children}</pre>,
  code: ({ children }) => <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">{children}</code>,
  table: ({ children }) => <div className="overflow-x-auto rounded-field border border-border">
    <table className="w-full border-collapse text-xs tabular-nums [&_a]:border-transparent [&_a]:bg-transparent [&_a]:px-0 [&_tr:last-child_td]:border-b-0 [&_tr:hover_a]:text-primary">{children}</table>
  </div>,
  th: ({ children, style }) => <th style={style} className="whitespace-nowrap border-b border-border bg-muted/60 px-2.5 py-1.5 text-left font-medium text-muted-foreground">{children}</th>,
  td: ({ children, style }) => <td style={style} className="border-b border-border px-2.5 py-1.5 align-top">{children}</td>,
};

/** Where a web link leads, in plain sight: its text and address are both the model's choice. */
function addressOf(href: string): string {
  try {
    const url = new URL(href);
    return url.host || url.pathname;
  } catch {
    return href;
  }
}

/** A link the model has only half written would show as its raw Markdown; until it closes, show its text. */
const withoutOpenLink = (text: string) => text.replace(/\[([^\][]*)(\]\([^)\s]*)?\]?$/, "$1");

/** An assistant reply. Loaded on demand: most sessions never open the chat. */
function AgentMarkdown({ text, writing, destination, onFollow }: {
  text: string;
  /** More of it is still coming. */
  writing?: boolean;
  destination?: AgentWorkspaceView["destination"];
  /** A link into the app was clicked and opens here (not in a new browser tab). */
  onFollow?: () => void;
}) {
  const all = useMemo<Components>(() => ({
    ...components,
    a: ({ href = "", children }) => {
      const place = destination?.(href);
      if (place) return <RouteLink to={place.link}
        onClick={event => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) onFollow?.(); }}
        className="inline-flex max-w-full items-baseline gap-1 rounded-control border border-border bg-background px-1.5 font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-3 [&_svg]:shrink-0 [&_svg]:translate-y-px [&_svg]:text-muted-foreground [&:hover_svg]:text-primary">
        {place.icon && <Icon name={place.icon} />}
        {/* "↗" is the server's own link to what the assistant opened without linking to it. */}
        <span className="min-w-0 break-words">{children === "↗" ? place.title : children}</span>
      </RouteLink>;
      // An app link that leads nowhere the user can go, or an address Markdown refused.
      if (!href || href.startsWith("onno:")) return <>{children}</>;
      return <>
        <a href={href} title={href} target="_blank" rel="noreferrer noopener" className="text-primary underline underline-offset-2">{children}</a>
        {children !== href && <span className="text-muted-foreground"> ({addressOf(href)})</span>}
      </>;
    },
  }), [destination, onFollow]);

  return <div className="space-y-2.5 break-words text-sm leading-relaxed">
    <Markdown remarkPlugins={[remarkGfm]} disallowedElements={["img"]} components={all}
      urlTransform={url => url.startsWith("onno://") ? url : defaultUrlTransform(url)}>
      {writing ? withoutOpenLink(text) : text}
    </Markdown>
  </div>;
}

/** Memoized: while one reply is being written, the earlier ones are not parsed again for every word. */
export default memo(AgentMarkdown);
