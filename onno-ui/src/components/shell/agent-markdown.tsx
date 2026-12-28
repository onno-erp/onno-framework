import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * Raw HTML in a reply stays text and unsafe link schemes are dropped (react-markdown's defaults).
 * Images are left out: loading one would call an address the model chose.
 */
const components: Components = {
  a: ({ href, children }) =>
    <a href={href} target="_blank" rel="noreferrer noopener" className="text-primary underline underline-offset-2">{children}</a>,
  p: ({ children }) => <p className="whitespace-pre-line">{children}</p>,
  h1: ({ children }) => <h3 className="text-base font-medium">{children}</h3>,
  h2: ({ children }) => <h3 className="text-base font-medium">{children}</h3>,
  h3: ({ children }) => <h4 className="font-medium">{children}</h4>,
  h4: ({ children }) => <h5 className="font-medium">{children}</h5>,
  h5: ({ children }) => <h6 className="font-medium">{children}</h6>,
  strong: ({ children }) => <strong className="font-medium">{children}</strong>,
  ul: ({ children }) => <ul className="list-disc space-y-1 pl-5">{children}</ul>,
  ol: ({ children, start }) => <ol start={start} className="list-decimal space-y-1 pl-5">{children}</ol>,
  blockquote: ({ children }) => <blockquote className="border-l-2 border-border pl-3 text-muted-foreground">{children}</blockquote>,
  hr: () => <hr className="border-border" />,
  pre: ({ children }) =>
    <pre className="overflow-x-auto rounded-control bg-muted p-2.5 text-xs [&_code]:bg-transparent [&_code]:p-0">{children}</pre>,
  code: ({ children }) => <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">{children}</code>,
  table: ({ children }) => <div className="overflow-x-auto"><table className="w-full border-collapse text-xs">{children}</table></div>,
  th: ({ children, style }) => <th style={style} className="border border-border bg-muted px-2 py-1 text-left font-medium">{children}</th>,
  td: ({ children, style }) => <td style={style} className="border border-border px-2 py-1 align-top">{children}</td>,
};

/** An assistant reply. Loaded on demand: most sessions never open the chat. */
export default function AgentMarkdown({ text }: { text: string }) {
  return <div className="space-y-2.5 break-words text-sm leading-relaxed">
    <Markdown remarkPlugins={[remarkGfm]} disallowedElements={["img"]} components={components}>{text}</Markdown>
  </div>;
}
