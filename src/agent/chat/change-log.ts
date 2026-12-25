import fs from 'node:fs';
import { PRIVATE_PROFILE_KEYS } from '../../apply/private-keys.js';
import path from 'node:path';
import type { StateDoc } from '../../store/state.js';
import type { JobStatus } from '../../types.js';
import type { ToolKind } from '../../http/agent-policy.js';
import { redact } from './config.js';
import { isRecord } from '../../util.js';

/**
 * The permanent audit trail of everything the dashboard chat model does to stored data.
 * `<dataDir>/chat-changes.log` is append-only JSON lines: it is never pruned, rotated or
 * deleted by this code. A logged call writes a `start` line before the tool runs and an
 * `end` line after; if the `start` write throws, the caller must not run the tool, so
 * "no entry, no change" holds. A refused call writes a single `end` line (no start).
 */
export interface FieldChange {
  /** Dotted path such as `jobs.<id>.status`; a whole added or removed record is `jobs.<id>`. */
  path: string;
  before: unknown;
  after: unknown;
}

export interface ChangeEntry {
  callId: string;
  phase: 'start' | 'end';
  at: string;
  chatId: string;
  runId: string;
  model: string;
  tool: string;
  /** `denied` and `unknown` mark a call the agent may not make, or a name the policy does not classify; a refused call gets one `refused` end line. */
  kind: Exclude<ToolKind, 'read'> | 'unknown';
  args: unknown;
  outcome?: 'ok' | 'error' | 'refused';
  reason?: string;
  summary?: string;
  changes?: FieldChange[];
}

const LOG_NAME = 'chat-changes.log';

function logPath(dataDir: string): string {
  return path.join(dataDir, LOG_NAME);
}

const PRIVATE_KEYS: readonly string[] = PRIVATE_PROFILE_KEYS;
const PRIVATE_PATH = new RegExp(`^applyProfiles\\.[^.]+\\.(${PRIVATE_PROFILE_KEYS.join('|')})$`);

const WHOLE_PROFILE_PATH = /^applyProfiles\.[^.]+$/;

function hideInRecord(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, PRIVATE_KEYS.includes(key) ? '[private]' : item]));
}

/** Identity and status answers saved in the Apply Profile never reach the log, as arguments or as before/after values. */
function hidePrivateAnswers(entry: ChangeEntry): ChangeEntry {
  const out: ChangeEntry = { ...entry };
  if (typeof entry.args === 'object' && entry.args !== null && !Array.isArray(entry.args)) {
    out.args = Object.fromEntries(Object.entries(entry.args).map(([key, value]) => [key, PRIVATE_KEYS.includes(key) ? '[private]' : value]));
  }
  if (entry.changes) {
    out.changes = entry.changes.map((c) => {
      if (PRIVATE_PATH.test(c.path)) return { ...c, before: c.before === undefined ? undefined : '[private]', after: c.after === undefined ? undefined : '[private]' };
      if (WHOLE_PROFILE_PATH.test(c.path)) return { ...c, before: hideInRecord(c.before), after: hideInRecord(c.after) };
      return c;
    });
  }
  return out;
}

function scrub(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === 'string') return secrets.reduce((text, secret) => redact(text, secret), value);
  if (Array.isArray(value)) return value.map((item) => scrub(item, secrets));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [secrets.reduce((text, secret) => redact(text, secret), key), scrub(item, secrets)]),
    );
  }
  return value;
}

/**
 * Appends one line. Throws on any failure (fail closed): the caller must stop the tool call
 * the entry describes. Every secret is replaced with `[key]` before anything is written, so
 * no caller can forget to scrub.
 */
