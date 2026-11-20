import { AppError } from '../errors.js';

/** An empty setting means "use the host process zone", which is what the old code did. */
export function assertTimeZone(timeZone: string): void {
  if (timeZone.trim() === '') return;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
  } catch {
    throw new AppError(
      'INVALID_INPUT',
      `"${timeZone}" is not a recognised IANA timezone`,
      'Use a zone such as "America/Vancouver" or "UTC", or empty to follow the host zone.',
      { timezone: timeZone },
    );
  }
}

/**
 * Hour of day (0–23) in a specific zone. `Intl` can render midnight as 24 in
 * some ICU versions, so the result is normalised.
 */
export function hourInZone(now: Date, timeZone: string): number {
  const zone = timeZone.trim();
  if (zone === '') return now.getHours();
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hour: 'numeric',
    hour12: false,
  }).formatToParts(now);
  const hour = Number(parts.find((part) => part.type === 'hour')?.value);
  return Number.isInteger(hour) ? hour % 24 : now.getHours();
}

const WALL_CLOCK = ['year', 'month', 'day', 'hour', 'minute', 'second'] as const;

/**
 * The [start, end) instants, in epoch milliseconds, of the calendar day that contains `now` in a zone.
 * Built once per call so a caller can compare timestamps numerically instead of formatting every one.
 * A day with a DST change is 23 or 25 hours long. An empty zone follows the host zone and an unknown
 * zone falls back to UTC.
 */
export function dayWindow(now: Date, timeZone: string): { start: number; end: number } {
  const zone = timeZone.trim();
  if (zone === '') {
    return {
      start: new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime(),
      end: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime(),
    };
  }
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  } catch {
    format = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  }
  const wall = (instant: number): { y: number; m: number; d: number; asUtc: number } => {
    const parts = format.formatToParts(new Date(instant));
    const [y, m, d, h, mi, sec] = WALL_CLOCK.map((type) => Number(parts.find((part) => part.type === type)?.value));
    return { y: y!, m: m!, d: d!, asUtc: Date.UTC(y!, m! - 1, d!, h! % 24, mi!, sec!) };
  };
  // Offset of the zone from UTC at an instant (whole seconds).
  const offsetAt = (instant: number): number => wall(instant).asUtc - Math.floor(instant / 1000) * 1000;
  // The instant at which the zone's wall clock reads 00:00 on the given date.
  const midnight = (y: number, m: number, d: number): number => {
    const guess = Date.UTC(y, m - 1, d);
    const first = guess - offsetAt(guess);
    return guess - offsetAt(first);
  };
  const today = wall(now.getTime());
  return { start: midnight(today.y, today.m, today.d), end: midnight(today.y, today.m, today.d + 1) };
}
