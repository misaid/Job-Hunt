import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../../errors.js';
import type { ChatRunState } from '../../shared/api-contract.js';
import type { AgentEvent, RunSummary, TraceSink } from './loop.js';
import type { ChatMessage } from './openrouter.js';

/**
 * Chat storage for the dashboard agent. One JSON file per chat at `<dataDir>/chats/<chatId>.json` and one
 * JSONL trace per run at `<dataDir>/chats/traces/<chatId>/<runId>.jsonl` (files 0600, dirs 0700). The
 * permanent change log (`chat-changes.log`) lives beside them and is never touched here.
 *
 * Every function is synchronous, so two calls in this process cannot interleave a read-modify-write on one
 * chat file. Writes go to a temp file and are renamed into place, so a crash never leaves half a chat.
 * Ids that come from outside are checked against the generated shape before they touch a path.
 */
export interface StoredTurn {
  id: string;
  at: string;
  role: 'user' | 'assistant';
  text: string;
  events: AgentEvent[];
  run?: RunSummary;
  /** The complete, valid slice of the model conversation this turn added (tool calls with their results). */
  modelMessages: ChatMessage[];
}

export interface StoredChat {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  turns: StoredTurn[];
}

export interface ChatSummary {
  id: string;
  title: string;
  updatedAt: string;
  preview: string;
  unreadable?: true;
}

const CHAT_ID = /^c_[0-9a-f]{16}$/;
const RUN_ID = /^r_[0-9a-f]{16}$/;
const CHAT_FILE = /^(c_[0-9a-f]{16})\.json$/;
const TRACE_FILE = /^r_[0-9a-f]{16}\.jsonl$/;
const STATE_SUFFIX = '.state.json';
const STATE_FILE = /^r_[0-9a-f]{16}\.state\.json$/;
const DEFAULT_TITLE = 'New chat';
const TITLE_MAX = 60;
const PREVIEW_MAX = 100;

export function newChatId(): string {
  return `c_${crypto.randomBytes(8).toString('hex')}`;
}

export function newRunId(): string {
  return `r_${crypto.randomBytes(8).toString('hex')}`;
}

export function isChatId(id: unknown): id is string {
  return typeof id === 'string' && CHAT_ID.test(id);
}

export function isRunId(id: unknown): id is string {
  return typeof id === 'string' && RUN_ID.test(id);
}

function invalid(message: string, remedy: string): AppError {
  return new AppError('INVALID_INPUT', message, remedy);
}

function requireChatId(id: string): void {
  if (!isChatId(id)) throw invalid('That is not a chat id.', 'Use an id the dashboard gave you.');
}

function requireRunId(id: string): void {
  if (!isRunId(id)) throw invalid('That is not a run id.', 'Use an id the dashboard gave you.');
}

function chatsDir(dataDir: string): string {
  return path.join(dataDir, 'chats');
}

function chatPath(dataDir: string, id: string): string {
  return path.join(chatsDir(dataDir), `${id}.json`);
}

function tracesDir(dataDir: string): string {
  return path.join(chatsDir(dataDir), 'traces');
}

function chatTracesDir(dataDir: string, chatId: string): string {
  return path.join(tracesDir(dataDir), chatId);
}

/** Creates the directory and any missing parents at 0700; an existing directory keeps its mode. */
function ensureDir(dir: string): void {
  const missing: string[] = [];
  for (let d = dir; !fs.existsSync(d); d = path.dirname(d)) missing.push(d);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const d of missing) fs.chmodSync(d, 0o700);
}

/** Write beside the file and rename, so a crash never leaves a half-written file. */
function writeAtomic(file: string, content: string): void {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, content, { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

function saveChat(dataDir: string, chat: StoredChat): void {
  writeAtomic(chatPath(dataDir, chat.id), `${JSON.stringify(chat, null, 2)}\n`);
}

function isStoredChat(value: unknown, id: string): value is StoredChat {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const c = value as Record<string, unknown>;
  return (
    c.id === id &&
    typeof c.title === 'string' &&
    typeof c.createdAt === 'string' &&
    typeof c.updatedAt === 'string' &&
    Array.isArray(c.turns) &&
    c.turns.every(
      (t) =>
        typeof t === 'object' &&
        t !== null &&
        typeof (t as StoredTurn).text === 'string' &&
        ((t as StoredTurn).role === 'user' || (t as StoredTurn).role === 'assistant') &&
        Array.isArray((t as StoredTurn).modelMessages),
    )
  );
}

/** Whitespace collapsed, cut to `max` characters (not splitting a surrogate pair). */
function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return Array.from(flat).slice(0, max).join('').trimEnd();
}

export function titleFrom(firstUserText: string): string {
  const title = clip(firstUserText, TITLE_MAX);
  return title === '' ? DEFAULT_TITLE : title;
}

export function createChat(dataDir: string, now: Date): StoredChat {
  const stamp = now.toISOString();
  const chat: StoredChat = { id: newChatId(), title: DEFAULT_TITLE, createdAt: stamp, updatedAt: stamp, turns: [] };
  saveChat(dataDir, chat);
  return chat;
}

/** Null for a missing, unreadable or malformed chat, and for an id that is not a chat id. */
export function getChat(dataDir: string, id: string): StoredChat | null {
  if (!isChatId(id)) return null;
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(chatPath(dataDir, id), 'utf8'));
    return isStoredChat(parsed, id) ? parsed : null;
  } catch {
    return null;
  }
}

