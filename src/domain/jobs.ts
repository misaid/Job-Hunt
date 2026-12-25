import { DAY_MS } from '../config.js';
import type { RawJob } from '../types.js';

/** The window a search covers unless the caller asks for another. */
export const DEFAULT_POSTED_WITHIN_DAYS = 7;

export interface JobSelection {
  jobs: RawJob[];
  hiddenRemote: number;
  /** Non-remote postings older than the window. */
  droppedStale: number;
  /** Kept postings whose age could not be read, so the window could not be checked for them. */
  undated: number;
}

function byRecency(a: RawJob, b: RawJob): number {
  if (a.postedAt && b.postedAt) {
    if (a.postedAt === b.postedAt) return 0;
    return a.postedAt < b.postedAt ? 1 : -1;
  }
  if (a.postedAt) return -1;
  if (b.postedAt) return 1;
  return 0;
}

interface Window { postedWithinDays?: number; now?: Date }

/** Whether a posting belongs in the results: not fully remote, and not older than the window. A posting with no readable date passes. */
export function isWantedJob(job: RawJob, window: Window = {}): boolean {
  if (job.workplaceType === 'remote') return false;
  if (window.postedWithinDays === undefined || window.now === undefined || job.postedAt === null) return true;
  return Date.parse(job.postedAt) >= window.now.getTime() - window.postedWithinDays * DAY_MS;
}

/**
 * The requirement is a guarantee, not a preference: fully-remote postings never
 * reach the caller, postings older than the window never do either (when a window
 * is given), and the newest are first. All are enforced here rather than trusted
 * to LinkedIn's facets, and all are pure so they are testable alone. A posting whose
 * age cannot be read is kept and counted, never silently dropped.
 */
export function selectRecentJobs(jobs: RawJob[], opts: Window & { limit?: number } = {}): JobSelection {
  const hiddenRemote = jobs.filter((job) => job.workplaceType === 'remote').length;
  const local = jobs.filter((job) => job.workplaceType !== 'remote');
  const fresh = local.filter((job) => isWantedJob(job, opts));
  const ordered = fresh.sort(byRecency);
  const returned = opts.limit === undefined ? ordered : ordered.slice(0, opts.limit);
  return {
    jobs: returned,
    hiddenRemote,
    droppedStale: local.length - fresh.length,
    undated: returned.filter((job) => job.postedAt === null).length,
  };
}
