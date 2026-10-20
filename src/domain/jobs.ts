import type { RawJob } from '../types.js';

export interface JobSelection {
  jobs: RawJob[];
  hiddenRemote: number;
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

/**
 * The requirement is a guarantee, not a preference: fully-remote postings never
 * reach the caller, and the newest are first. Both are enforced here rather than
 * trusted to LinkedIn's facets, and both are pure so they are testable alone.
 */
export function selectRecentJobs(jobs: RawJob[], opts: { limit?: number } = {}): JobSelection {
  const hiddenRemote = jobs.filter((job) => job.workplaceType === 'remote').length;
  const ordered = jobs.filter((job) => job.workplaceType !== 'remote').sort(byRecency);
  return {
    jobs: opts.limit === undefined ? ordered : ordered.slice(0, opts.limit),
    hiddenRemote,
  };
}