export function appendChange(dataDir: string, entry: ChangeEntry, secrets: string[] = []): void {
  // Round-trip through JSON first: it throws on circular or BigInt input and drops undefined.
  const plain: unknown = hidePrivateAnswers(JSON.parse(JSON.stringify(entry)) as ChangeEntry);
  const active = secrets.filter((secret) => secret !== '').sort((a, b) => b.length - a.length);
  const line = JSON.stringify(active.length > 0 ? scrub(plain, active) : plain);

  // chmod only a directory we created; never loosen or tighten an existing one.
  const created = fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  if (created) fs.chmodSync(dataDir, 0o700);

  const fd = fs.openSync(logPath(dataDir), 'a+', 0o600);
  try {
    fs.fchmodSync(fd, 0o600);
    // A crash can leave a torn last line with no newline; start a fresh line so this entry stays readable.
    const size = fs.fstatSync(fd).size;
    let prefix = '';
    if (size > 0) {
      const last = Buffer.alloc(1);
      fs.readSync(fd, last, 0, 1, size - 1);
      if (last[0] !== 0x0a) prefix = '\n';
    }
    fs.writeSync(fd, `${prefix}${line}\n`);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function parseLine(text: string): ChangeEntry | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const raw = parsed as Record<string, unknown>;
    if (typeof raw.callId !== 'string' || typeof raw.at !== 'string' || typeof raw.chatId !== 'string') return null;
    if (raw.phase !== 'start' && raw.phase !== 'end') return null;
    return parsed as ChangeEntry;
  } catch {
    return null;
  }
}

/**
 * Newest first, one merged entry per callId: the start line supplies the base and the end
 * line adds the outcome, summary and changes. A start with no end stays listed (the tool
 * may have run). Torn or unparsable lines are skipped.
 */
export function readChanges(dataDir: string, opts: { chatId?: string; limit?: number } = {}): ChangeEntry[] {
  let raw: string;
  try {
    raw = fs.readFileSync(logPath(dataDir), 'utf8');
  } catch (err) {
    // Only a missing log means "no changes yet"; any other read failure must not look like an empty trail.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
  const calls = new Map<string, { merged: ChangeEntry; order: number }>();
  let order = 0;
  for (const text of raw.split('\n')) {
    if (text.trim() === '') continue;
    const line = parseLine(text);
    if (!line) continue;
    order += 1;
    const existing = calls.get(line.callId);
    if (!existing) {
      calls.set(line.callId, { merged: { ...line }, order });
      continue;
    }
    const start = line.phase === 'start' ? line : existing.merged;
    const end = line.phase === 'end' ? line : existing.merged;
    existing.merged = { ...start, ...end, at: start.at, args: start.args ?? end.args, phase: end.phase };
    existing.order = order;
  }
  let out = [...calls.values()]
    .sort((a, b) => (a.merged.at < b.merged.at ? 1 : a.merged.at > b.merged.at ? -1 : b.order - a.order))
    .map((call) => call.merged);
  if (opts.chatId !== undefined) out = out.filter((e) => e.chatId === opts.chatId);
  if (opts.limit !== undefined) out = out.slice(0, Math.max(0, opts.limit));
  return out;
}

function isEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every(
    (key) => Object.hasOwn(b, key) && isEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
  );
}

/**
 * The log is never pruned, so one value may not grow it without bound (a whole added record, a
 * job's `history`, a person's saved thread). A before/after value whose JSON exceeds this is
 * stored as `{ truncated: true, bytes }`: the path still says what changed, and the exact
 * content stays in the state file. Scalars such as `status` are far below the cap.
 */
export const MAX_LOGGED_VALUE_BYTES = 2048;

function bound(value: unknown): unknown {
  const json = JSON.stringify(value);
  if (json === undefined) return value;
  const bytes = Buffer.byteLength(json);
  return bytes > MAX_LOGGED_VALUE_BYTES ? { truncated: true, bytes } : value;
}

function change(path: string, before: unknown, after: unknown): FieldChange {
  return { path, before: bound(before), after: bound(after) };
}

