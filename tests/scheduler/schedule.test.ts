import { describe, expect, it } from 'vitest';
import { computeNextRun } from '../../src/scheduler/schedule.js';

const at = (hour: number, minute: number, weekdaysOnly?: boolean) => ({
  kind: 'daily' as const, hour, minute, ...(weekdaysOnly !== undefined ? { weekdaysOnly } : {}),
});
const iso = (d: Date) => d.toISOString();

describe('computeNextRun', () => {
  it('next daily slot respects timezone and DST', () => {
    // 17:00 in Tokyo already passed 09:00, so the next slot is tomorrow 09:00 JST.
    expect(iso(computeNextRun(at(9, 0), new Date('2026-11-05T08:00:00Z'), 'Asia/Tokyo'))).toBe('2026-11-06T00:00:00.000Z');
    // Same instant in UTC: 09:00 UTC is still ahead today.
    expect(iso(computeNextRun(at(9, 0), new Date('2026-11-05T08:00:00Z'), 'UTC'))).toBe('2026-11-05T09:00:00.000Z');
    // Strictly after: a slot exactly at `after` moves to the next day.
    expect(iso(computeNextRun(at(9, 0), new Date('2026-11-05T09:00:00Z'), 'UTC'))).toBe('2026-11-06T09:00:00.000Z');

    // Los Angeles springs forward on 2026-03-08 (02:00 PST -> 03:00 PDT).
    expect(iso(computeNextRun(at(9, 0), new Date('2026-03-07T18:00:00Z'), 'America/Los_Angeles'))).toBe('2026-03-08T16:00:00.000Z');
    expect(iso(computeNextRun(at(9, 0), new Date('2026-03-06T18:00:00Z'), 'America/Los_Angeles'))).toBe('2026-03-07T17:00:00.000Z');
    // 02:30 does not exist that day: it runs at the first valid instant after the gap (03:00 PDT).
    expect(iso(computeNextRun(at(2, 30), new Date('2026-03-07T20:00:00Z'), 'America/Los_Angeles'))).toBe('2026-03-08T10:00:00.000Z');

    // Los Angeles falls back on 2026-11-01 (02:00 PDT -> 01:00 PST): 01:30 happens twice, fire the first.
    const first = computeNextRun(at(1, 30), new Date('2026-10-31T19:00:00Z'), 'America/Los_Angeles');
    expect(iso(first)).toBe('2026-11-01T08:30:00.000Z');
    // The repeated 01:30 PST an hour later is not a second slot.
    expect(iso(computeNextRun(at(1, 30), first, 'America/Los_Angeles'))).toBe('2026-11-02T09:30:00.000Z');
  });

  it('weekdaysOnly skips Saturday and Sunday', () => {
    // Friday 2026-11-06 20:00 in Los Angeles (Saturday 04:00 UTC) -> Monday 09:00 PST.
    expect(iso(computeNextRun(at(9, 0, true), new Date('2026-11-07T04:00:00Z'), 'America/Los_Angeles'))).toBe('2026-11-09T17:00:00.000Z');
    // Saturday morning -> Monday as well.
    expect(iso(computeNextRun(at(9, 0, true), new Date('2026-11-07T12:00:00Z'), 'UTC'))).toBe('2026-11-09T09:00:00.000Z');
    // The weekday is judged in the zone: Monday 09:00 Tokyo is Monday 00:00 UTC, but at Sunday 23:00 UTC
    // it is already Monday 08:00 in Tokyo, so the slot an hour later counts.
    expect(iso(computeNextRun(at(9, 0, true), new Date('2026-11-08T23:00:00Z'), 'Asia/Tokyo'))).toBe('2026-11-09T00:00:00.000Z');
    // Without weekdaysOnly the weekend runs.
    expect(iso(computeNextRun(at(9, 0), new Date('2026-11-07T04:00:00Z'), 'America/Los_Angeles'))).toBe('2026-11-07T17:00:00.000Z');
  });
});
