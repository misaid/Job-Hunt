import type { RawJob } from '../types.js';

/** How many cards LinkedIn puts on one results page; the `start` offset moves in these steps. */
export const JOB_PAGE_SIZE = 25;

/**
 * Reads result pages until there is nothing new. Page 0 is whatever `loadPage(0)` returns; the caller keeps its own
 * checks on that first page. It stops when a page adds no posting not already seen (an empty page, or LinkedIn
 * ignoring the offset and serving the same cards again), at `maxPages`, or once `limit` cards that `counts` accepts
 * (all of them by default) are in hand. A page after the first that fails ends the read and keeps what was
 * collected; a failure on the first page is the caller's to see.
 */
export async function collectJobCards(opts: {
  loadPage: (start: number) => Promise<string>;
  parse: (html: string) => RawJob[];
  limit?: number;
  /** Which cards count toward `limit`, so cards the caller will discard do not end paging early. */
  counts?: (card: RawJob) => boolean;
  maxPages?: number;
  pace?: () => Promise<void>;
}): Promise<RawJob[]> {
  const maxPages = opts.maxPages ?? 4;
  const seen = new Map<string, RawJob>();
  for (let page = 0; page < maxPages; page += 1) {
    if (page > 0) await opts.pace?.();
    const before = seen.size;
    let html: string;
    try {
      html = await opts.loadPage(page * JOB_PAGE_SIZE);
    } catch (err) {
      if (page === 0) throw err;
      break;
    }
    for (const card of opts.parse(html)) {
      if (!seen.has(card.postingId)) seen.set(card.postingId, card);
    }
    if (seen.size === before) break;
    if (opts.limit !== undefined && [...seen.values()].filter(opts.counts ?? (() => true)).length >= opts.limit) break;
  }
  return [...seen.values()];
}
