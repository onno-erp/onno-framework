import { lazy, memo, Suspense, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type FormEvent } from "react";
import { ArrowUp, Ellipsis, MessageCircle, Paperclip, Square } from "lucide-react";
import { agentErrorKey, api, type AgentConversation, type AgentConversationSummary, type AgentFile, type AgentModel, type AgentMode, type AgentPermissions, type AgentReplyEvent } from "../../lib/api";
import { ApiError } from "../../lib/api-error";
import { describeActivity, useAgentWorkspace, type AgentWorkspaceView } from "../../lib/agent-workspace";
import { AgentComponentScope, type AgentComponents } from "../../lib/agent-tools";
import { ScreenActionReview, type ScreenAction } from "./agent-screen-action";
import type { Translate } from "../../lib/messages";
import { openRoute } from "../../lib/navigation";
import { useMessages } from "../../providers/messages-provider";
import { Button } from "../ui/button";
import { ActionDialog } from "../actions/action-dialog";
import { Spinner } from "../ui/spinner";
import { Textarea } from "../ui/textarea";
import { cn } from "../../lib/utils";
import { FloatingWindow, windows } from "../ui/window-manager";
import { AgentBar, AgentTabs, chatTabId, type AgentTab } from "./agent-bar";
import { ACCEPTED_FILES, AgentFileList, EMPTY_DRAFT, filesProblem, isEmptyDraft, joinDrafts, pastedFiles, readDraftFile, type Draft } from "./agent-files";
import { AgentChanges } from "./agent-changes";
import { AgentHistory } from "./agent-history";
import { AgentPermissionSettings } from "./agent-permissions";
import { storedPermissions, storePermissions } from "../../lib/agent-permissions";
import { TWO_COLUMN_WIDTH } from "../../lib/side-panel";
import { AgentComposerOptions, offersModelChoice } from "./agent-composer-options";
import { ContextMenuItem, ContextMenuLabel, DropdownMenu } from "../ui/context-menu";

const PlainReply = memo(({ text }: { text: string; writing?: boolean; destination?: AgentWorkspaceView["destination"]; onFollow?: () => void }) =>
  <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{text}</p>);
PlainReply.displayName = "PlainReply";
/** The renderer is its own chunk; if it cannot load (offline, a new deploy), replies stay readable as text. */
const loadMarkdown = () => import("./agent-markdown").catch(() => ({ default: PlainReply }));
const AgentMarkdown = lazy(loadMarkdown);

/** The user's own account at the provider; absent when the server's key answers for everyone. */
export interface AgentAccount {
  provider: string;
  email?: string;
  /** The sign-in ended; `message` is what could not be sent. */
  onReconnect: (message?: Draft) => void;
  onDisconnect: () => Promise<void>;
  disconnecting: boolean;
  /** Why the last disconnect failed, already translated. */
  error?: string;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  account?: AgentAccount;
  /** The assistant can look things up in the application; without it, it only writes. */
  workspace?: boolean;
  /** The most the user can let the assistant do in the application. */
  permissions?: AgentPermissions;
  /** For the first new chat's composer. */
  initialDraft?: Draft;
  /** How much of the workspace's width the chat takes: it sits beside the page when the screen has room. */
  onReserve?: (width: number) => void;
  /** How many columns the workspace shows. */
  columns?: number;
}

const WINDOW_ID = "agent-chat";
const WIDTH = 400;
/** The gap between the chat and the workspace is the shell's own. */
const RESERVED = WIDTH + 8;
/** Below this the page needs the whole screen, and the chat floats over its corner. */
const BESIDE_QUERY = "(min-width: 1200px)";
/** The same for a workspace that already shows two columns. */
const BESIDE_TWO_QUERY = `(min-width: ${TWO_COLUMN_WIDTH + RESERVED}px)`;
function useMediaQuery(media: string): boolean {
  const [subscribe, matches] = useMemo(() => {
    const query = typeof window === "undefined" || !window.matchMedia ? null : window.matchMedia(media);
    return [
      (listener: () => void) => {
        query?.addEventListener("change", listener);
        return () => query?.removeEventListener("change", listener);
      },
      () => query?.matches ?? true,
    ] as const;
  }, [media]);
  return useSyncExternalStore(subscribe, matches, () => true);
}

/** How often and how long to ask for a reply whose connection was lost: as long as the server may take. */
const RECOVER_EVERY_MS = 2000;
const RECOVER_TRIES = 120;
/** Without a connection there is nothing to wait for that long. */
const RECOVER_OFFLINE_TRIES = 15;
const connectionLost = () => new ApiError("agent.error.connection", 0, undefined, undefined, [], "agent.error.connection", undefined);

