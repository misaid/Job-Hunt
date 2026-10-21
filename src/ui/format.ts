/** Never renders NaN or Infinity: a chart label is not worth a broken number. */
export function formatCount(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Math.round(value).toLocaleString('en-US');
}

export function formatPercent(value: number): string {
  if (!Number.isFinite(value)) return '0%';
  return `${Math.round(value)}%`;
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function unit(count: number, name: string): string {
  return `${count} ${name}${count === 1 ? '' : 's'}`;
}

/** A human age for a card, or an empty string when the timestamp is unusable. */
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
