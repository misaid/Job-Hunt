import { describe, expect, it } from 'vitest';
import { usageSummary, usageToday } from '../../src/usage/summary.js';
import type { UsageEvent } from '../../src/usage/log.js';

const NOW = new Date('2026-11-19T15:00:00.000Z');

type Kind<K extends UsageEvent['kind']> = Extract<UsageEvent, { kind: K }>;

const tool = (at: string, extra: Partial<Kind<'mcp_tool'>> = {}): UsageEvent => ({
  at, kind: 'mcp_tool', outcome: 'ok', tool: 'list_people', argBytes: 4, resultBytes: 40,
  sentTokensEst: 1, returnedTokensEst: 10, durationMs: 5, ...extra,
});
const claude = (at: string, extra: Partial<Kind<'claude_cli'>> = {}): UsageEvent => ({
  at, kind: 'claude_cli', outcome: 'ok', purpose: 'reply_draft', model: 'sonnet',
  inputTokens: 100, outputTokens: 50, cacheCreationTokens: 20, cacheReadTokens: 30, costUsd: 0.5,
  durationMs: 1000, apiDurationMs: 900, attempt: 1, ...extra,
});
const browser = (at: string, extra: Partial<Kind<'browser_action'>> = {}): UsageEvent => ({
  at, kind: 'browser_action', outcome: 'ok', label: 'send_message', priority: 'interactive', waitedMs: 100, heldMs: 1000, ...extra,
});
const dash = (at: string, extra: Partial<Kind<'dashboard_action'>> = {}): UsageEvent => ({
  at, kind: 'dashboard_action', outcome: 'ok', action: 'review', status: 200, durationMs: 10, ...extra,
});
const session = (at: string, definitionsTokensEst: number): UsageEvent => ({
  at, kind: 'session', outcome: 'ok', toolCount: 40, definitionsTokensEst,
});

const TODAY = '2026-11-19T09:00:00.000Z';
const YESTERDAY = '2026-11-18T09:00:00.000Z';
const THREE_DAYS = '2026-11-16T12:00:00.000Z';
const TWENTY_DAYS = '2026-10-30T12:00:00.000Z';
const FORTY_DAYS = '2026-10-10T12:00:00.000Z';

const fixture: UsageEvent[] = [
  tool(TODAY, { tool: 'list_people', sentTokensEst: 2, returnedTokensEst: 100 }),
  tool(TODAY, { tool: 'list_people', sentTokensEst: 3, returnedTokensEst: 50 }),
  tool(TODAY, { tool: 'get_person', sentTokensEst: 1, returnedTokensEst: 20 }),
  tool(YESTERDAY, { tool: 'get_person', sentTokensEst: 4, returnedTokensEst: 400 }),
  claude(TODAY, { purpose: 'reply_draft' }),
  claude(TODAY, { purpose: 'personalize', inputTokens: 10, outputTokens: 5, cacheCreationTokens: 0, cacheReadTokens: 0, costUsd: 0.25 }),
  claude(TODAY, { purpose: 'reply_draft', outcome: 'timeout', inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, costUsd: null }),
  claude(THREE_DAYS, { purpose: 'scheduled_draft', inputTokens: 200, outputTokens: 100, cacheCreationTokens: 0, cacheReadTokens: 40, costUsd: 1 }),
  browser(TODAY, { label: 'send_message', heldMs: 2000, waitedMs: 300 }),
  browser(TODAY, { label: 'send_message', heldMs: 500, waitedMs: 0 }),
  browser(TODAY, { label: 'read_thread', heldMs: 4000, waitedMs: 50 }),
  browser(THREE_DAYS, { label: 'search_people', heldMs: 100, waitedMs: 10 }),
  dash(TODAY, { action: 'review' }),
  dash(TODAY, { action: 'review', status: 500, outcome: 'error' }),
  dash(TODAY, { action: 'send' }),
  dash(TWENTY_DAYS, { action: 'note' }),
  session(YESTERDAY, 5000),
  session('2026-11-19T08:00:00.000Z', 6000),
  tool(FORTY_DAYS, { tool: 'old_tool', returnedTokensEst: 9999 }),
];