function loadOrThrow(dataDir: string, id: string): StoredChat {
  requireChatId(id);
  const chat = getChat(dataDir, id);
  if (!chat) throw new AppError('NOT_FOUND', 'That chat does not exist or cannot be read.', 'Pick a chat from the list, or start a new one.');
  return chat;
}

function previewOf(chat: StoredChat): string {
  for (const role of ['assistant', 'user'] as const) {
    for (let i = chat.turns.length - 1; i >= 0; i--) {
      const turn = chat.turns[i]!;
      if (turn.role === role) return clip(turn.text, PREVIEW_MAX);
    }
  }
  return '';
}

export function listChats(dataDir: string): ChatSummary[] {
  let names: string[];
  try {
    names = fs.readdirSync(chatsDir(dataDir));
  } catch {
    return [];
  }
  const out: ChatSummary[] = [];
  for (const name of names) {
    const match = CHAT_FILE.exec(name);
    if (!match) continue;
    const id = match[1]!;
    const chat = getChat(dataDir, id);
    if (chat) {
      out.push({ id, title: chat.title, updatedAt: chat.updatedAt, preview: previewOf(chat) });
      continue;
    }
    let updatedAt = new Date(0).toISOString();
    try {
      updatedAt = fs.statSync(chatPath(dataDir, id)).mtime.toISOString();
    } catch {
      // The file vanished between readdir and stat; it still shows as unreadable.
    }
    out.push({ id, title: 'Unreadable chat', updatedAt, preview: '', unreadable: true });
  }
  return out.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

export function appendTurns(dataDir: string, id: string, turns: StoredTurn[], now: Date): StoredChat {
  const chat = loadOrThrow(dataDir, id);
  const first = chat.turns.length === 0 && chat.title === DEFAULT_TITLE ? turns.find((t) => t.role === 'user') : undefined;
  const next: StoredChat = {
    ...chat,
    title: first ? titleFrom(first.text) : chat.title,
    updatedAt: now.toISOString(),
    turns: [...chat.turns, ...turns],
  };
  saveChat(dataDir, next);
  return next;
}

export function renameChat(dataDir: string, id: string, title: string, now: Date = new Date()): StoredChat {
  const chat = loadOrThrow(dataDir, id);
  const clean = titleFrom(title);
  const next: StoredChat = { ...chat, title: clean, updatedAt: now.toISOString() };
  saveChat(dataDir, next);
  return next;
}

/** Removes the chat file and that chat's traces. The change log is never touched. A missing chat is fine. */
export function deleteChat(dataDir: string, id: string): void {
  requireChatId(id);
  fs.rmSync(chatPath(dataDir, id), { force: true });
  fs.rmSync(chatTracesDir(dataDir, id), { recursive: true, force: true });
}

/**
 * The model conversation for the next request: the model messages of the last `maxTurns` stored turns.
 * Whole turns drop from the front only (they stay on disk), so a tool-call turn is never split.
 */
export function historyFor(chat: StoredChat, maxTurns = 20): ChatMessage[] {
  const kept = chat.turns.slice(Math.max(0, chat.turns.length - Math.max(0, maxTurns)));
  const messages = kept.flatMap((t) => t.modelMessages);
  // Turns are complete units, so this only trims malformed data: a tool message with no call before it.
  let start = 0;
  while (start < messages.length && messages[start]!.role === 'tool') start++;
  return messages.slice(start);
}

/** Appends one JSON line per event. A failing write is dropped; tracing never breaks a run. */
export function traceSink(dataDir: string, chatId: string, runId: string): TraceSink & { path: string } {
  requireChatId(chatId);
  requireRunId(runId);
  const dir = chatTracesDir(dataDir, chatId);
  const file = path.join(dir, `${runId}.jsonl`);
  return {
    path: file,
    write(event: Record<string, unknown>): void {
      try {
        ensureDir(dir);
        fs.appendFileSync(file, `${JSON.stringify(event)}\n`, { mode: 0o600 });
      } catch {
        // Dropped on purpose.
      }
    },
  };
}

/** The trace file for a run, or null when it does not exist or an id is not the generated shape. */
export function traceFile(dataDir: string, chatId: string, runId: string): string | null {
  if (!isChatId(chatId) || !isRunId(runId)) return null;
  const file = path.join(chatTracesDir(dataDir, chatId), `${runId}.jsonl`);
  try {
    return fs.statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

/** The atomic file holding a run's pollable state, beside its full trace. */
export function runStatePath(dataDir: string, chatId: string, runId: string): string {
  requireChatId(chatId);
  requireRunId(runId);
  return path.join(chatTracesDir(dataDir, chatId), `${runId}${STATE_SUFFIX}`);
}

function isChatRunState(value: unknown, chatId: string, runId: string): value is ChatRunState {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const s = value as Record<string, unknown>;
  return (
    s.chatId === chatId &&
    s.runId === runId &&
    (s.status === 'running' || s.status === 'finished' || s.status === 'interrupted') &&
    typeof s.startedAt === 'string' &&
    (s.endedAt === null || typeof s.endedAt === 'string') &&
    typeof s.pendingText === 'string' &&
    Array.isArray(s.events)
  );
}

export function saveRunState(dataDir: string, state: ChatRunState): void {
  requireChatId(state.chatId);
  requireRunId(state.runId);
  writeAtomic(runStatePath(dataDir, state.chatId, state.runId), `${JSON.stringify(state, null, 2)}\n`);
}

/** Null for invalid ids, missing/unreadable state, or a file with the wrong shape. */
export function getRunState(dataDir: string, chatId: string, runId: string): ChatRunState | null {
  if (!isChatId(chatId) || !isRunId(runId)) return null;
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(runStatePath(dataDir, chatId, runId), 'utf8'));
    return isChatRunState(parsed, chatId, runId) ? parsed : null;
  } catch {
    return null;
  }
}

/** Every valid running state on disk, across all chats. */
export function listRunningRunStates(dataDir: string): ChatRunState[] {
  const out: ChatRunState[] = [];
  let chatDirs: string[];
  try {
    chatDirs = fs.readdirSync(tracesDir(dataDir)).filter(isChatId);
  } catch {
    return out;
  }
  for (const chatId of chatDirs) {
    let names: string[];
    try {
      names = fs.readdirSync(path.join(tracesDir(dataDir), chatId));
    } catch {
      continue;
    }
    for (const name of names) {
      const match = STATE_FILE.exec(name);
      if (!match) continue;
      const runId = name.slice(0, -STATE_SUFFIX.length);
      const state = getRunState(dataDir, chatId, runId);
      if (state?.status === 'running') out.push(state);
    }
  }
  return out;
}

/** A restarted process has no in-flight runs: mark every stored running state interrupted. */
export function interruptStaleRunStates(dataDir: string, now: Date): number {
  const states = listRunningRunStates(dataDir);
  const endedAt = now.toISOString();
  for (const state of states) {
    saveRunState(dataDir, {
      ...state,
      status: 'interrupted',
      endedAt,
      error: 'The chat service restarted before this run finished.',
    });
  }
  return states.length;
}

/** Keeps the newest `keep` run-state files across all chats (by mtime), removes the rest. */
export function pruneRunStates(dataDir: string, keep = 50): void {
  const files: { file: string; mtime: number }[] = [];
  let chatDirs: string[];
  try {
    chatDirs = fs.readdirSync(tracesDir(dataDir)).filter(isChatId);
  } catch {
    return;
  }
  for (const chatId of chatDirs) {
    const dir = path.join(tracesDir(dataDir), chatId);
    try {
      for (const name of fs.readdirSync(dir)) {
        if (!STATE_FILE.test(name)) continue;
        const file = path.join(dir, name);
        files.push({ file, mtime: fs.statSync(file).mtimeMs });
      }
    } catch {
      // Not a directory or unreadable: leave it alone.
    }
  }
  files.sort((a, b) => b.mtime - a.mtime || (a.file < b.file ? 1 : -1));
  for (const { file } of files.slice(Math.max(0, keep))) fs.rmSync(file, { force: true });
}

/** Keeps the newest `keep` trace files across all chats (by mtime), removes the rest and any empty chat trace dirs. */
export function pruneTraces(dataDir: string, keep = 50): void {
  const root = tracesDir(dataDir);
  let chatDirs: string[];
  try {
    chatDirs = fs.readdirSync(root).filter(isChatId);
  } catch {
    return;
  }
  const files: { file: string; mtime: number }[] = [];
  for (const chatId of chatDirs) {
    const dir = path.join(root, chatId);
    try {
      for (const name of fs.readdirSync(dir)) {
        if (!TRACE_FILE.test(name)) continue;
        const file = path.join(dir, name);
        files.push({ file, mtime: fs.statSync(file).mtimeMs });
      }
    } catch {
      // Not a directory or unreadable: leave it alone.
    }
  }
  files.sort((a, b) => b.mtime - a.mtime || (a.file < b.file ? 1 : -1));
  for (const { file } of files.slice(Math.max(0, keep))) fs.rmSync(file, { force: true });
  for (const chatId of chatDirs) {
    try {
      fs.rmdirSync(path.join(root, chatId)); // only succeeds when empty
    } catch {
      // Not empty, or not a directory.
    }
  }
}
