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

/** A token count in short form: 850, 1.2k, 12k. Below 1000 the plain integer; 1000 to 9999 one decimal; from 10000 whole k. */
export function formatTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  const n = Math.round(value);
  if (n < 1000) return String(n);
  if (n < 10_000) {
    const tenths = Math.round(n / 100) / 10;
    return tenths >= 10 ? '10k' : `${tenths.toFixed(1)}k`;
  }
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${(Math.round(n / 100_000) / 10).toFixed(1)}M`;
}

/** Money with two decimals, always: "$0.31". */
export function formatUsd(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return `$${safe.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** A span of time held or waited: "420 ms", "4.2 s", "1 min 15 s", "1 h 31 min". */
export function formatDuration(ms: number): string {
  const safe = Number.isFinite(ms) && ms > 0 ? ms : 0;
  if (safe < 1000) return `${Math.round(safe)} ms`;
  if (safe < 60_000) return `${(safe / 1000).toFixed(1)} s`;
  const seconds = Math.round(safe / 1000);
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
  return `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} min`;
}

/**
 * The one line under a name on a phone: what they do, where. The headline is the most useful thing to know about a
 * person, so it leads; the company is added only when the headline does not already name it.
 */
export function phoneMeta(headline: string, company: string): string {
  const line = headline.trim();
  if (line === '') return company;
  if (company === '' || line.toLowerCase().includes(company.toLowerCase())) return line;
  return `${line} · ${company}`;
}
