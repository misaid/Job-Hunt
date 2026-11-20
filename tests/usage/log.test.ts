import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { estimateTokens, pruneUsage, readUsage, recordUsage, type UsageEvent } from '../../src/usage/log.js';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-log-'));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const tool = (at: string, extra: Partial<Extract<UsageEvent, { kind: 'mcp_tool' }>> = {}): UsageEvent => ({
  at,
  kind: 'mcp_tool',
  outcome: 'ok',
  tool: 't',
  argBytes: 1,
  resultBytes: 2,
  sentTokensEst: 1,
  returnedTokensEst: 1,
  durationMs: 3,
  ...extra,
});

function writeLines(dataDir: string, events: UsageEvent[]): void {
  fs.writeFileSync(path.join(dataDir, 'usage.log'), events.map((e) => `${JSON.stringify(e)}\n`).join(''));
}

describe('estimateTokens', () => {
  it('rounds chars / 4 up', () => {
    expect(estimateTokens(9)).toBe(3);
    expect(estimateTokens(0)).toBe(0);
    expect(estimateTokens(8)).toBe(2);
  });
});

describe('recordUsage', () => {
  it('creates the file with mode 0600 and the dir with 0700', () => {
    const data = path.join(dir, 'nested', 'data');
    recordUsage(data, { kind: 'session', outcome: 'ok', toolCount: 3, definitionsTokensEst: 10 });
    expect(fs.statSync(data).mode & 0o777).toBe(0o700);
    const file = path.join(data, 'usage.log');
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1);
    const event = JSON.parse(lines[0]!) as UsageEvent;
    expect(event).toMatchObject({ kind: 'session', outcome: 'ok', toolCount: 3, definitionsTokensEst: 10 });
    expect(Number.isNaN(Date.parse(event.at))).toBe(false);
  });

  it('keeps a caller-supplied at and appends rather than overwrites', () => {
    recordUsage(dir, { at: '2026-01-01T00:00:00.000Z', kind: 'browser_action', outcome: 'ok', label: 'a', priority: 'normal', waitedMs: 1, heldMs: 2 });
    recordUsage(dir, { kind: 'dashboard_action', outcome: 'error', action: 'x', status: 500, durationMs: 4 });
    const events = readUsage(dir, '2000-01-01T00:00:00.000Z');
    expect(events).toHaveLength(2);
    expect(events[0]?.at).toBe('2026-01-01T00:00:00.000Z');
  });

  it('into an unwritable path does not throw', () => {
    const asFile = path.join(dir, 'a-file');
    fs.writeFileSync(asFile, 'x');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => recordUsage(asFile, { kind: 'session', outcome: 'ok', toolCount: 1, definitionsTokensEst: 1 })).not.toThrow();
    expect(() => recordUsage(path.join(asFile, 'sub'), { kind: 'session', outcome: 'ok', toolCount: 1, definitionsTokensEst: 1 })).not.toThrow();
    expect(() => recordUsage(undefined as never, { kind: 'session', outcome: 'ok', toolCount: 1, definitionsTokensEst: 1 })).not.toThrow();
    expect(spy.mock.calls.length).toBeLessThanOrEqual(3);
  });
});

describe('readUsage', () => {
  it('returns only events at or after sinceIso and skips a corrupt line', () => {
    const file = path.join(dir, 'usage.log');
    fs.writeFileSync(
      file,
      [
        JSON.stringify(tool('2026-05-01T00:00:00.000Z', { tool: 'old' })),
        'not json at all',
        JSON.stringify(tool('2026-06-01T00:00:00.000Z', { tool: 'edge' })),
        '{"kind":"mcp_tool"}',
        JSON.stringify(tool('2026-07-01T00:00:00.000Z', { tool: 'new' })),
        '',
      ].join('\n'),
    );
    const got = readUsage(dir, '2026-06-01T00:00:00.000Z');
    expect(got.map((e) => (e.kind === 'mcp_tool' ? e.tool : ''))).toEqual(['edge', 'new']);
  });

  it('returns an empty list when there is no log', () => {
    expect(readUsage(path.join(dir, 'missing'), '2000-01-01T00:00:00.000Z')).toEqual([]);
  });
});

describe('pruneUsage', () => {
  const now = new Date('2026-11-19T00:00:00.000Z');

  it('drops entries older than 90 days and trims to maxBytes keeping the newest', () => {
    const day = (n: number): string => new Date(now.getTime() - n * 86_400_000).toISOString();
    writeLines(dir, [tool(day(120), { tool: 'ancient' }), tool(day(91), { tool: 'stale' }), tool(day(30), { tool: 'a' }), tool(day(20), { tool: 'b' }), tool(day(1), { tool: 'c' })]);
    pruneUsage(dir, now);
    expect(readUsage(dir, '2000-01-01T00:00:00.000Z').map((e) => (e.kind === 'mcp_tool' ? e.tool : ''))).toEqual(['a', 'b', 'c']);

    const oneLine = Buffer.byteLength(`${JSON.stringify(tool(day(1), { tool: 'c' }))}\n`);
    pruneUsage(dir, now, { maxBytes: oneLine * 2 });
    expect(readUsage(dir, '2000-01-01T00:00:00.000Z').map((e) => (e.kind === 'mcp_tool' ? e.tool : ''))).toEqual(['b', 'c']);
    expect(fs.statSync(path.join(dir, 'usage.log')).size).toBeLessThanOrEqual(oneLine * 2);
    expect(fs.statSync(path.join(dir, 'usage.log')).mode & 0o777).toBe(0o600);
  });

  it('does not throw without a log, on a file dataDir, or on an undefined dataDir', () => {
    const asFile = path.join(dir, 'f');
    fs.writeFileSync(asFile, 'x');
    expect(() => pruneUsage(path.join(dir, 'missing'), now)).not.toThrow();
    expect(fs.existsSync(path.join(dir, 'missing'))).toBe(false);
    expect(() => pruneUsage(asFile, now)).not.toThrow();
    expect(() => pruneUsage(undefined as never, now)).not.toThrow();
  });
});
