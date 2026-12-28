import { FileText, Image, X } from "lucide-react";
import type { AgentFile } from "../../lib/api";
import { useMessages } from "../../providers/messages-provider";
import { Button } from "../ui/button";

/** A file waiting in the composer: the server's shape plus the content, in Base64. */
export interface DraftFile extends AgentFile {
  key: string;
  data: string;
}

/** What is in a chat's composer. */
export interface Draft {
  text: string;
  files: DraftFile[];
}

export const EMPTY_DRAFT: Draft = { text: "", files: [] };
export const isEmptyDraft = ({ text, files }: Draft) => !text.trim() && !files.length;
/** A message handed back goes ahead of what has been written since. */
export const joinDrafts = (first: Draft, second: Draft = EMPTY_DRAFT): Draft => ({
  text: [first.text, second.text].filter(Boolean).join("\n\n"),
  files: [...first.files, ...second.files],
});

// The server's limits (AgentFiles), checked here first so that nobody waits for an upload to be refused.
const MAX_FILES = 5;
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_BYTES = 200 * 1024;
/** Narrows the file dialog; what a file really is, its content decides. */
export const ACCEPTED_FILES = "image/png,image/jpeg,image/gif,image/webp,application/pdf,text/*,.xlsx,.xlsm,.txt,.csv,.tsv,.md,.json,.xml,.yaml,.yml,.log";

/** The message key saying why these files cannot be sent together, if they cannot. */
export function filesProblem(files: Pick<AgentFile, "size" | "type">[]): string | undefined {
  const bytes = (list: typeof files) => list.reduce((sum, { size }) => sum + size, 0);
  if (files.length > MAX_FILES) return "agent.error.fileCount";
  if (bytes(files) > MAX_BYTES) return "agent.error.fileSize";
  return bytes(files.filter(({ type }) => type === "text/plain")) > MAX_TEXT_BYTES ? "agent.error.fileText" : undefined;
}

const WORKBOOK = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/** A workbook is a ZIP archive like many other files; its name tells it apart here, its content on the server. */
const isWorkbook = (name: string, head: string) => head.startsWith("PK\x03\x04") && /\.xls[xm]$/i.test(name);
const SIGNATURES: [RegExp, string][] = [
  [/^\x89PNG/, "image/png"], [/^\xff\xd8\xff/, "image/jpeg"], [/^GIF8/, "image/gif"],
  [/^RIFF[^]{4}WEBP/, "image/webp"], [/^%PDF-/, "application/pdf"],
];
let fileCount = 0;

/** The file's content, or null when it is nothing the assistant can read (a folder, an archive). */
export async function readDraftFile(file: File): Promise<DraftFile | null> {
  const url = await new Promise<string | null>(resolve => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
  if (url === null) return null;
  const data = url.slice(url.indexOf(",") + 1);
  const head = file.size ? atob(data.slice(0, 8192)) : "";
  const type = SIGNATURES.find(([signature]) => signature.test(head))?.[1]
    ?? (isWorkbook(file.name, head) ? WORKBOOK : head.includes("\0") ? null : "text/plain");
  return type === null ? null : { key: `file:${++fileCount}`, name: file.name, type, size: file.size, data };
}

/** Text copied from an office document brings a picture of itself along; then the text is meant. */
export const pastedFiles = (clipboard: DataTransfer): File[] =>
  clipboard.types.includes("text/plain") ? [] : Array.from(clipboard.files);

/** The files of a message, or, with `onRemove`, of the composer. */
export function AgentFileList({ files, onRemove }: { files: (AgentFile & Partial<DraftFile>)[]; onRemove?: (key: string) => void }) {
  const t = useMessages();
  return <ul aria-label={t("agent.files")} className="flex min-w-0 flex-wrap gap-1">
    {files.map((file, index) => {
      const Icon = file.type.startsWith("image/") ? Image : FileText;
      return <li key={file.key ?? index} title={file.name}
        className="flex h-7 min-w-0 max-w-48 items-center gap-1.5 rounded-md border border-border bg-card px-1.5 text-xs text-foreground">
        {file.data && file.type.startsWith("image/")
          ? <img src={`data:${file.type};base64,${file.data}`} alt="" className="-ml-0.5 size-5 shrink-0 rounded-sm object-cover" />
          : <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />}
        <span className="min-w-0 truncate">{file.name}</span>
        {onRemove && file.key && <Button type="button" variant="ghost" size="icon" tooltip={false}
          aria-label={t("agent.removeFile", { name: file.name })}
          className="-mr-1 size-5 shrink-0 text-muted-foreground hover:text-foreground [&_svg]:size-3"
          onClick={() => onRemove(file.key!)}><X /></Button>}
      </li>;
    })}
  </ul>;
}
