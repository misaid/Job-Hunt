import { parseConnectionsHtml, type ConnectionRow } from './parsers.js';

export interface ConnectionsPageReader {
  content(): Promise<string>;
  scrollToBottom(): Promise<void>;
  pause(ms: number): Promise<void>;
}

/**
 * LinkedIn's Connections page renders only the first batch and lazy-loads more on scroll.
 * Scrolling the document (rather than a hard-coded container) works in both headless Chrome
 * and the regular-Chrome extension bridge.
 */
export const SCROLL_TO_BOTTOM_EXPRESSION =
  '(() => { const el = document.scrollingElement || document.documentElement; el.scrollTop = el.scrollHeight; return el.scrollTop; })()';

const CANDIDATE_MULTIPLIER = 1.5;
const MAX_SCROLLS = 12;
const STAGNANT_SCROLL_LIMIT = 2;
const SCROLL_PAUSE_MS = 300;

/**
 * Read enough of the Connections page to match the requested slugs. The 1.5x candidate
 * allowance leaves room for pending/unrendered profiles without turning discovery into an
 * unbounded crawl. Rows are accumulated because LinkedIn replaces the visible list as it
 * lazy-loads instead of only appending to it.
 */
export async function collectConnections(reader: ConnectionsPageReader, wantedSlugs: string[]): Promise<ConnectionRow[]> {
  const wanted = new Set(wantedSlugs.map((slug) => slug.toLowerCase()));
  if (wanted.size === 0) return [];

  const target = Math.max(1, Math.ceil(wanted.size * CANDIDATE_MULTIPLIER));
  const rows = new Map<string, ConnectionRow>();
  const ingest = (html: string): void => {
    for (const row of parseConnectionsHtml(html)) rows.set(row.profileSlug.toLowerCase(), row);
  };
  const missingSlug = (): boolean => [...wanted].some((slug) => !rows.has(slug));

  ingest(await reader.content());
  let stagnant = 0;
  for (let scrolls = 0; scrolls < MAX_SCROLLS && missingSlug() && rows.size < target; scrolls += 1) {
    const before = rows.size;
    await reader.scrollToBottom();
    await reader.pause(SCROLL_PAUSE_MS);
    ingest(await reader.content());
    stagnant = rows.size === before ? stagnant + 1 : 0;
    if (stagnant >= STAGNANT_SCROLL_LIMIT) break;
  }
  return [...rows.values()];
}