describe('usageSummary today', () => {
  const p = usageSummary(fixture, NOW, 'today', 'UTC');

  it('names the range', () => expect(p.range).toBe('today'));

  it('sums the claude block over today only', () => {
    expect(p.claude).toEqual({
      calls: 3,
      noUsage: 1,
      inputTokens: 110,
      outputTokens: 55,
      cacheTokens: 50,
      costUsd: 0.75,
      byPurpose: [
        { purpose: 'reply_draft', calls: 2, tokens: 200, costUsd: 0.5 },
        { purpose: 'personalize', calls: 1, tokens: 15, costUsd: 0.25 },
      ],
    });
  });

  it('sums the mcp block over today only, with the latest session definitions figure', () => {
    expect(p.mcp).toEqual({
      calls: 3,
      sentTokensEst: 6,
      returnedTokensEst: 170,
      topTools: [
        { tool: 'list_people', calls: 2, returnedTokensEst: 150 },
        { tool: 'get_person', calls: 1, returnedTokensEst: 20 },
      ],
      definitionsTokensEst: 6000,
    });
  });

  it('sums browser time and lists the slowest labels by max held', () => {
    expect(p.browser).toEqual({
      heldMs: 6500,
      waitedMs: 350,
      slowest: [
        { label: 'read_thread', count: 1, heldMs: 4000, maxHeldMs: 4000 },
        { label: 'send_message', count: 2, heldMs: 2500, maxHeldMs: 2000 },
      ],
    });
  });

  it('counts dashboard actions, errors included, by count then name', () => {
    expect(p.dashboard).toEqual([
      { action: 'review', count: 2, errors: 1 },
      { action: 'send', count: 1, errors: 0 },
    ]);
  });
});

describe('usageSummary ranges', () => {
  it('7d is a rolling window ending now: includes 3 days ago, excludes 20 days ago', () => {
    const p = usageSummary(fixture, NOW, '7d', 'UTC');
    expect(p.range).toBe('7d');
    expect(p.claude.calls).toBe(4);
    expect(p.claude.inputTokens).toBe(310);
    expect(p.claude.cacheTokens).toBe(90);
    expect(p.claude.costUsd).toBe(1.75);
    expect(p.mcp.calls).toBe(4);
    expect(p.mcp.returnedTokensEst).toBe(570);
    expect(p.browser.heldMs).toBe(6600);
    expect(p.dashboard).toEqual([
      { action: 'review', count: 2, errors: 1 },
      { action: 'send', count: 1, errors: 0 },
    ]);
  });

  it('30d includes 20 days ago but not 40 days ago', () => {
    const p = usageSummary(fixture, NOW, '30d', 'UTC');
    expect(p.dashboard.find((d) => d.action === 'note')).toEqual({ action: 'note', count: 1, errors: 0 });
    expect(p.mcp.topTools.find((t) => t.tool === 'old_tool')).toBeUndefined();
    expect(p.mcp.calls).toBe(4);
  });

  it('excludes events after now and keeps the definitions figure from outside the range', () => {
    const p = usageSummary([session('2026-11-01T00:00:00.000Z', 4200), tool('2026-11-20T00:00:00.000Z')], NOW, 'today', 'UTC');
    expect(p.mcp.calls).toBe(0);
    expect(p.mcp.definitionsTokensEst).toBe(4200);
  });

  it('today follows the configured timezone', () => {
    // 2026-11-19T07:30Z is Nov 18 23:30 in Los Angeles (UTC-8), so it is not "today" at noon Los Angeles time.
    const events = [tool('2026-11-19T07:30:00.000Z')];
    const now = new Date('2026-11-19T20:00:00.000Z');
    expect(usageSummary(events, now, 'today', 'America/Los_Angeles').mcp.calls).toBe(0);
    expect(usageSummary(events, now, 'today', 'UTC').mcp.calls).toBe(1);
  });
});

