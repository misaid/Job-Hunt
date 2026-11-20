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

/** The calendar day (YYYY-MM-DD) of an instant in a zone; an empty zone follows the host zone. */
export function dayInZone(at: Date, timeZone: string): string {
  const zone = timeZone.trim();
  const format = (tz: string | undefined): string => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(at);
  try {
    return format(zone === '' ? undefined : zone);
  } catch {
    return format('UTC');
  }
}
