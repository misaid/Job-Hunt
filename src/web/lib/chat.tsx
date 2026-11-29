import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, errorMessageFrom, sendJson } from './api.js';
import { authHeaders } from './token.js';
import type {
  ChatActiveRunPayload, ChatAgentEvent, ChatChangeEntry, ChatChangesPayload, ChatConnectionPayload, ChatListItem, ChatListPayload,
  ChatMessageAcceptedPayload, ChatPayload, ChatRunPayload, ChatRunState, ChatRunSummary, ChatTurn,
} from '../../shared/api-contract';

/**
 * The dashboard chat's state, shared by the Chat tab and the corner buddy. It lives in one provider above both, so a run
 * keeps streaming while the reader switches tabs or closes the popover. The OpenRouter key never reaches the browser:
 * the connection payload carries only `connected` and the last four characters.
 */

export type ChatSummary = ChatListItem;
export type StoredChat = ChatPayload;
export type AgentEvent = ChatAgentEvent;
export type { ChatChangeEntry, ChatConnectionPayload, ChatRunSummary, ChatTurn };

/** Why the last send failed, so the UI can offer the right way out. */
export type ChatErrorKind = 'settings' | 'busy' | 'other';

export interface ChatState {
  /** Null until the first answer, and when the connection could not be read (see `connectionError`). */
  connection: ChatConnectionPayload | null;
  connectionError: string | null;
  chats: ChatSummary[];
  /** The open chat as saved on the server. Null for a new, unsaved chat. */
  active: StoredChat | null;
  activeId: string | null;
  running: boolean;
  /** The chat the current run belongs to (it may not be the open one). */
  runChatId: string | null;
  /** The current run's events as they stream in; cleared once its saved turns arrive. */
  liveEvents: AgentEvent[];
  /** The message the current run answers, shown until the saved turns replace it. */
  pendingText: string | null;
  error: { message: string; kind: ChatErrorKind } | null;
  /** Pending message and follow-up approvals, from the summary the app already polls. */
  draftsWaiting: number;
  /** The change log entries for the open chat, newest first. */
  changes: ChatChangeEntry[];
  /** True when a key and a model are both set, so a message can be sent. */
  ready: boolean;
  /**
   * The chat whose run ended (answer saved, or failed) while nobody was looking at it, or null. The buddy shows a dot for
   * it; whoever shows that chat (the Chat tab, the open buddy) calls markSeen. Not kept across reloads.
   */
  unreadReplyChatId: string | null;
  markSeen(): void;
  send(text: string): Promise<void>;
  cancel(): void;
  select(id: string | null): void;
  /** Starts a fresh conversation. The chat file is created with the first message, so empty chats never pile up. */
  newChat(): Promise<void>;
  /** Renames a saved chat. Throws with the server's message when it is refused. */
  rename(id: string, title: string): Promise<void>;
  /** Deletes a saved chat (its traces too; the change log keeps its entries). Throws when refused, e.g. while it runs. */
  remove(id: string): Promise<void>;
  reload(): void;
  dismissError(): void;
}

const ChatContext = createContext<ChatState | null>(null);

export function useChat(): ChatState {
  const value = useContext(ChatContext);
  if (value === null) throw new Error('useChat must be used inside ChatProvider');
  return value;
}

/** The chat state when a provider is above, else null. For Settings, which must also render on its own. */
export function useOptionalChat(): ChatState | null {
  return useContext(ChatContext);
}

/** Reads an NDJSON body line by line: handles lines split across chunks and a last line with no newline. Bad lines are skipped. */
export async function readNdjson<T>(body: ReadableStream<Uint8Array>, onLine: (line: T) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const flush = (text: string): void => {
    const trimmed = text.trim();
    if (trimmed === '') return;
    let parsed: T;
    try {
      parsed = JSON.parse(trimmed) as T;
    } catch {
      return;
    }
    onLine(parsed);
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let cut = buffer.indexOf('\n');
    while (cut !== -1) {
      flush(buffer.slice(0, cut));
      buffer = buffer.slice(cut + 1);
      cut = buffer.indexOf('\n');
    }
  }
  buffer += decoder.decode();
  flush(buffer);
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path, { credentials: 'same-origin', headers: authHeaders() });
  const text = await res.text();
  if (!res.ok) throw Object.assign(new Error(errorMessageFrom(text, res.status)), { status: res.status });
  return JSON.parse(text) as T;
}

