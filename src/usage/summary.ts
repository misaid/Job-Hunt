import { DAY_MS } from '../config.js';
import { dayWindow } from '../domain/timezone.js';
import type { UsagePayload, UsageRange } from '../shared/api-contract.js';
import type { UsageEvent } from './log.js';

const TOP = 5;

type Of<K extends UsageEvent['kind']> = Extract<UsageEvent, { kind: K }>;

const byKind = <K extends UsageEvent['kind']>(events: UsageEvent[], kind: K): Of<K>[] =>
  events.filter((event): event is Of<K> => event.kind === kind);

/** A field from a log line of any age: anything that is not a finite number counts as 0. */
const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const claudeTokens = (e: Of<'claude_cli'>): number => num(e.inputTokens) + num(e.outputTokens) + num(e.cacheCreationTokens) + num(e.cacheReadTokens);
const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);
const label = (value: unknown): string => (typeof value === 'string' && value !== '' ? value : 'unknown');
// Rounded to nine places so float noise (0.1 + 0.2) does not reach the payload.
const money = (values: Array<number | null | undefined>): number =>
  Math.round(sum(values.map(num)) * 1e9) / 1e9;

/** Events whose time falls on the same calendar day as `now` in `timeZone` (one window computed per call). */
function onToday(events: UsageEvent[], now: Date, timeZone: string): UsageEvent[] {
  const { start, end } = dayWindow(now, timeZone);
  return events.filter((event) => {
    const at = Date.parse(event.at);
    return at >= start && at < end;
  });
}

function inRange(events: UsageEvent[], now: Date, range: UsageRange, timeZone: string): UsageEvent[] {
  if (range === 'today') return onToday(events, now, timeZone);
  const since = now.getTime() - (range === '7d' ? 7 : 30) * DAY_MS;
  return events.filter((event) => {
    const at = Date.parse(event.at);
    return !Number.isNaN(at) && at >= since && at <= now.getTime();
  });
}

/** The size of the tool definitions in the latest session event at or before `now`; null when there is none. */
function latestDefinitions(events: UsageEvent[], now: Date): number | null {
  let best: { at: number; tokens: number } | null = null;
  for (const event of byKind(events, 'session')) {
    const at = Date.parse(event.at);
    if (Number.isNaN(at) || at > now.getTime() || typeof event.definitionsTokensEst !== 'number' || !Number.isFinite(event.definitionsTokensEst)) continue;
    if (best === null || at >= best.at) best = { at, tokens: event.definitionsTokensEst };
  }
  return best === null ? null : best.tokens;
}

function group<T>(items: T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const list = groups.get(key);
    if (list === undefined) groups.set(key, [item]);
    else list.push(item);
  }
  return groups;
}

const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Aggregates usage events for a range. Pure: events in, payload out. `today` is the calendar day of `now`
 * in `timeZone` (empty follows the host zone, like the quiet-hours helper); `7d` and `30d` roll back from `now`.
 * The definitions figure looks at every event passed in, not just the range, so it is usually present.
 */
export function usageSummary(events: UsageEvent[], now: Date, range: UsageRange, timeZone = ''): UsagePayload {
  const scoped = inRange(events, now, range, timeZone);

  const claude = byKind(scoped, 'claude_cli');
  const purposes = [...group(claude, (e) => label(e.purpose))].map(([purpose, rows]) => ({
    purpose,
    calls: rows.length,
    tokens: sum(rows.map(claudeTokens)),
    costUsd: money(rows.map((r) => r.costUsd)),
  })).sort((a, b) => b.calls - a.calls || byName(a.purpose, b.purpose));

  const mcp = byKind(scoped, 'mcp_tool');
  const topTools = [...group(mcp, (e) => label(e.tool))].map(([tool, rows]) => ({
    tool,
    calls: rows.length,
    returnedTokensEst: sum(rows.map((r) => num(r.returnedTokensEst))),
  })).sort((a, b) => b.returnedTokensEst - a.returnedTokensEst || byName(a.tool, b.tool)).slice(0, TOP);

  const browser = byKind(scoped, 'browser_action');
  const slowest = [...group(browser, (e) => label(e.label))].map(([label, rows]) => ({
    label,
    count: rows.length,
    heldMs: sum(rows.map((r) => num(r.heldMs))),
    maxHeldMs: Math.max(...rows.map((r) => num(r.heldMs))),
  })).sort((a, b) => b.maxHeldMs - a.maxHeldMs || byName(a.label, b.label)).slice(0, TOP);

  const dashboard = [...group(byKind(scoped, 'dashboard_action'), (e) => label(e.action))].map(([action, rows]) => ({
    action,
    count: rows.length,
    errors: rows.filter((r) => r.outcome !== 'ok').length,
  })).sort((a, b) => b.count - a.count || byName(a.action, b.action));

  return {
    range,
    claude: {
      calls: claude.length,
      noUsage: claude.filter((e) => claudeTokens(e) === 0).length,
      inputTokens: sum(claude.map((e) => num(e.inputTokens))),
      outputTokens: sum(claude.map((e) => num(e.outputTokens))),
      cacheTokens: sum(claude.map((e) => num(e.cacheCreationTokens) + num(e.cacheReadTokens))),
      costUsd: money(claude.map((e) => e.costUsd)),
      byPurpose: purposes,
    },
    mcp: {
      calls: mcp.length,
      sentTokensEst: sum(mcp.map((e) => num(e.sentTokensEst))),
      returnedTokensEst: sum(mcp.map((e) => num(e.returnedTokensEst))),
      topTools,
      definitionsTokensEst: latestDefinitions(events, now),
    },
    browser: {
      heldMs: sum(browser.map((e) => num(e.heldMs))),
      waitedMs: sum(browser.map((e) => num(e.waitedMs))),
      slowest,
    },
    dashboard,
  };
}

/** Today's estimated tokens and claude cost for the summary strip; null when nothing was recorded today. */
export function usageToday(events: UsageEvent[], now: Date, timeZone = ''): { tokensEst: number; costUsd: number } | null {
  const today = onToday(events, now, timeZone);
  if (today.length === 0) return null;
  const mcp = byKind(today, 'mcp_tool');
  const claude = byKind(today, 'claude_cli');
  return {
    tokensEst: sum(mcp.map((e) => num(e.sentTokensEst) + num(e.returnedTokensEst))) + sum(claude.map(claudeTokens)),
    costUsd: money(claude.map((e) => e.costUsd)),
  };
}