/** The reply as the server saved it, or null when it failed there. */
async function recoverReply(id: string, before: number): Promise<AgentConversation | null> {
  let offline = 0;
  for (let attempt = 0; attempt < RECOVER_TRIES && offline < RECOVER_OFFLINE_TRIES; attempt++) {
    try {
      const chat = await api.getAgentConversation(id);
      if (chat.replying === undefined) return chat.messages.length > before ? chat : null;
    } catch (reason) {
      // Answered, so the connection is back: the chat is gone, or the session is.
      if (reason instanceof ApiError && reason.status >= 400 && reason.status < 500) return null;
      offline++;
    }
    await new Promise(resolve => window.setTimeout(resolve, RECOVER_EVERY_MS));
  }
  return null;
}

/** A reply being written. */
interface Reply {
  /** What the user asked; it joins the conversation once the reply is saved. */
  message: string;
  files?: AgentFile[];
  text: string;
  activity?: { tool: string; subject?: string };
  /** The conversation's id on the server, which Stop needs; a new chat learns it when the reply starts. */
  serverId?: string;
  stopping?: boolean;
}

function UserMessage({ text, files }: { text: string; files?: AgentFile[] }) {
  return <div className="ml-auto flex w-fit max-w-[85%] flex-col items-end gap-1">
    {!!files?.length && <AgentFileList files={files} />}
    {text && <p className="whitespace-pre-wrap break-words rounded-panel bg-accent px-3 py-2 text-sm leading-relaxed">{text}</p>}
  </div>;
}

const localChatPrefix = "draft:";
/** Starters for an empty chat: about what is on screen, or plain writing when the assistant sees no data. */
function examples(t: Translate, view?: AgentWorkspaceView): string[] {
  if (!view?.subject) return ["agent.prompt.reminder", "agent.prompt.complaint", "agent.prompt.checklist"].map(key => t(key));
  const entity = view.subject.title;
  return [
    ...(view.current?.record ? [t("agent.prompt.summarize")] : []),
    ...(view.subject.kind === "documents" ? [t("agent.prompt.latest", { entity }), t("agent.prompt.count", { entity })]
      : [t("agent.prompt.list", { entity })]),
    ...(view.current?.record ? [] : [t("agent.prompt.overview")]),
  ];
}
/** How far from the end still counts as reading along, so new text keeps the end in view. */
const FOLLOW_PX = 48;
const isLocalChat = (id: string) => id.startsWith(localChatPrefix);

function withoutEntry<T>(entries: Record<string, T>, id: string) {
  const next = { ...entries };
  delete next[id];
  return next;
}