describe('usageSummary empty and edge cases', () => {
  it('an empty log gives zeros and null', () => {
    expect(usageSummary([], NOW, 'today', 'UTC')).toEqual({
      range: 'today',
      claude: { calls: 0, noUsage: 0, inputTokens: 0, outputTokens: 0, cacheTokens: 0, costUsd: 0, byPurpose: [] },
      mcp: { calls: 0, sentTokensEst: 0, returnedTokensEst: 0, topTools: [], definitionsTokensEst: null },
      browser: { heldMs: 0, waitedMs: 0, slowest: [] },
      dashboard: [],
    });
  });

  it('topTools is capped at 5 and ordered by returned tokens then name', () => {
    const events = ['f', 'e', 'd', 'c', 'b', 'a'].map((t, i) => tool(TODAY, { tool: t, returnedTokensEst: i < 2 ? 50 : 10 * (i + 1) }));
    const top = usageSummary(events, NOW, 'today', 'UTC').mcp.topTools;
    // returned: f=50 e=50 d=30 c=40 b=50 a=60, so a, then the 50s by name (b, e, f), then c; d drops off.
    expect(top.map((t) => t.tool)).toEqual(['a', 'b', 'e', 'f', 'c']);
    expect(top).toHaveLength(5);
  });

  it('browser slowest is capped at 5', () => {
    const events = [1, 2, 3, 4, 5, 6, 7].map((n) => browser(TODAY, { label: `l${n}`, heldMs: n * 100 }));
    const slow = usageSummary(events, NOW, 'today', 'UTC').browser.slowest;
    expect(slow.map((s) => s.label)).toEqual(['l7', 'l6', 'l5', 'l4', 'l3']);
  });

  it('skips events with an unparseable time', () => {
    expect(usageSummary([tool('not a date')], NOW, 'today', 'UTC').mcp.calls).toBe(0);
  });
});

describe('claude noUsage', () => {
  const zero = { inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 };
  const noUsage = (events: UsageEvent[]): number => usageSummary(events, NOW, 'today', 'UTC').claude.noUsage;

  it('counts an ok event with zero tokens (an envelope with no usage)', () => {
    expect(noUsage([claude(TODAY, { ...zero, model: 'unknown', costUsd: null })])).toBe(1);
  });
  it('does not count an ok event with real tokens', () => {
    expect(noUsage([claude(TODAY)])).toBe(0);
  });
  it('counts an error event with zero tokens', () => {
    expect(noUsage([claude(TODAY, { ...zero, outcome: 'error', costUsd: null })])).toBe(1);
  });
  it('does not count an event with only cache tokens', () => {
    expect(noUsage([claude(TODAY, { ...zero, cacheReadTokens: 7 })])).toBe(0);
  });
});

describe('usageToday', () => {
  it('is null when there are no events today', () => {
    expect(usageToday([], NOW, 'UTC')).toBeNull();
    expect(usageToday([tool(YESTERDAY), claude(THREE_DAYS)], NOW, 'UTC')).toBeNull();
  });

  it("adds today's mcp tokens and claude tokens, with the claude cost", () => {
    // mcp: (2+100) + (3+50) + (1+20) = 176; claude: 200 + 15 = 215 (the timeout event has none)
    expect(usageToday(fixture, NOW, 'UTC')).toEqual({ tokensEst: 391, costUsd: 0.75 });
  });

  it('is zero tokens, not null, when today only has events of other kinds', () => {
    expect(usageToday([browser(TODAY)], NOW, 'UTC')).toEqual({ tokensEst: 0, costUsd: 0 });
  });
});

