import fs from 'node:fs';
import path from 'node:path';

/**
 * Metadata-only usage log. Events carry sizes, counts, durations, outcomes and ids, never tool arguments,
 * tool results, message or draft text, names, profile data or the dashboard token.
 */
type Base = { at: string; outcome: 'ok' | 'error' | 'timeout' };

export type UsageEvent =
  | (Base & {
      kind: 'mcp_tool';
      tool: string;
      argBytes: number;
      resultBytes: number;
      sentTokensEst: number;
      returnedTokensEst: number;
      durationMs: number;
      errorCode?: string;
      client?: string;
    })
  | (Base & {
      kind: 'claude_cli';
      purpose: 'reply_draft' | 'follow_up_draft' | 'personalize' | 'scheduled_draft' | 'humanize';
      model: string;
      inputTokens: number;
      outputTokens: number;
      cacheCreationTokens: number;
      cacheReadTokens: number;
      costUsd: number | null;
      durationMs: number;
      apiDurationMs: number;
      attempt: number;
      personId?: string;
      campaignId?: string;
    })
  | (Base & { kind: 'browser_action'; label: string; priority: string; waitedMs: number; heldMs: number })
  | (Base & { kind: 'dashboard_action'; action: string; status: number; durationMs: number; variantId?: string })
  | (Base & { kind: 'session'; client?: string; toolCount: number; definitionsTokensEst: number });

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** What callers pass: any event kind, with `at` optional (defaults to now). */
export type UsageEventInput = DistributiveOmit<UsageEvent, 'at'> & { at?: string };

const FILE = 'usage.log';
const DEFAULT_MAX_AGE_DAYS = 90;
const DEFAULT_MAX_BYTES = 5_000_000;

/** A rough token count: one token per four characters, rounded up. */
export function estimateTokens(chars: number): number {
  return chars > 0 ? Math.ceil(chars / 4) : 0;
}

/** How many writes go by between size checks. Prune at start-up alone lets a long-running service grow the log without bound. */
const PRUNE_CHECK_EVERY = 100;
/** Writes this process made per data dir since its last size check. */
const writesSinceCheck = new Map<string, number>();

/**
 * Appends one JSON line to <dataDir>/usage.log (0600, dir 0700). Every 100th write in this process checks the file's
 * size and prunes it once it passes `maxBytes` (default 5,000,000). Never throws: usage tracking must not break a call.
 */
export function recordUsage(dataDir: string, event: UsageEventInput, opts: { maxBytes?: number } = {}): void {
  try {
    if (typeof dataDir !== 'string' || dataDir.length === 0) return;
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const file = path.join(dataDir, FILE);
    const line = JSON.stringify({ ...event, at: event.at ?? new Date().toISOString() });
    fs.appendFileSync(file, `${line}\n`, { mode: 0o600 });
    fs.chmodSync(file, 0o600);
    const writes = (writesSinceCheck.get(dataDir) ?? 0) + 1;
    if (writes < PRUNE_CHECK_EVERY) {
      writesSinceCheck.set(dataDir, writes);
    } else {
      writesSinceCheck.set(dataDir, 0);
      const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
      if (fs.statSync(file).size > maxBytes) pruneUsage(dataDir, new Date(), { maxBytes });
    }
  } catch (err) {
    console.error(`usage log write failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function parseLine(line: string): UsageEvent | null {
  try {
    const value = JSON.parse(line) as Partial<UsageEvent> | null;
    if (!value || typeof value !== 'object' || typeof value.at !== 'string' || typeof value.kind !== 'string') return null;
    return value as UsageEvent;
  } catch {
    return null;
  }
}

/** The parsed log per data dir, with the size and mtime it was read at. A change to either (an append here or from another process, a prune) means a re-read. */
const parsedCache = new Map<string, { size: number; mtimeMs: number; events: { event: UsageEvent; at: number }[] }>();

/** Every event in the file, parsed once per change of the file. Throws when the file is missing or unreadable. */
function parsedEvents(dataDir: string): { event: UsageEvent; at: number }[] {
  const file = path.join(dataDir, FILE);
  const stat = fs.statSync(file);
  const cached = parsedCache.get(dataDir);
  if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached.events;
  const events: { event: UsageEvent; at: number }[] = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (line.length === 0) continue;
    const event = parseLine(line);
    if (!event) continue;
    const at = Date.parse(event.at);
    if (Number.isNaN(at)) continue;
    events.push({ event, at });
  }
  parsedCache.set(dataDir, { size: stat.size, mtimeMs: stat.mtimeMs, events });
  return events;
}

/**
 * Events at or after `sinceIso`, oldest first. A missing file, or a line that is not an event, is skipped.
 * The parsed file is cached until its size or mtime changes, so a polled caller pays one stat and a filter.
 */
export function readUsage(dataDir: string, sinceIso: string): UsageEvent[] {
  try {
    const since = Date.parse(sinceIso);
    return parsedEvents(dataDir).filter(({ at }) => Number.isNaN(since) || at >= since).map(({ event }) => event);
  } catch {
    parsedCache.delete(dataDir);
    return [];
  }
}

/**
 * Drops entries older than `maxAgeDays` (and lines that are not events), then keeps only the newest whole
 * lines that fit in `maxBytes`. Never throws, and never creates the directory.
 */
export function pruneUsage(dataDir: string, now: Date, opts: { maxAgeDays?: number; maxBytes?: number } = {}): void {
  try {
    const file = path.join(dataDir, FILE);
    if (!fs.existsSync(file)) return;
    const cutoff = now.getTime() - (opts.maxAgeDays ?? DEFAULT_MAX_AGE_DAYS) * 86_400_000;
    const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
    const kept: string[] = [];
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (line.length === 0) continue;
      const event = parseLine(line);
      const at = event ? Date.parse(event.at) : Number.NaN;
      if (Number.isNaN(at) || at < cutoff) continue;
      kept.push(`${line}\n`);
    }
    let total = 0;
    let start = kept.length;
    while (start > 0 && total + Buffer.byteLength(kept[start - 1]!) <= maxBytes) {
      start -= 1;
      total += Buffer.byteLength(kept[start]!);
    }
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, kept.slice(start).join(''), { mode: 0o600 });
    fs.renameSync(tmp, file);
    fs.chmodSync(file, 0o600);
  } catch (err) {
    console.error(`usage log prune failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}
