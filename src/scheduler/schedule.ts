import { DAY_MS } from '../config.js';
import type { ScheduledTask } from '../types.js';

export type Schedule = ScheduledTask['schedule'];

const formatters = new Map<string, Intl.DateTimeFormat>();

/** An empty zone means the host zone, matching `Settings.timezone`. */
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const zone = timeZone.trim();
  let fmt = formatters.get(zone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      ...(zone !== '' ? { timeZone: zone } : {}),
      hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    formatters.set(zone, fmt);
  }
  return fmt;
}

/** The wall-clock reading of `ms` in the zone, expressed as if that reading were UTC. */
function wallMs(ms: number, timeZone: string): number {
  const parts: Record<string, number> = {};
  for (const p of formatterFor(timeZone).formatToParts(new Date(ms))) {
    if (p.type !== 'literal') parts[p.type] = Number(p.value);
  }
  return Date.UTC(parts.year!, parts.month! - 1, parts.day!, (parts.hour ?? 0) % 24, parts.minute!, parts.second!);
}

/** Zone offset (wall minus UTC) in effect at instant `ms`. */
function offsetAt(ms: number, timeZone: string): number {
  return wallMs(Math.floor(ms / 1000) * 1000, timeZone) - Math.floor(ms / 1000) * 1000;
}

/**
 * The instant at which the zone's clock reads `wall` (a wall time encoded as UTC ms). A wall time
 * shown twice (fall-back) resolves to its first occurrence; one skipped by a spring-forward gap
 * resolves to the first valid instant after the gap.
 */
function instantForWall(wall: number, timeZone: string): number {
  const before = offsetAt(wall - DAY_MS, timeZone);
  const after = offsetAt(wall + DAY_MS, timeZone);
  const valid = [wall - before, wall - after].filter((t) => t + offsetAt(t, timeZone) === wall);
  if (valid.length > 0) return Math.min(...valid);
  // In a gap: the clock jumps over `wall`. Find the transition instant between the two readings.
  let lo = wall - after; // still on the old offset, reads earlier than `wall`
  let hi = wall - before; // on the new offset, reads later than `wall`
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (mid + offsetAt(mid, timeZone) >= wall) hi = mid;
    else lo = mid;
  }
  return hi;
}

/**
 * The first slot strictly after `after` at `schedule.hour:minute` in the IANA `timezone`.
 * `weekdaysOnly` skips Saturday and Sunday as seen in that zone.
 */
export function computeNextRun(schedule: Schedule, after: Date, timezone: string): Date {
  const local = new Date(wallMs(after.getTime(), timezone));
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  const d = local.getUTCDate();
  for (let offset = 0; offset < 10; offset++) {
    const day = new Date(Date.UTC(y, m, d + offset));
    const weekday = day.getUTCDay();
    if (schedule.weekdaysOnly && (weekday === 0 || weekday === 6)) continue;
    const wall = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), schedule.hour, schedule.minute);
    const instant = instantForWall(wall, timezone);
    if (instant > after.getTime()) return new Date(instant);
  }
  throw new Error(`no schedule slot found after ${after.toISOString()}`);
}