describe('today window boundaries', () => {
  const calls = (events: UsageEvent[], now: string, zone: string): number => usageSummary(events, new Date(now), 'today', zone).mcp.calls;

  it('an event exactly at local midnight is today and one millisecond before is not (UTC)', () => {
    const now = '2026-11-19T15:00:00.000Z';
    expect(calls([tool('2026-11-19T00:00:00.000Z')], now, 'UTC')).toBe(1);
    expect(calls([tool('2026-11-18T23:59:59.999Z')], now, 'UTC')).toBe(0);
    expect(calls([tool('2026-11-20T00:00:00.000Z')], now, 'UTC')).toBe(0);
  });

  it('the same holds at Los Angeles midnight (08:00Z in November)', () => {
    const now = '2026-11-19T20:00:00.000Z';
    expect(calls([tool('2026-11-19T08:00:00.000Z')], now, 'America/Los_Angeles')).toBe(1);
    expect(calls([tool('2026-11-19T07:59:59.999Z')], now, 'America/Los_Angeles')).toBe(0);
  });

  it('a Los Angeles fall-back day lasts 25 hours', () => {
    const now = '2026-11-01T20:00:00.000Z';
    expect(calls([tool('2026-11-01T07:00:00.000Z')], now, 'America/Los_Angeles')).toBe(1);
    expect(calls([tool('2026-11-01T06:59:59.999Z')], now, 'America/Los_Angeles')).toBe(0);
    expect(calls([tool('2026-11-02T07:59:59.999Z')], now, 'America/Los_Angeles')).toBe(1);
    expect(calls([tool('2026-11-02T08:00:00.000Z')], now, 'America/Los_Angeles')).toBe(0);
  });

  it('a Vancouver spring-forward day lasts 23 hours', () => {
    const now = '2026-03-08T20:00:00.000Z';
    expect(calls([tool('2026-03-08T08:00:00.000Z')], now, 'America/Vancouver')).toBe(1);
    expect(calls([tool('2026-03-08T07:59:59.999Z')], now, 'America/Vancouver')).toBe(0);
    expect(calls([tool('2026-03-09T06:59:59.999Z')], now, 'America/Vancouver')).toBe(1);
    expect(calls([tool('2026-03-09T07:00:00.000Z')], now, 'America/Vancouver')).toBe(0);
  });

  it('a Berlin fall-back day lasts 25 hours', () => {
    const now = '2026-10-25T12:00:00.000Z';
    expect(calls([tool('2026-10-24T22:00:00.000Z')], now, 'Europe/Berlin')).toBe(1);
    expect(calls([tool('2026-10-24T21:59:59.999Z')], now, 'Europe/Berlin')).toBe(0);
    expect(calls([tool('2026-10-25T22:59:59.999Z')], now, 'Europe/Berlin')).toBe(1);
    expect(calls([tool('2026-10-25T23:00:00.000Z')], now, 'Europe/Berlin')).toBe(0);
  });

  it('usageToday uses the same window', () => {
    const now = new Date('2026-11-01T20:00:00.000Z');
    expect(usageToday([tool('2026-11-02T07:59:59.999Z')], now, 'America/Los_Angeles')).not.toBeNull();
    expect(usageToday([tool('2026-11-02T08:00:00.000Z')], now, 'America/Los_Angeles')).toBeNull();
  });

  it('an unknown zone falls back to UTC rather than throwing', () => {
    expect(calls([tool('2026-11-19T00:00:00.000Z')], '2026-11-19T15:00:00.000Z', 'Not/AZone')).toBe(1);
  });
});

describe('malformed events', () => {
  it('a missing numeric field contributes 0 and never NaN or null', () => {
    const bad = [
      { at: TODAY, kind: 'claude_cli', outcome: 'ok', purpose: 'reply_draft', model: 'm', durationMs: 1, apiDurationMs: 1, attempt: 1 },
      { at: TODAY, kind: 'claude_cli', outcome: 'ok', purpose: 'reply_draft', model: 'm', inputTokens: 'x', outputTokens: 5, cacheCreationTokens: null, cacheReadTokens: 1, costUsd: Number.NaN, durationMs: 1, apiDurationMs: 1, attempt: 1 },
      { at: TODAY, kind: 'mcp_tool', outcome: 'ok', tool: 't', sentTokensEst: 3 },
      { at: TODAY, kind: 'browser_action', outcome: 'ok', label: 'x', priority: 'p' },
      { at: TODAY, kind: 'session', outcome: 'ok', toolCount: 1 },
    ] as unknown as UsageEvent[];
    const p = usageSummary(bad, NOW, 'today', 'UTC');
    expect(p.claude).toEqual({
      calls: 2, noUsage: 1, inputTokens: 0, outputTokens: 5, cacheTokens: 1, costUsd: 0,
      byPurpose: [{ purpose: 'reply_draft', calls: 2, tokens: 6, costUsd: 0 }],
    });
    expect(p.mcp).toEqual({ calls: 1, sentTokensEst: 3, returnedTokensEst: 0, topTools: [{ tool: 't', calls: 1, returnedTokensEst: 0 }], definitionsTokensEst: null });
    expect(p.browser).toEqual({ heldMs: 0, waitedMs: 0, slowest: [{ label: 'x', count: 1, heldMs: 0, maxHeldMs: 0 }] });
    expect(usageToday(bad, NOW, 'UTC')).toEqual({ tokensEst: 9, costUsd: 0 });
  });
});

describe('usageSummary humanize purpose', () => {
  it('counts humanize calls as their own purpose', () => {
    const p = usageSummary([claude(TODAY, { purpose: 'humanize', inputTokens: 8, outputTokens: 2, cacheCreationTokens: 0, cacheReadTokens: 0, costUsd: 0.1 })], NOW, 'today', 'UTC');
    expect(p.claude.byPurpose).toEqual([{ purpose: 'humanize', calls: 1, tokens: 10, costUsd: 0.1 }]);
  });
});