/** Field-level diff of two plain objects; a changed field is reported whole, not recursed into. */
function diffFields(prefix: string, before: Record<string, unknown>, after: Record<string, unknown>, out: FieldChange[]): void {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of keys) {
    const a = before[key];
    const b = after[key];
    if (!isEqual(a, b)) out.push(change(`${prefix}.${key}`, a, b));
  }
}

/** The stable key of a stored record: its id, or campaign and person for a target. */
function recordKey(record: unknown, index: number): string {
  if (isRecord(record)) {
    if (typeof record.id === 'string') return record.id;
    if (typeof record.campaignId === 'string' && typeof record.personId === 'string') return `${record.campaignId}:${record.personId}`;
  }
  return `#${index}`;
}

const COLLECTIONS = [
  'campaigns', 'jobs', 'people', 'targets', 'interactions', 'approvals', 'variants', 'media',
  'scheduledTasks', 'taskRuns', 'notifications', 'draftContexts',
  'applyProfiles', 'applyApplications', 'applyDraftRequests',
] as const;

/** Every stored difference between two states, as `collection.<key>.<field>` paths. */
export function diffState(before: StateDoc, after: StateDoc): FieldChange[] {
  const out: FieldChange[] = [];

  for (const name of COLLECTIONS) {
    const beforeList: unknown[] = before[name] ?? [];
    const afterList: unknown[] = after[name] ?? [];
    const beforeByKey = new Map(beforeList.map((record, i) => [recordKey(record, i), record] as const));
    const afterByKey = new Map(afterList.map((record, i) => [recordKey(record, i), record] as const));
    for (const [key, was] of beforeByKey) {
      const now = afterByKey.get(key);
      if (!afterByKey.has(key)) out.push(change(`${name}.${key}`, was, undefined));
      else if (isRecord(was) && isRecord(now)) diffFields(`${name}.${key}`, was, now, out);
      else if (!isEqual(was, now)) out.push(change(`${name}.${key}`, was, now));
    }
    for (const [key, now] of afterByKey) {
      if (!beforeByKey.has(key)) out.push(change(`${name}.${key}`, undefined, now));
    }
  }

  for (const name of ['profile', 'settings'] as const) {
    const was: unknown = before[name];
    const now: unknown = after[name];
    if (isRecord(was) && isRecord(now)) diffFields(name, was, now, out);
    else if (!isEqual(was, now)) out.push(change(name, was, now));
  }
  return out;
}

const STATUS_LABELS: Record<JobStatus, string> = {
  new: 'New',
  campaign_started: 'Campaign started',
  applied: 'Applied',
  phone_screen: 'Phone screen',
  onsite: 'Onsite',
  offer: 'Offer',
  rejected: 'Rejected',
  skipped: 'Skipped',
};

function statusLabel(value: unknown): string {
  return typeof value === 'string' && Object.hasOwn(STATUS_LABELS, value) ? STATUS_LABELS[value as JobStatus] : String(value);
}

/**
 * One plain-English line for the log. Job status moves read "Moved <company> from <old> to
 * <new>"; the company comes from `state` (the state after the call) when given, else the job id.
 * Anything else falls back to the tool name and how many fields changed.
 */
export function summarize(tool: string, _args: unknown, _resultText: string, changes: FieldChange[], state?: StateDoc): string {
  if (tool === 'set_job_status' || tool === 'restore_job') {
    // A real status move also changes history, previousStatus, notes or an archived campaign, so find the status change among all of them.
    const moves = changes.flatMap((c) => {
      const match = /^jobs\.([^.]+)\.status$/.exec(c.path);
      if (!match) return [];
      const company = state?.jobs.find((job) => job.id === match[1])?.company;
      return [`Moved ${company ?? `job ${match[1]}`} from ${statusLabel(c.before)} to ${statusLabel(c.after)}`];
    });
    if (moves.length > 0) return moves.join('; ');
  }
  if (changes.length === 0) return `${tool} made no stored changes`;
  return `${tool} changed ${changes.length} ${changes.length === 1 ? 'field' : 'fields'}`;
}
