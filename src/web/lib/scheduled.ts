import { formatAge } from './format.js';
import type { RoutineName } from '../../types.js';
import type { ScheduledTaskRow, ScheduledTaskState } from '../../shared/api-contract.js';

export const ROUTINE_TITLES: Record<RoutineName, string> = {
  connection_review: 'Connection review',
  reply_review: 'Reply review',
  follow_up_review: 'Follow-up review',
  daily_briefing: 'Daily briefing',
  draft_generation: 'Draft generation',
};

export const STATE_LABELS: Record<ScheduledTaskState, string> = { running: 'Running', done: 'Done', failed: 'Failed', waiting: 'Waiting' };

export const routineTitle = (routine: string): string => ROUTINE_TITLES[routine as RoutineName] ?? routine.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** "Daily at 9:00 am", "Weekdays at 5:30 pm". */
export function describeSchedule(schedule: ScheduledTaskRow['schedule']): string {
  const hour = ((schedule.hour % 24) + 24) % 24;
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  const minute = String(schedule.minute).padStart(2, '0');
  return `${schedule.weekdaysOnly === true ? 'Weekdays' : 'Daily'} at ${twelve}:${minute} ${hour < 12 ? 'am' : 'pm'}`;
}

/** The one line under a task's title: what it is doing, or how its last run ended, or when it runs next. */
export function taskStep(task: ScheduledTaskRow, now: Date): string {
  const { latest } = task;
  if (task.state === 'running' && latest !== null) {
    const age = formatAge(latest.startedAt, now);
    return `${age === '' ? 'Running now' : `Started ${age}`}${latest.attempt > 1 ? `, attempt ${latest.attempt}` : ''}`;
  }
  if (task.state === 'done' && latest !== null) {
    const age = formatAge(latest.endedAt ?? latest.startedAt, now);
    return `${latest.summary ?? 'Finished'}${age === '' ? '' : ` · ${age}`}`;
  }
  if (task.state === 'failed' && latest !== null) {
    const age = formatAge(latest.endedAt ?? latest.startedAt, now);
    return `${latest.error ?? 'The last run failed'}${age === '' ? '' : ` · ${age}`}`;
  }
  if (!task.enabled) return 'Paused, it will not run until it is turned back on';
  if (latest !== null && latest.status === 'delayed' && latest.retryAt !== null) {
    const when = formatAge(latest.retryAt, now);
    return when === '' ? 'Waiting to retry' : `Waiting to retry ${when}`;
  }
  const next = formatAge(task.nextRunAt, now);
  return latest === null ? `Has not run yet${next === '' ? '' : `, first run ${next}`}` : `Next run ${next === '' ? 'n/a' : next}`;
}

/** The "12/15" counter: runs that succeeded out of the finished runs among the newest few. Null when nothing has finished. */
export function taskCounter(task: ScheduledTaskRow): { done: number; total: number; label: string } | null {
  const { ok, total } = task.recent;
  if (total === 0) return null;
  return { done: ok, total, label: `${ok} of the last ${total} finished ${total === 1 ? 'run' : 'runs'} succeeded` };
}
