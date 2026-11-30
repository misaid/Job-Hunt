import type { RawJob } from '../types.js';

/** How many cards LinkedIn puts on one results page; the `start` offset moves in these steps. */
export const JOB_PAGE_SIZE = 25;

/**
 * Reads result pages until there is nothing new. Page 0 is whatever `loadPage(0)` returns; the caller keeps its own
 * checks on that first page. It stops when a page adds no posting not already seen (an empty page, or LinkedIn
 * ignoring the offset and serving the same cards again), at `maxPages`, or once `limit` unique cards are in hand.
 */
export async function collectJobCards(opts: {
  loadPage: (start: number) => Promise<string>;
  parse: (html: string) => RawJob[];
  limit?: number;
  maxPages?: number;
  pace?: () => Promise<void>;
}): Promise<RawJob[]> {
  const maxPages = opts.maxPages ?? 4;
  const seen = new Map<string, RawJob>();
  for (let page = 0; page < maxPages; page += 1) {
    if (page > 0) await opts.pace?.();
    const before = seen.size;
    for (const card of opts.parse(await opts.loadPage(page * JOB_PAGE_SIZE))) {
      if (!seen.has(card.postingId)) seen.set(card.postingId, card);
    }
    if (seen.size === before) break;
    if (opts.limit !== undefined && seen.size >= opts.limit) break;
  }
  return [...seen.values()];
}
