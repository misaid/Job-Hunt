import type { JobPayload } from '../../shared/api-contract.js';

export type BoardStage = 'campaign_started' | 'applied' | 'phone_screen' | 'onsite' | 'offer';

export const STAGES: readonly { id: BoardStage; name: string }[] = [
  { id: 'campaign_started', name: 'Campaign started' },
  { id: 'applied', name: 'Applied' },
  { id: 'phone_screen', name: 'Phone screen' },
  { id: 'onsite', name: 'Onsite' },
  { id: 'offer', name: 'Offer' },
];

const stageIds = new Set<string>(STAGES.map((stage) => stage.id));

export const isBoardStage = (value: string | undefined): value is BoardStage => value !== undefined && stageIds.has(value);

const stamp = (job: JobPayload): number => {
  const at = job.appliedAt ?? job.postedAt;
  return at === null ? 0 : Date.parse(at) || 0;
};

/** Board columns, newest application first. Campaign started holds jobs with a campaign but no application yet. New, rejected, and cleared jobs are not on the board. */
export function groupByStage(jobs: readonly JobPayload[]): Record<BoardStage, JobPayload[]> {
  const groups: Record<BoardStage, JobPayload[]> = { campaign_started: [], applied: [], phone_screen: [], onsite: [], offer: [] };
  for (const job of jobs) {
    if (isBoardStage(job.status)) groups[job.status].push(job);
  }
  for (const stage of STAGES) groups[stage.id].sort((a, b) => stamp(b) - stamp(a));
  return groups;
}

/** Applications the person cleared. Postings skipped during search (never applied to) are not part of the board. */
export const isCleared = (job: JobPayload): boolean => job.status === 'skipped' && isBoardStage(job.previousStatus ?? undefined);

export const clearedJobs = (jobs: readonly JobPayload[]): JobPayload[] => jobs.filter(isCleared);

export function nextStage(status: string): BoardStage | null {
  const index = STAGES.findIndex((stage) => stage.id === status);
  return index < 0 ? null : STAGES[index + 1]?.id ?? null;
}

/** The column under the pointer at drop time, or null when it is not a column or is the one the card is already in. */
export function dropTarget(
  elements: readonly { dataset?: Record<string, string | undefined> }[],
  current: string,
): BoardStage | null {
  const stage = elements.find((element) => element.dataset?.stage !== undefined)?.dataset?.stage;
  return isBoardStage(stage) && stage !== current ? stage : null;
}

/** A copy of `jobs` with one job moved; clearing remembers where it came from. Used for optimistic updates and rollback. */
export function applyStageChange(jobs: readonly JobPayload[], id: string, status: string): JobPayload[] {
  return jobs.map((job) => {
    if (job.id !== id) return job;
    if (status === 'skipped') return { ...job, status, previousStatus: job.status === 'skipped' ? job.previousStatus : job.status };
    return { ...job, status, previousStatus: null };
  });
}

export function fitTone(fit: number | null): 'mint' | 'sun' | 'coral' | 'mute' {
  if (fit === null) return 'mute';
  if (fit >= 75) return 'mint';
  if (fit >= 50) return 'sun';
  return 'coral';
}

export const stageLabel = (status: string): string =>
  status === 'skipped' ? 'Archived' : STAGES.find((stage) => stage.id === status)?.name ?? status;

export interface TrackedWrite {
  /** False once a newer write for the same job has started, so a stale failure must not roll the card back. */
  isLatest: () => boolean;
  /** Runs `task` after every earlier write for this job has settled, so the server sees them in click order. */
  run: <T>(task: () => Promise<T>) => Promise<T>;
}

export function createWriteTracker(): { begin: (jobId: string) => TrackedWrite } {
  const tails = new Map<string, Promise<unknown>>();
  const counters = new Map<string, number>();
  return {
    begin(jobId) {
      const mine = (counters.get(jobId) ?? 0) + 1;
      counters.set(jobId, mine);
      return {
        isLatest: () => counters.get(jobId) === mine,
        run: <T>(task: () => Promise<T>): Promise<T> => {
          const result = (tails.get(jobId) ?? Promise.resolve()).then(task, task);
          tails.set(jobId, result.catch(() => undefined));
          return result;
        },
      };
    },
  };
}

/** Days an application can sit in Applied with no reply before the card turns sun-coloured. */
export const STALE_APPLIED_DAYS = 10;

export interface StageAge {
  days: number;
  /** "Applied · 12 days, no reply" */
  text: string;
  /** Applied for a while with nobody at the company answering. */
  stale: boolean;
}

/** How long a card has been in its stage. Null when the date is unknown or the stage is not worth ageing. */
export function stageAge(job: JobPayload, now: Date): StageAge | null {
  if (job.status !== 'applied' && job.status !== 'phone_screen' && job.status !== 'onsite') return null;
  const at = job.stageAt ?? (job.status === 'applied' ? job.appliedAt : null);
  if (at === null || at === undefined) return null;
  const started = Date.parse(at);
  if (Number.isNaN(started)) return null;
  const days = Math.max(0, Math.floor((now.getTime() - started) / 86_400_000));
  const name = stageLabel(job.status);
  const span = days === 0 ? 'today' : days === 1 ? '1 day' : `${days} days`;
  const noReply = job.status === 'applied' && job.replied === 0;
  return { days, text: `${name} · ${span}${noReply && days > 0 ? ', no reply' : ''}`, stale: noReply && days >= STALE_APPLIED_DAYS };
}