/** Saves a server file (a trace, the change log) through fetch, so the dashboard token rides in a header and never in a URL. */
export async function downloadFile(path: string, filename: string): Promise<void> {
  const res = await fetch(path, { credentials: 'same-origin', headers: authHeaders() });
  if (!res.ok) throw new Error(errorMessageFrom(await res.text(), res.status));
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const chatPath = (id: string): string => `/api/chat/chats/${encodeURIComponent(id)}`;
const RUN_POLL_MS = 200;

export function ChatProvider({ draftsWaiting, children }: { draftsWaiting: number; children: ReactNode }) {
  const [connection, setConnection] = useState<ChatConnectionPayload | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [active, setActive] = useState<StoredChat | null>(null);
  const [running, setRunning] = useState(false);
  const [runChatId, setRunChatId] = useState<string | null>(null);
  const [liveEvents, setLiveEvents] = useState<AgentEvent[]>([]);
  const [pendingText, setPendingText] = useState<string | null>(null);
  const [error, setError] = useState<ChatState['error']>(null);
  const [changes, setChanges] = useState<ChatChangeEntry[]>([]);
  const [unreadReplyChatId, setUnreadReplyChatId] = useState<string | null>(null);

  const activeIdRef = useRef<string | null>(null);
  const runningRef = useRef(false);
  /** The server-owned run this view is following; it survives a reload or a change of tab. */
  const runRef = useRef<{ chatId: string; runId: string } | null>(null);
  /** Only the chat-creation request is abortable; once the 202 arrives the cancel route owns stopping the run. */
  const createAbortRef = useRef<AbortController | null>(null);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollFailuresRef = useRef(0);
  /** Stop was pressed during this send; a send still creating its chat must not post the message afterwards. */
  const stopRequestedRef = useRef(false);
  /** The message POST has gone out, so the server owns the run and the cancel route is how to stop it. */
  const messagePostedRef = useRef(false);
  /** The POST may have reached the server before its 202 was read, so even an early stop must try the cancel route. */
  const messageRequestSentRef = useRef(false);
  const mounted = useRef(true);
  const stopPolling = useCallback((): void => {
    if (pollRef.current !== null) {
      clearTimeout(pollRef.current);
      pollRef.current = null;
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (pollRef.current !== null) clearTimeout(pollRef.current);
      createAbortRef.current?.abort();
    };
  }, []);

  const loadConnection = useCallback(async (): Promise<void> => {
    try {
      const payload = await getJson<ChatConnectionPayload>('/api/chat/connection');
      if (!mounted.current) return;
      setConnection(payload);
      setConnectionError(null);
    } catch (err) {
      if (!mounted.current) return;
      setConnection(null);
      setConnectionError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const loadList = useCallback(async (): Promise<void> => {
    try {
      const payload = await getJson<ChatListPayload>('/api/chat/chats');
      if (mounted.current && Array.isArray(payload.chats)) setChats(payload.chats);
    } catch {
      // The list stays as it was; the connection state already says when chat is unavailable.
    }
  }, []);

  const loadChanges = useCallback(async (id: string | null): Promise<void> => {
    if (id === null) { setChanges([]); return; }
    try {
      const payload = await getJson<ChatChangesPayload>(`/api/chat/changes?chatId=${encodeURIComponent(id)}`);
      if (mounted.current && activeIdRef.current === id && Array.isArray(payload.changes)) setChanges(payload.changes);
    } catch {
      // Run details simply lists no changes.
    }
  }, []);

  const loadChat = useCallback(async (id: string): Promise<void> => {
    try {
      const payload = await getJson<StoredChat>(chatPath(id));
      if (mounted.current && activeIdRef.current === id) setActive(payload);
    } catch (err) {
      if (!mounted.current || activeIdRef.current !== id) return;
      setError({ message: err instanceof Error ? err.message : String(err), kind: 'other' });
    }
    void loadChanges(id);
  }, [loadChanges]);

  const clearRun = useCallback((): void => {
    runningRef.current = false;
    runRef.current = null;
    messagePostedRef.current = false;
    stopPolling();
    if (!mounted.current) return;
    setRunning(false);
    setRunChatId(null);
    setLiveEvents([]);
    setPendingText(null);
  }, [stopPolling]);

  /** A terminal state is the end of the poll: read back what the server saved before dropping the live view. */
  const finishRun = useCallback(async (state: ChatRunState, chatId: string): Promise<void> => {
    stopPolling();
    if (!mounted.current) return;
    if (activeIdRef.current === chatId) await loadChat(chatId);
    void loadList();
    if (state.error !== undefined) setError({ message: state.error, kind: 'other' });
    // The views clear this themselves when the finished chat is actually being looked at.
    setUnreadReplyChatId(chatId);
    clearRun();
  }, [clearRun, loadChat, loadList, stopPolling]);

  const pollRun = useCallback(async (chatId: string, runId: string): Promise<void> => {
    pollRef.current = null;
    const stillThisRun = (): boolean => mounted.current && runRef.current?.chatId === chatId && runRef.current.runId === runId;
    if (!stillThisRun()) return;
    try {
      const res = await fetch(`${chatPath(chatId)}/runs/${encodeURIComponent(runId)}`, {
        credentials: 'same-origin', headers: authHeaders(),
      });
      if (!stillThisRun()) return;
      const text = await res.text();
      if (!stillThisRun()) return;
      if (!res.ok) {
        pollFailuresRef.current += 1;
        const detail = errorMessageFrom(text, res.status);
        if (res.status === 404 || pollFailuresRef.current >= 3) {
          clearRun();
          if (mounted.current) setError({ message: detail, kind: 'other' });
          return;
        }
      } else {
        const state = JSON.parse(text) as ChatRunPayload;
        pollFailuresRef.current = 0;
        if (state.chatId !== chatId || state.runId !== runId) return;
        setLiveEvents(Array.isArray(state.events) ? state.events : []);
        setPendingText(state.pendingText);
        if (state.status !== 'running') {
          await finishRun(state, chatId);
          return;
        }
      }
    } catch (err) {
      pollFailuresRef.current += 1;
      if (pollFailuresRef.current >= 3) {
        clearRun();
        if (mounted.current) setError({ message: err instanceof Error ? err.message : String(err), kind: 'other' });
        return;
      }
    }
    if (stillThisRun()) pollRef.current = setTimeout(() => { void pollRun(chatId, runId); }, RUN_POLL_MS);
  }, [clearRun, finishRun]);

  /** Follow a run the server already owns: our own 202, a 409 naming another chat's run, or an active run on mount. */
  const attachRun = useCallback((chatId: string, runId: string, pendingText?: string): void => {
    stopPolling();
    pollFailuresRef.current = 0;
    runRef.current = { chatId, runId };
    messagePostedRef.current = true;
    runningRef.current = true;
    setRunning(true);
    setRunChatId(chatId);
    setLiveEvents([]);
    setPendingText(pendingText ?? '');
    setError(null);
    if (activeIdRef.current !== chatId) {
      activeIdRef.current = chatId;
      setActiveId(chatId);
      setActive(null);
    }
    void loadChat(chatId);
    void pollRun(chatId, runId);
  }, [loadChat, pollRun, stopPolling]);

  useEffect(() => {
    void loadConnection();
    void loadList();
    void getJson<ChatActiveRunPayload>('/api/chat/runs/active').then(({ run }) => {
      if (run !== null && runRef.current === null && mounted.current) attachRun(run.chatId, run.runId);
    }).catch(() => undefined);
  }, [attachRun, loadConnection, loadList]);

  const select = useCallback((id: string | null): void => {
    activeIdRef.current = id;
    setActiveId(id);
    setError(null);
    setChanges([]);
    if (id === null) { setActive(null); return; }
    setActive((prev) => (prev !== null && prev.id === id ? prev : null));
    void loadChat(id);
  }, [loadChat]);

  const newChat = useCallback(async (): Promise<void> => { select(null); }, [select]);

  const rename = useCallback(async (id: string, title: string): Promise<void> => {
    const res = await fetch(chatPath(id), {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ title }),
      credentials: 'same-origin',
    });
    const text = await res.text();
    if (!res.ok) throw new Error(errorMessageFrom(text, res.status));
    const saved = JSON.parse(text) as StoredChat;
    if (!mounted.current) return;
    setChats((prev) => prev.map((c) => (c.id === id ? { ...c, title: saved.title } : c)));
    setActive((prev) => (prev !== null && prev.id === id ? { ...prev, title: saved.title } : prev));
  }, []);

  const remove = useCallback(async (id: string): Promise<void> => {
    await sendJson('DELETE', chatPath(id));
    if (!mounted.current) return;
    setChats((prev) => prev.filter((c) => c.id !== id));
    if (activeIdRef.current === id) select(null);
  }, [select]);

  const reload = useCallback((): void => {
    void loadConnection();
    void loadList();
    if (activeIdRef.current !== null) void loadChat(activeIdRef.current);
  }, [loadChat, loadConnection, loadList]);

  const send = useCallback(async (text: string): Promise<void> => {
    const message = text.trim();
    if (message === '' || runningRef.current) return;
    runningRef.current = true;
    stopRequestedRef.current = false;
    messagePostedRef.current = false;
    messageRequestSentRef.current = false;
    setRunning(true);
    setError(null);
    setLiveEvents([]);
    setPendingText(message);
    const controller = new AbortController();
    createAbortRef.current = controller;
    let chatId = activeIdRef.current;
    setRunChatId(chatId);
    try {
      if (chatId === null) {
        const created = await sendJson<StoredChat>('POST', '/api/chat/chats');
        chatId = created.id;
        // The reader may have opened another chat meanwhile; only take over the view when they have not.
        if (activeIdRef.current === null) {
          activeIdRef.current = created.id;
          setActiveId(created.id);
          setActive(created);
        }
        setRunChatId(created.id);
      }
      // Stop was pressed while the chat was being created: no run exists on the server, so do not start one.
      if (stopRequestedRef.current) return;

      messageRequestSentRef.current = true;
      const res = await fetch(`${chatPath(chatId)}/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ text: message }),
        credentials: 'same-origin',
        signal: controller.signal,
      });
      const raw = await res.text();
      let payload: unknown = null;
      try {
        payload = raw === '' ? null : JSON.parse(raw) as unknown;
      } catch {
        // The server's message below is more useful than a parse error.
      }
      const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
      const acceptedPayload = payload as Partial<ChatMessageAcceptedPayload>;
      const accepted = record(payload) && typeof acceptedPayload.chatId === 'string' && typeof acceptedPayload.runId === 'string';

      if (!res.ok) {
        // A 409 naming the run already going lets this tab follow it; an older server without that body does not.
        const busyRun = res.status === 409 && record(payload) ? payload.run : null;
        if (record(busyRun) && typeof busyRun.chatId === 'string' && typeof busyRun.runId === 'string') {
          attachRun(busyRun.chatId, busyRun.runId, message);
          return;
        }
        const kind: ChatErrorKind = res.status === 400 ? 'settings' : res.status === 409 ? 'busy' : 'other';
        if (mounted.current) setError({ message: errorMessageFrom(raw, res.status), kind });
        return;
      }
      if (!accepted) {
        if (mounted.current) setError({ message: 'The chat accepted the message but did not start a run.', kind: 'other' });
        return;
      }
      if (stopRequestedRef.current) {
        // Stop landed after the server claimed the run: cancel it there instead of following it.
        void sendJson('POST', '/api/chat/cancel').catch(() => undefined);
        return;
      }
      messagePostedRef.current = true;
      attachRun(acceptedPayload.chatId as string, acceptedPayload.runId as string, message);
    } catch (err) {
      if (!mounted.current || controller.signal.aborted) return;
      setError({ message: err instanceof ApiError ? err.message : err instanceof Error ? err.message : String(err), kind: 'other' });
    } finally {
      if (createAbortRef.current === controller) createAbortRef.current = null;
      void loadList();
      // `attachRun` owns the state from here; only clear it when no run was actually started.
      if (runRef.current === null) clearRun();
    }
  }, [attachRun, clearRun, loadList]);

  const cancel = useCallback((): void => {
    if (!runningRef.current) return;
    stopRequestedRef.current = true;
    // Before the 202 is read, abort the request we own; if it already reached the server, ask it to cancel too.
    if (!messagePostedRef.current) {
      createAbortRef.current?.abort();
      if (messageRequestSentRef.current) void sendJson('POST', '/api/chat/cancel').catch(() => undefined);
      return;
    }
    // Do not abort the message request: only this explicit stop cancels the backend run. The poll sees its saved turns.
    void sendJson('POST', '/api/chat/cancel').catch((err: unknown) => {
      if (mounted.current) setError({ message: err instanceof Error ? err.message : String(err), kind: 'other' });
    });
  }, []);

  const dismissError = useCallback((): void => setError(null), []);
  const markSeen = useCallback((): void => setUnreadReplyChatId(null), []);

  const ready = connection !== null && connection.connected && connection.model !== null;

  const value = useMemo<ChatState>(() => ({
    connection, connectionError, chats, active, activeId, running, runChatId, liveEvents, pendingText, error, draftsWaiting, changes, ready,
    unreadReplyChatId, markSeen,
    send, cancel, select, newChat, rename, remove, reload, dismissError,
  }), [connection, connectionError, chats, active, activeId, running, runChatId, liveEvents, pendingText, error, draftsWaiting, changes, ready, unreadReplyChatId, markSeen, send, cancel, select, newChat, rename, remove, reload, dismissError]);

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

// ---------------------------------------------------------------------------------------------------------
// Reading a run's events for display. Pure helpers, shared by the tab and the buddy.

/** "list_jobs" -> "List jobs". */
export function toolLabel(name: string): string {
  const words = name.replace(/[_-]+/g, ' ').trim();
  return words === '' ? 'Tool' : words.charAt(0).toUpperCase() + words.slice(1);
}

export interface RunStep {
  id: string;
  name: string;
  label: string;
  /** Null while the call is still running. */
  ok: boolean | null;
  ms: number | null;
  /** The refusal or error text on a failed call. */
  reason: string | null;
  /** What the call was asked, in a few words ("limit 5 · status applied"), for the trace row's quiet second line. */
  detail: string | null;
}

/** A tool call's arguments as one short line: the first few scalar values, keys in plain words. */
export function argsLine(args: unknown, max = 60): string | null {
  if (!isRecord(args)) return null;
  const parts: string[] = [];
  for (const [key, value] of Object.entries(args)) {
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') continue;
    const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : String(value);
    if (text === '') continue;
    parts.push(`${key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase()} ${text}`);
    if (parts.length === 3) break;
  }
  if (parts.length === 0) return null;
  const line = parts.join(' · ');
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** Each tool call with its result, in call order. */
export function runSteps(events: readonly AgentEvent[]): RunStep[] {
  const steps: RunStep[] = [];
  const byId = new Map<string, RunStep>();
  for (const e of events) {
    if (e.type === 'tool_call') {
      const step: RunStep = { id: e.id, name: e.name, label: toolLabel(e.name), ok: null, ms: null, reason: null, detail: argsLine(e.args) };
      steps.push(step);
      byId.set(e.id, step);
    } else if (e.type === 'tool_result') {
      let step = byId.get(e.id);
      if (step === undefined) {
        step = { id: e.id, name: e.name, label: toolLabel(e.name), ok: null, ms: null, reason: null, detail: null };
        steps.push(step);
        byId.set(e.id, step);
      }
      step.ok = e.ok;
      step.ms = e.ms;
      step.reason = e.ok ? null : e.text;
    }
  }
  return steps;
}

export function modelSteps(events: readonly AgentEvent[]): number {
  return events.reduce((max, e) => (e.type === 'step' ? Math.max(max, e.n) : max), 0);
}

export function finishOf(events: readonly AgentEvent[]): ChatRunSummary | null {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const e = events[i]!;
    if (e.type === 'finish') return e.summary;
  }
  return null;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export interface DraftView {
  key: string;
  approvalId: string | null;
  personId: string | null;
  name: string;
  text: string;
  followUp: boolean;
}

const PREVIEW = /^Message (.+?) \(\d+ chars\):\n\n([\s\S]*)$/;
const DRAFT_TOOLS = new Set(['prepare_message', 'prepare_follow_up']);

/** The drafts a run saved: every successful prepare_message or prepare_follow_up. Nothing here was sent. */
export function draftsFrom(events: readonly AgentEvent[]): DraftView[] {
  const args = new Map<string, unknown>();
  const out: DraftView[] = [];
  for (const e of events) {
    if (e.type === 'tool_call') args.set(e.id, e.args);
    if (e.type !== 'tool_result' || !e.ok || !DRAFT_TOOLS.has(e.name)) continue;
    const input = args.get(e.id);
    const result = parseJson(e.text);
    const preview = isRecord(result) && typeof result.preview === 'string' ? PREVIEW.exec(result.preview) : null;
    const personId = isRecord(input) && typeof input.personId === 'string' ? input.personId : null;
    const argText = isRecord(input) && typeof input.text === 'string' ? input.text : '';
    out.push({
      key: e.id,
      approvalId: isRecord(result) && typeof result.approvalId === 'string' ? result.approvalId : null,
      personId,
      name: preview?.[1] ?? 'This person',
      text: preview?.[2] ?? argText,
      followUp: e.name === 'prepare_follow_up',
    });
  }
  return out;
}

export interface JobView {
  key: string;
  id: string | null;
  title: string;
  company: string;
  location: string;
  fit: number | null;
}

const JOB_TOOLS = new Set(['list_jobs', 'search_jobs', 'get_job']);

function jobOf(value: unknown): JobView | null {
  if (!isRecord(value)) return null;
  const job = isRecord(value.job) ? value.job : value;
  if (typeof job.title !== 'string' || typeof job.company !== 'string') return null;
  const rawFit = value.fit ?? job.fit;
  const fit = typeof rawFit === 'number' ? rawFit : isRecord(rawFit) && typeof rawFit.total === 'number' ? rawFit.total : null;
  const id = typeof job.id === 'string' ? job.id : null;
  return {
    key: id ?? `${job.company}-${job.title}`,
    id,
    title: job.title,
    company: job.company,
    location: typeof job.location === 'string' ? job.location : '',
    fit: fit === null ? null : Math.round(fit),
  };
}

/** The jobs from the run's last job lookup (list_jobs, search_jobs or get_job), for the rows under the answer. */
export function jobsFrom(events: readonly AgentEvent[]): JobView[] {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const e = events[i]!;
    if (e.type !== 'tool_result' || !e.ok || !JOB_TOOLS.has(e.name)) continue;
    const parsed = parseJson(e.text);
    const list = Array.isArray(parsed) ? parsed : isRecord(parsed) && Array.isArray(parsed.jobs) ? parsed.jobs : [parsed];
    const jobs = list.map(jobOf).filter((j): j is JobView => j !== null);
    if (jobs.length > 0) return jobs;
  }
  return [];
}

/** One plain line for a run that did not finish normally; null when it did. */
export function stopNote(summary: ChatRunSummary | null | undefined, connection: ChatConnectionPayload | null): string | null {
  if (summary === null || summary === undefined) return null;
  switch (summary.stop) {
    case 'done': return null;
    case 'cancelled': return 'You stopped this run. The work done so far is kept.';
    case 'max_steps': return `Stopped at the step limit${connection === null ? '' : ` (${connection.maxSteps})`}. Raise it in Settings or ask a narrower question.`;
    case 'max_spend': return `Stopped at the spend limit${connection === null ? '' : ` ($${connection.maxSpendUsd.toFixed(2)})`}. Raise it in Settings to go further.`;
    case 'model_error': return `${summary.error ?? 'The model call failed.'} Retry, or pick another model in Settings.`;
    default: return null;
  }
}

export type RecencyLabel = 'Today' | 'Yesterday' | 'Previous 7 days' | 'Older';

/**
 * Chats grouped by their last update, in the reader's time zone, the way claude.ai and ChatGPT group theirs: Today,
 * Yesterday, Previous 7 days, Older. Shared by the Chat tab's list and the buddy's recent-chats menu. Empty groups are left out.
 */
export function groupByRecency(chats: readonly ChatSummary[], now: Date): { label: RecencyLabel; chats: ChatSummary[] }[] {
  const startOf = (d: Date): number => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const today = startOf(now);
  const DAY = 86_400_000;
  const labelOf = (c: ChatSummary): RecencyLabel => {
    const d = new Date(c.updatedAt);
    if (Number.isNaN(d.getTime())) return 'Older';
    const day = startOf(d);
    // Calendar days, so a DST change never moves a chat across a boundary.
    const ago = Math.round((today - day) / DAY);
    if (ago <= 0) return 'Today';
    if (ago === 1) return 'Yesterday';
    if (ago <= 7) return 'Previous 7 days';
    return 'Older';
  };
  const order: RecencyLabel[] = ['Today', 'Yesterday', 'Previous 7 days', 'Older'];
  return order.map((label) => ({ label, chats: chats.filter((c) => labelOf(c) === label) })).filter((group) => group.chats.length > 0);
}

/** The open chat's name for headers: its saved title, the list's while it loads, or "New chat" before the first message. */
export function chatTitleOf(state: Pick<ChatState, 'activeId' | 'active' | 'chats'>): string {
  if (state.activeId === null) return 'New chat';
  if (state.active !== null && state.active.id === state.activeId) return state.active.title;
  return state.chats.find((c) => c.id === state.activeId)?.title ?? 'Loading chat';
}

/** "anthropic/claude-sonnet-5.5" -> "Claude Sonnet 5.5". */
export function modelLabel(id: string | null): string {
  if (id === null || id === '') return 'No model';
  const last = id.split('/').pop() ?? id;
  return last.split(/[-_]/).filter(Boolean).map((w) => (/^\d/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
}

export function formatMs(ms: number | null): string {
  if (ms === null) return '';
  return ms < 100 ? '0s' : `${(ms / 1000).toFixed(1)}s`;
}
