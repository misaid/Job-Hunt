import type { JobPayload } from '../../shared/api-contract.js';

export type BoardStage = 'applied' | 'phone_screen' | 'onsite' | 'offer';

export const STAGES: readonly { id: BoardStage; name: string }[] = [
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

/** Board columns of applied jobs, newest application first. New, rejected, and cleared jobs are not on the board. */
export function groupByStage(jobs: readonly JobPayload[]): Record<BoardStage, JobPayload[]> {
  const groups: Record<BoardStage, JobPayload[]> = { applied: [], phone_screen: [], onsite: [], offer: [] };
  for (const job of jobs) {
    if (isBoardStage(job.status)) groups[job.status].push(job);
  }
  for (const stage of STAGES) groups[stage.id].sort((a, b) => stamp(b) - stamp(a));
  return groups;
}

export const clearedJobs = (jobs: readonly JobPayload[]): JobPayload[] => jobs.filter((job) => job.status === 'skipped');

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
  status === 'skipped' ? 'Cleared' : STAGES.find((stage) => stage.id === status)?.name ?? status;