export function AgentChat({ open, onOpenChange, account, workspace, permissions: limit, initialDraft, onReserve, columns = 1 }: Props) {
  const translate = useMessages();
  const t: Translate = (key, params) => translate(key, { provider: account?.provider ?? "", ...params });
  // The model list loads once; a session that ended meanwhile sends the user back to sign-in.
  const reconnect = useRef(account?.onReconnect);
  const idPrefix = useId();
  const panelId = `${idPrefix}panel`;
  const barRef = useRef<HTMLDivElement>(null);
  const newChatRef = useRef<HTMLButtonElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  // Opening a chat puts the caret in its composer; arrowing through the tab strip does not.
  const wantFocus = useRef(true);
  const [focusRequest, setFocusRequest] = useState(0);
  const [localTitles, setLocalTitles] = useState<Record<string, string>>({});
  const [chats, setChats] = useState<AgentConversationSummary[]>([]);
  const [details, setDetails] = useState<Record<string, AgentConversation>>({});
  const [drafts, setDrafts] = useState<Record<string, Draft>>(initialDraft ? { "": initialDraft } : {});
  const latestDrafts = useRef(drafts);
  /** Hands a draft over to the sign-in that replaces this chat: once, however many requests find the session gone. */
  const takeDraft = useCallback((id: string) => {
    const draft = latestDrafts.current[id];
    latestDrafts.current = withoutEntry(latestDrafts.current, id);
    return draft;
  }, []);
  const filePicker = useRef<HTMLInputElement>(null);
  // Files being read from disk; the message waits for them.
  const [reading, setReading] = useState(0);
  const reads = useRef<Promise<unknown>>(Promise.resolve());
  // A chat gets another id when it is saved, or when it was not: what arrives late follows it.
  const renamed = useRef(new Map<string, string>());
  const [dropping, setDropping] = useState(false);
  const [tabIds, setTabIds] = useState<string[]>([]);
  const [activeId, setActiveId] = useState("");
  const [ready, setReady] = useState(false);
  const [toDelete, setToDelete] = useState<AgentConversationSummary | null>(null);
  const [replies, setReplies] = useState<Record<string, Reply>>({});
  const [unreadIds, setUnreadIds] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const draftCount = useRef(0);
  const visibleId = useRef("");
  const [models, setModels] = useState<AgentModel[]>([]);
  const [model, setModel] = useState("");
  const [effort, setEffort] = useState("");
  const [mode, setMode] = useState<AgentMode>("guided");
  const [permissions, setPermissions] = useState(() => limit && storedPermissions(limit));
  const scope = useContext(AgentComponentScope);
  const [screenActions, setScreenActions] = useState<Record<string, ScreenAction>>({});
  const commandLevel = useRef(permissions?.commands);
  useLayoutEffect(() => { commandLevel.current = permissions?.commands; }, [permissions]);
  const [modelsUnavailable, setModelsUnavailable] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const view = useAgentWorkspace();
  const latestView = useRef(view);
  const latestMakeWay = useRef(() => {});
  const latestHide = useRef(() => {});
  const beside = useMediaQuery(columns > 1 ? BESIDE_TWO_QUERY : BESIDE_QUERY);
  // A list read before a chat was saved or deleted here is out of date when it arrives.
  const chatsVersion = useRef(0);
  // Chats this page is already waiting on.
  const inFlight = useRef(new Set<string>());
  // Replies the user ended: one that had said nothing yet is not a failure.
  const stoppedIds = useRef(new Set<string>());

  /** A screen was opened from the chat: it must not stay under the chat. */
  const makeWay = useCallback(() => {
    if (windows.list().some(({ id, state }) => id === WINDOW_ID && state === "maximized")) windows.setState(WINDOW_ID, "floating");
    if (beside) return;
    // Focus inside the chat would be lost with it: leave it on the control that brings the chat back.
    if (composer.current?.closest("[data-onno-window]")?.contains(document.activeElement)) latestHide.current();
    else onOpenChange(false);
  }, [beside, onOpenChange]);

  useLayoutEffect(() => { reconnect.current = account?.onReconnect; latestView.current = view; latestMakeWay.current = makeWay; latestHide.current = hide; latestDrafts.current = drafts; });
  useLayoutEffect(() => {
    if (!open || !beside) return;
    onReserve?.(RESERVED);
    return () => onReserve?.(0);
  }, [open, beside, onReserve]);

  useEffect(() => {
    let living = true;
    api.listAgentModels().then(({ rows }) => {
      if (living) setModels(rows);
    }).catch(reason => {
      if (!living) return;
      if (agentErrorKey(reason) === "agent.error.reconnect" && reconnect.current) {
        void reads.current.then(() => reconnect.current?.(takeDraft(visibleId.current)));
      }
      else setModelsUnavailable(true);
    });
    return () => { living = false; };
  }, [takeDraft]);

  useEffect(() => {
    let living = true;
    const version = chatsVersion.current;
    api.listAgentConversations().then(({ rows }) => {
      if (living && version === chatsVersion.current) setChats(rows);
    }).catch(() => {
      if (living) setErrors(previous => ({ ...previous, "": "agent.error.conversation" }));
    }).finally(() => {
      if (living) setReady(true);
    });
    return () => { living = false; };
    // Read again on opening: another browser tab may have added a chat.
  }, [open]);

  useEffect(() => {
    if (!open || !activeId || isLocalChat(activeId)) return;
    let living = true;
    api.getAgentConversation(activeId).then(chat => {
      if (!living) return;
      // History is append-only: another browser tab may have added to it, and a slow read must
      // never replace a newer reply.
      setDetails(previous => (previous[chat.id]?.messages.length ?? -1) >= chat.messages.length
        ? previous : { ...previous, [chat.id]: chat });
      setErrors(previous => previous[chat.id] === "agent.error.conversation"
        ? withoutEntry(previous, chat.id) : previous);
      if (chat.replying !== undefined && !inFlight.current.has(chat.id)) void follow(chat);
    }).catch(() => {
      if (living) setErrors(previous => ({ ...previous, [activeId]: "agent.error.conversation" }));
    });
    return () => { living = false; };
    // `follow` only touches state setters and refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
  }, [activeId, open]);

  const selectedModel = models.find(option => option.id === model) ?? models.find(option => option.preferred) ?? models[0];
  const selected = details[activeId];
  const pending = replies[activeId];
  const busyIds = new Set(Object.keys(replies));
  const error = errors[activeId];
  const canSend = ready && !reading && !pending && (!activeId || isLocalChat(activeId) || !!selected);

  useLayoutEffect(() => {
    visibleId.current = open ? activeId : "";
  }, [open, activeId]);
  // Fetched while the user types, so the first reply does not flash as raw Markdown.
  useEffect(() => { if (open) void loadMarkdown(); }, [open]);
  // Another chat opens at its end; after that the end stays in view until the user scrolls up to read.
  useLayoutEffect(() => { following.current = true; }, [open, activeId]);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (open && element && following.current) element.scrollTop = element.scrollHeight;
  }, [open, activeId, selected, pending, error, screenActions]);

  useEffect(() => {
    if (!open || !wantFocus.current) return;
    // The window mounts in the same commit; wait a frame so its own focus handling sees the composer.
    const frame = requestAnimationFrame(() => {
      wantFocus.current = false;
      composer.current?.focus({ preventScroll: true });
    });
    // A dialog closing at the same moment (sign-in, history) hands focus back afterwards: if that
    // left it on nothing, or on the window frame, the composer takes it again.
    const settle = window.setTimeout(() => {
      const field = composer.current;
      const focused = document.activeElement;
      if (field && (!focused || focused === document.body || focused === field.closest("[data-onno-window]"))) {
        field.focus({ preventScroll: true });
      }
    }, 200);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(settle);
    };
  }, [open, activeId, focusRequest]);

  function remember(chat: AgentConversation) {
    setDetails(previous => ({ ...previous, [chat.id]: chat }));
    const { id, title, updatedAt } = chat;
    chatsVersion.current++;
    setChats(previous => [{ id, title, updatedAt }, ...previous.filter(item => item.id !== id)]);
  }

  function showError(reason: unknown, id: string) {
    const key = agentErrorKey(reason);
    if (key === "agent.error.reconnect" && account) {
      account.onReconnect(takeDraft(id));
    } else {
      setErrors(previous => ({ ...previous, [id]: key }));
    }
  }

  function openChat(id: string, focus = true) {
    wantFocus.current = focus;
    if (focus) setFocusRequest(previous => previous + 1);
    if (id) {
      setTabIds(previous => previous.includes(id) ? previous : [...previous, id]);
      setUnreadIds(previous => {
        if (!previous.has(id)) return previous;
        const next = new Set(previous);
        next.delete(id);
        return next;
      });
    }
    setActiveId(id);
    onOpenChange(true);
  }

  /** Waits for a reply this page did not ask for, such as one it was reloaded in the middle of. */
  async function follow(chat: AgentConversation) {
    inFlight.current.add(chat.id);
    const question = chat.replying ?? "";
    setReplies(previous => ({ ...previous, [chat.id]: { message: question, files: chat.replyingFiles, text: "", serverId: chat.id } }));
    try {
      const saved = await recoverReply(chat.id, chat.messages.length);
      if (saved) {
        remember(saved);
        if (visibleId.current !== chat.id) setUnreadIds(previous => new Set(previous).add(chat.id));
        return;
      }
      // Not answered: hand the question back. A first message that got no reply left no chat behind.
      let id = chat.id;
      if (!chat.messages.length) {
        id = `${localChatPrefix}${++draftCount.current}`;
        renamed.current.set(chat.id, id);
        chatsVersion.current++;
        setChats(previous => previous.filter(item => item.id !== chat.id));
        setTabIds(previous => previous.map(tabId => tabId === chat.id ? id : tabId));
        setActiveId(previous => previous === chat.id ? id : previous);
        setLocalTitles(previous => ({ ...previous, [id]: chat.title || question }));
      }
      setDrafts(previous => ({
        ...withoutEntry(previous, chat.id), [id]: joinDrafts({ text: question, files: [] }, previous[chat.id]),
      }));
      // The page that had their content is gone.
      if (chat.replyingFiles?.length) setErrors(previous => ({ ...previous, [id]: "agent.error.fileAgain" }));
      else if (!stoppedIds.current.has(chat.id)) setErrors(previous => ({ ...previous, [id]: "agent.error.reply" }));
    } finally {
      inFlight.current.delete(chat.id);
      stoppedIds.current.delete(chat.id);
      setReplies(previous => withoutEntry(previous, chat.id));
    }
  }

  /** Hides the window and leaves focus on the control that brings it back. */
  function hide() {
    onOpenChange(false);
    (document.getElementById(chatTabId(idPrefix, activeId)) ?? newChatRef.current)?.focus();
  }

  function toggleChat(id: string) {
    if (open && activeId === id) onOpenChange(false);
    else openChat(id);
  }

  function closeTab(id: string) {
    setTabIds(previous => previous.filter(tabId => tabId !== id));
    if (id === activeId) {
      setActiveId("");
      onOpenChange(false);
    }
    if (isLocalChat(id)) {
      setDrafts(previous => withoutEntry(previous, id));
      setErrors(previous => withoutEntry(previous, id));
      setLocalTitles(previous => withoutEntry(previous, id));
    }
  }

  async function remove() {
    if (!toDelete) return;
    const { id } = toDelete;
    await api.deleteAgentConversation(id);
    chatsVersion.current++;
    setChats(previous => previous.filter(chat => chat.id !== id));
    closeTab(id);
    setDetails(previous => withoutEntry(previous, id));
    setScreenActions(previous => withoutEntry(previous, id));
    setDrafts(previous => withoutEntry(previous, id));
    setErrors(previous => withoutEntry(previous, id));
  }

  function updateReply(id: string, change: (reply: Reply) => Reply) {
    setReplies(previous => previous[id] ? { ...previous, [id]: change(previous[id]) } : previous);
  }

  function onReplyEvent(id: string, event: AgentReplyEvent) {
    if (event.type === "started") updateReply(id, reply => ({ ...reply, serverId: event.id }));
    else if (event.type === "text") updateReply(id, reply => ({ ...reply, text: reply.text + event.text, activity: undefined }));
    else if (event.type === "activity") updateReply(id, reply => ({ ...reply, activity: event }));
    // Moving the screen is an answer to someone who is watching; in a hidden chat the link is enough.
    else if (event.type === "open" && visibleId.current === id) {
      const place = latestView.current.destination(event.link);
      if (!place) return;
      openRoute(place.link);
      latestMakeWay.current();
    }
  }

  const clearFileError = (id: string) => setErrors(previous =>
    previous[id]?.startsWith("agent.error.file") ? withoutEntry(previous, id) : previous);

  function attach(files: File[]) {
    if (files.length) reads.current = Promise.all([reads.current, addFiles(files)]);
  }

  async function addFiles(files: File[]) {
    clearFileError(activeId);
    composer.current?.focus({ preventScroll: true });
    // Too large to be sent is too large to be read.
    setReading(count => count + 1);
    const read = filesProblem(files.map(({ size }) => ({ size, type: "" }))) ? [] : await Promise.all(files.map(readDraftFile));
    setReading(count => count - 1);
    let id = activeId;
    while (renamed.current.has(id)) id = renamed.current.get(id)!;
    const readable = read.filter(file => file !== null);
    const draft = latestDrafts.current[id] ?? EMPTY_DRAFT;
    const problem = filesProblem([...draft.files, ...(read.length ? readable : files)])
      ?? (readable.length < files.length ? "agent.error.fileType" : undefined);
    if (problem) setErrors(previous => ({ ...previous, [id]: problem }));
    if (problem && problem !== "agent.error.fileType") return;
    const added = { text: "", files: readable };
    latestDrafts.current = { ...latestDrafts.current, [id]: joinDrafts(draft, added) };
    setDrafts(previous => ({ ...previous, [id]: joinDrafts(previous[id] ?? EMPTY_DRAFT, added) }));
  }

  function removeFile(key: string) {
    clearFileError(activeId);
    setDrafts(previous => {
      const draft = previous[activeId] ?? EMPTY_DRAFT;
      return { ...previous, [activeId]: { ...draft, files: draft.files.filter(file => file.key !== key) } };
    });
    composer.current?.focus({ preventScroll: true });
  }

  const bringsFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");

  async function applyScreenAction(id: string, item: ScreenAction) {
    if (!item.action || item.status || commandLevel.current === "OFF") return;
    const update = (status: ScreenAction["status"]) => setScreenActions(previous =>
      previous[id]?.action === item.action ? { ...previous, [id]: { ...item, status } } : previous);
    update("busy");
    update(await item.action.apply());
  }

  async function send(message: Draft) {
    const { files } = message;
    const text = message.text.trim();
    if (!canSend || isEmptyDraft(message)) return;
    // A message handed back may have joined files that do not fit together.
    const problem = filesProblem(files);
    if (problem) {
      setErrors(previous => ({ ...previous, [activeId]: problem }));
      return;
    }
    let snapshot: ReturnType<AgentComponents["capture"]> | undefined;
    try {
      if (workspace && scope) snapshot = scope.capture(permissions?.commands !== "OFF");
    } catch {
      setErrors(previous => ({ ...previous, [activeId]: "agent.error.screen" }));
      return;
    }

    const id = activeId || `${localChatPrefix}${++draftCount.current}`;
    const local = isLocalChat(id);
    setScreenActions(previous => withoutEntry(previous, id));
    if (!activeId) openChat(id);
    // The tab is named after the first message right away; the composer is free for the next one.
    if (local) setLocalTitles(previous => previous[id] ? previous : { ...previous, [id]: text || files[0].name });
    // An example prompt is sent past whatever is in the composer.
    setDrafts(previous => previous[activeId] === message ? withoutEntry(previous, activeId) : previous);
    setErrors(previous => withoutEntry(previous, id));
    setReplies(previous => ({ ...previous, [id]: { message: text, files, text: "", serverId: local ? undefined : id } }));
    following.current = true;
    const before = selected?.messages.length ?? 0;
    let serverId = local ? "" : id;
    inFlight.current.add(id);
    try {
      const chat = await api.sendAgentMessage(local ? "" : id, {
        text, model: selectedModel?.id, mode: workspace ? undefined : mode, effort: effort || undefined,
        screen: !workspace ? undefined : snapshot?.components.length
          ? { ...view.screen, components: snapshot.components } : view.screen,
        permissions: workspace ? permissions : undefined,
        files: files.length ? files.map(({ name, data }) => ({ name, data })) : undefined,
      }, event => {
        if (event.type === "started") serverId = event.id;
        onReplyEvent(id, event);
      }).catch(async reason => {
        // The server goes on without the browser; only the connection to it was lost.
        const lost = !(reason instanceof ApiError) || reason.code === "agent.error.connection";
        const saved = lost && serverId ? await recoverReply(serverId, before) : null;
        if (!saved) throw lost && !stoppedIds.current.has(serverId) ? connectionLost() : reason;
        return saved;
      });
      remember(chat);
      if (chat.screenAction && snapshot && !stoppedIds.current.has(serverId) && commandLevel.current !== "OFF") {
        const action = snapshot.bind(chat.screenAction);
        const item: ScreenAction = { action, at: chat.messages.length, status: action ? undefined : "stale" };
        setScreenActions(previous => ({ ...previous, [chat.id]: item }));
        if (chat.screenAction.automatic && commandLevel.current === "AUTOMATIC" && visibleId.current === id) {
          void applyScreenAction(chat.id, item);
        }
      }
      if (visibleId.current !== id) setUnreadIds(previous => new Set(previous).add(chat.id));
      if (local) {
        renamed.current.set(id, chat.id);
        // The tab gets another id, and with it another element.
        if (document.activeElement?.id === chatTabId(idPrefix, id)) {
          requestAnimationFrame(() => document.getElementById(chatTabId(idPrefix, chat.id))?.focus());
        }
        setTabIds(previous => previous.map(tabId => tabId === id ? chat.id : tabId));
        setActiveId(previous => previous === id ? chat.id : previous);
        setLocalTitles(previous => withoutEntry(previous, id));
        // Whatever was typed while waiting follows the chat to its saved id.
        setDrafts(previous => previous[id] ? { ...withoutEntry(previous, id), [chat.id]: previous[id] } : previous);
      }
      if (visibleId.current === id) {
        const field = composer.current;
        const focused = document.activeElement;
        // The button that had it is gone (Send, Stop). A reader on a link in the reply stays there.
        if (field && (!focused || focused === document.body || focused === field.closest("[data-onno-window]"))) {
          field.focus({ preventScroll: true });
        }
      }
    } catch (reason) {
      if (local && serverId) {
        // The server dropped the chat with its first message; History may have listed it meanwhile.
        chatsVersion.current++;
        setChats(previous => previous.filter(item => item.id !== serverId));
      }
      const signedOut = agentErrorKey(reason) === "agent.error.reconnect" && !!account;
      // Signing in replaces this chat: what is still being read comes along.
      if (signedOut) await reads.current;
      // The message was not answered: hand it back, ahead of whatever the user has typed since.
      if (!signedOut) setDrafts(previous => ({ ...previous, [id]: joinDrafts({ text, files }, previous[id]) }));
      if (signedOut) account.onReconnect(joinDrafts({ text, files }, takeDraft(id)));
      // Stopped before it said anything: the user did that, so there is nothing to report.
      else if (agentErrorKey(reason) !== "agent.error.stopped" && !stoppedIds.current.has(serverId)) showError(reason, id);
    } finally {
      inFlight.current.delete(id);
      stoppedIds.current.delete(serverId);
      setReplies(previous => withoutEntry(previous, id));
    }
  }

  async function stop() {
    const serverId = pending?.serverId;
    if (!serverId || pending.stopping) return;
    updateReply(activeId, reply => ({ ...reply, stopping: true }));
    try {
      stoppedIds.current.add(serverId);
      await api.stopAgentReply(serverId);
    } catch (reason) {
      stoppedIds.current.delete(serverId);
      updateReply(activeId, reply => ({ ...reply, stopping: false }));
      showError(reason, activeId);
    }
  }

  /** Carries out what the assistant proposed, or takes it back; the answer is what went wrong, in words. */
  async function settle(id: string, changesId: string, undo: boolean): Promise<string | undefined> {
    try {
      const chat = await (undo ? api.undoAgentChanges : api.applyAgentChanges)(id, changesId);
      remember(chat);
      const changes = chat.messages.find(message => message.changes?.id === changesId)?.changes;
      return changes && (undo ? changes.undoable > 0 : !changes.applied) ? t("agent.changes.partial") : undefined;
    } catch (reason) {
      const key = agentErrorKey(reason);
      // Another browser tab did it, or went on with the chat: show what is there now.
      if (key === "agent.error.changes") await api.getAgentConversation(id).then(remember, () => undefined);
      return key === "agent.error.generic" && reason instanceof ApiError && reason.detail ? reason.detail : t(key);
    }
  }

  const lastChanges = selected?.messages.flatMap(({ changes }) => changes?.id ?? []).pop();
  const screenAction = screenActions[activeId];
  const draft = drafts[activeId] ?? EMPTY_DRAFT;
  // With nothing to choose, Send sits beside the text instead of under it.
  const hasOptions = !workspace || offersModelChoice(models, selectedModel);
  // A first message on its way is a chat on the server already; here its own tab stands for it.
  const listed = chats.filter(({ id }) => !Object.entries(replies).some(([key, reply]) => key !== id && reply.serverId === id));
  const labelOf = (id: string) => chats.find(chat => chat.id === id)?.title || localTitles[id] || t("agent.newChat");
  const title = labelOf(activeId);
  const tabs: AgentTab[] = tabIds.map(id => ({ id, label: labelOf(id), loading: busyIds.has(id), unread: unreadIds.has(id) }));
  const hasTab = tabIds.includes(activeId);
  const actions = account &&
    <DropdownMenu label={t("agent.settings")} trigger={
      <Button size="icon" variant="ghost" tooltip={t("agent.settings")} aria-label={t("agent.settings")}
        className="size-8 text-muted-foreground hover:text-foreground">
        <Ellipsis />
      </Button>}>
      {account.email && <ContextMenuLabel className="max-w-72 break-words">{t("agent.connectedAs", { email: account.email })}</ContextMenuLabel>}
      <ContextMenuItem disabled={account.disconnecting || busyIds.size > 0} onSelect={() => void account.onDisconnect()}>{t("agent.disconnect")}</ContextMenuItem>
    </DropdownMenu>;

  return <>
    <AgentBar barRef={barRef} newChatRef={newChatRef} newChatActive={open && !activeId} onNewChat={() => toggleChat("")}
      history={<AgentHistory chats={listed} activeId={open ? activeId : ""} busyIds={busyIds} unreadIds={unreadIds}
        ready={ready} onSelect={openChat} onRequestDelete={setToDelete} />}
      tabs={tabs.length > 0 && <AgentTabs tabs={tabs} activeId={activeId} selectedId={open ? activeId : ""}
        idPrefix={idPrefix} panelId={panelId} onSelect={id => openChat(id, false)} onToggle={toggleChat} onClose={closeTab} />} />
    <FloatingWindow open={open} onOpenChange={() => closeTab(activeId)} onMinimize={hide}
      id={WINDOW_ID} minimizeLabel={t("agent.hide")} closeLabel={t("agent.closeChat")}
      title={title} headerActions={actions}
      width={WIDTH} height={540} minWidth={330} anchorRef={barRef} fillHeight={beside} persist="agent-chat-height"
      padded={false} bodyClassName="relative overflow-hidden">
      <div role="tabpanel" id={panelId} aria-labelledby={hasTab ? chatTabId(idPrefix, activeId) : undefined}
        aria-label={hasTab ? undefined : title} className="flex min-h-0 flex-1 flex-col"
        onDragOver={event => {
          if (!bringsFiles(event)) return;
          event.preventDefault();
          setDropping(true);
        }}
        onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false); }}
        onDrop={event => {
          if (!bringsFiles(event)) return;
          event.preventDefault();
          setDropping(false);
          attach(Array.from(event.dataTransfer.files));
        }}>
        {dropping && <div className="pointer-events-none absolute inset-[7px] z-10 grid place-items-center rounded-[calc(var(--radius-card)-0.5rem)] border border-dashed border-primary bg-card text-sm font-medium">
          {t("agent.dropFiles")}
        </div>}
        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-4 py-4" aria-live="polite" aria-busy={!!pending}
          onScroll={({ currentTarget: element }) => {
            following.current = element.scrollHeight - element.scrollTop - element.clientHeight < FOLLOW_PX;
          }}>
          {!selected?.messages.length && !pending && <div className="grid min-h-full content-center justify-items-center gap-1.5 px-2 pb-4 text-center">
            <span className="mb-2 grid size-10 place-items-center rounded-field bg-primary/10 text-primary">
              <MessageCircle aria-hidden className="size-5" />
            </span>
            <p className="text-sm font-medium">{t("agent.empty")}</p>
            <p className="text-sm text-muted-foreground">{t(workspace ? "agent.empty.workspace" : "agent.empty.hint")}</p>
            {workspace && <p className="mt-1 max-w-72 text-xs text-muted-foreground">{t("agent.disclosure")}</p>}
            <div role="group" aria-label={t("agent.examples")} className="mt-3 flex flex-wrap justify-center gap-1.5">
              {examples(t, workspace ? view : undefined).map(prompt => <Button key={prompt} type="button" variant="outline" size="toolbar"
                tooltip={false} disabled={!canSend} className="h-7 font-normal text-muted-foreground hover:text-foreground"
                onClick={() => void send({ text: prompt, files: [] })}>{prompt}</Button>)}
            </div>
          </div>}
          <div className="space-y-4">
            {selected?.messages.map((message, index) => message.role === "user"
              ? <UserMessage key={index} text={message.text} files={message.files} />
              : <div key={index} className="space-y-1.5">
                <Suspense fallback={<PlainReply text={message.text} />}>
                  <AgentMarkdown text={message.text} destination={view.destination} onFollow={makeWay} />
                </Suspense>
                {message.error && <p className="text-xs text-muted-foreground">{t(message.error)}</p>}
                {message.changes && <AgentChanges key={message.changes.id} changes={message.changes} view={view}
                  replaced={message.changes.id !== lastChanges} disabled={!!pending} onFollow={makeWay}
                  onApply={() => settle(selected.id, message.changes!.id, false)}
                  onUndo={() => settle(selected.id, message.changes!.id, true)} />}
              </div>)}
            {screenAction && screenAction.at === selected?.messages.length && !pending && permissions?.commands !== "OFF"
              && <ScreenActionReview item={screenAction} apply={() => void applyScreenAction(activeId, screenAction)} />}
            {pending && <>
              <UserMessage text={pending.message} files={pending.files} />
              {/* Read out once, when it is finished, not word by word. */}
              {pending.text && <div aria-live="off"><Suspense fallback={<PlainReply text={pending.text} />}>
                <AgentMarkdown text={pending.text} writing destination={view.destination} onFollow={makeWay} />
              </Suspense></div>}
              {(!pending.text || pending.activity) && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner className="size-3.5" />
                <span className="min-w-0 truncate">{describeActivity(pending.activity, view.titleOf, t)}</span>
              </p>}
            </>}
          </div>
        </div>
        {/* Concentric corners: the window's radius less this 8px inset (border included) is the composer's. */}
        <form onSubmit={(event: FormEvent) => { event.preventDefault(); void send(draft); }} className="shrink-0 space-y-2 p-[7px] pt-0">
          {(error || account?.error) && <p role="alert" className="px-2 text-sm text-destructive-text">{error ? t(error) : account?.error}</p>}
          <div className="rounded-[calc(var(--radius-card)-0.5rem)] border border-border bg-muted p-1 focus-within:border-ring/60">
            {draft.files.length > 0 && <div className="p-1 pb-0.5"><AgentFileList files={draft.files} onRemove={removeFile} /></div>}
            <div className={cn(!hasOptions && "flex items-end")}>
            <Textarea ref={composer} aria-label={t("agent.message")} placeholder={t("agent.message")} value={draft.text}
              className="min-h-9 max-h-36 resize-none border-0 bg-transparent px-2 py-1.5 text-sm shadow-none [field-sizing:content] focus-visible:ring-0 focus-visible:ring-offset-0"
              rows={1} maxLength={8000}
              onChange={event => setDrafts(previous => ({ ...previous, [activeId]: { ...(previous[activeId] ?? EMPTY_DRAFT), text: event.target.value } }))}
              onPaste={event => {
                const files = pastedFiles(event.clipboardData);
                if (!files.length) return;
                event.preventDefault();
                attach(files);
              }}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  hide();
                }
              }} />
            <div className={cn("flex items-center gap-1", hasOptions ? "min-w-0" : "shrink-0 p-1")}>
              <input ref={filePicker} type="file" multiple hidden accept={ACCEPTED_FILES} aria-label={t("agent.attach")}
                onChange={({ currentTarget: input }) => {
                  attach(Array.from(input.files ?? []));
                  input.value = "";
                }} />
              <Button type="button" size="icon" variant="ghost" className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
                tooltip={t("agent.attach.tooltip")} aria-label={t("agent.attach")} onClick={() => filePicker.current?.click()}>
                <Paperclip />
              </Button>
              {workspace && limit && permissions && <AgentPermissionSettings limit={limit} value={permissions}
                onChange={value => { setPermissions(value); storePermissions(value); }} />}
              <AgentComposerOptions modes={!workspace} mode={mode} onMode={setMode} models={models} selected={selectedModel}
                onModel={id => { setModel(id); setEffort(""); }} effort={effort} onEffort={setEffort}
                modelsUnavailable={modelsUnavailable} />
              {pending
                ? <Button key="stop" type="button" size="icon" variant="outline" className="ml-auto size-7 shrink-0"
                  tooltip={t("agent.stop.tooltip")} aria-label={t("agent.stop")}
                  disabled={!pending.serverId || pending.stopping} onClick={() => void stop()}>
                  <Square className="size-3 fill-current" />
                </Button>
                : <Button key="send" type="submit" size="icon" className="ml-auto size-7 shrink-0 disabled:bg-transparent disabled:text-muted-foreground/70 disabled:opacity-100"
                  tooltip={t("agent.send")} aria-label={t("agent.send")}
                  disabled={!canSend || isEmptyDraft(draft)}>
                  <ArrowUp />
                </Button>}
            </div>
            </div>
          </div>
        </form>
      </div>
    </FloatingWindow>
    {toDelete && <ActionDialog open onOpenChange={open => { if (!open) setToDelete(null); }} destructive
      title={t("agent.deleteChat")} description={t("agent.deleteConfirm", { title: toDelete.title || t("agent.newChat") })}
      confirmLabel={t("action.delete")} onConfirm={remove} />}
  </>;
}
