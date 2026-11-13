/** A stable short date (e.g. "Oct 19, 2026"), for a column next to a relative age. */
export function formatDate(at: string | null): string {
  if (at === null) return '';
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '';
  // Fixed timezone: these timestamps are midnight UTC for scraped data, and a
  // local rendering would call it the previous day west of Greenwich.
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

/** A day bucket such as "2026-11-07" as "Nov 7". Anything else (a company, a variant) is returned as it is. */
export function formatBucket(bucket: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(bucket)) return bucket;
  const date = new Date(`${bucket}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return bucket;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** Never renders NaN or Infinity: a chart label is not worth a broken number. */
export function formatCount(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Math.round(value).toLocaleString('en-US');
}

export function formatPercent(value: number): string {
  if (!Number.isFinite(value)) return '0%';
  return `${Math.round(value)}%`;
}

/** 0-23 as a 12-hour clock label, e.g. 22 -> "10pm", 0 -> "12am". */
export function formatHour(hour: number): string {
  const normalized = ((hour % 24) + 24) % 24;
  const period = normalized < 12 ? 'am' : 'pm';
  const twelve = normalized % 12 === 0 ? 12 : normalized % 12;
  return `${twelve}${period}`;
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function unit(count: number, name: string): string {
  return `${count} ${name}${count === 1 ? '' : 's'}`;
}

export function formatAge(at: string, now: Date): string {
  const then = new Date(at);
  if (Number.isNaN(then.getTime())) return '';
  const delta = now.getTime() - then.getTime();
  const future = delta < 0;
  const magnitude = Math.abs(delta);
  const phrase = magnitude < MINUTE ? 'just now'
    : magnitude < HOUR ? unit(Math.round(magnitude / MINUTE), 'minute')
    : magnitude < DAY ? unit(Math.round(magnitude / HOUR), 'hour')
    : unit(Math.round(magnitude / DAY), 'day');
  if (phrase === 'just now') return phrase;
  return future ? `in ${phrase}` : `${phrase} ago`;
}
