import type { ReactNode, RefObject } from "react";
import { MousePointer2 } from "lucide-react";
import { useMessages } from "../../providers/messages-provider";
import { Button } from "../ui/button";

export function ChatGptBar({ tabs, history, agentOpen, onAgent, barRef }: {
  barRef: RefObject<HTMLElement | null>;
  tabs?: ReactNode;
  history?: ReactNode;
  agentOpen: boolean;
  onAgent: () => void;
}) {
  const t = useMessages();

  return <footer ref={barRef} className="mx-2 mb-[max(0.5rem,env(safe-area-inset-bottom))] flex shrink-0 items-center justify-end gap-1 rounded-panel border border-border bg-card px-2">
    {tabs}
    <Button type="button" variant="ghost" size="toolbar" tooltip={false} aria-pressed={agentOpen}
      className="h-10 gap-1.5 px-2 font-normal text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground [&_svg]:size-3.5 md:h-7"
      onClick={onAgent}>
      <MousePointer2 aria-hidden />{t("chatgpt.agent")}
    </Button>
    {history}
  </footer>;
}
