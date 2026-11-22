import { CalendarClock } from 'lucide-react';
import { TaskRow } from '@/components/TaskRow';
import { SlowLoadNotice } from '@/components/PixelLoader';
import { describeSchedule, routineTitle, taskCounter, taskStep } from '@/lib/scheduled';
import type { EndpointResult } from '@/lib/api';
import type { ScheduledPayload, ScheduledTaskRow } from '../../shared/api-contract';

/** The rows for a list of scheduled tasks, or the empty state. Read-only: no row has a button. `compact` is the tight version inside another card. */
export function ScheduledTaskList({ tasks: all, now, compact = false }: { tasks: readonly ScheduledTaskRow[]; now: Date; compact?: boolean }) {
  // Paused tasks are leftovers: they never run, so the list only shows the ones that do.
  const tasks = all.filter((task) => task.enabled);
  if (tasks.length === 0) {
    return compact
      ? <p data-scheduled-empty className="text-sm text-ink-muted">Nothing is scheduled.</p>
      : (
        <div data-scheduled-empty className="flex items-center gap-3 rounded-2xl bg-surface-2 px-4 py-4">
          <span aria-hidden="true" className="tone-tile bg-surface text-ink-muted"><CalendarClock /></span>
          <div className="min-w-0 text-sm">
            <p className="font-bold text-ink">Nothing is scheduled</p>
            <p className="mt-0.5 text-xs text-ink-muted">Ask Claude to schedule a routine.</p>
          </div>
        </div>
      );
  }
  return (
    <ul aria-label="Scheduled tasks" className={compact ? 'divide-y divide-line' : 'space-y-2'}>
      {tasks.map((task) => {
        const counter = taskCounter(task);
        return (
          <TaskRow
            key={task.id}
            id={task.id}
            state={task.state}
            title={routineTitle(task.routine)}
            meta={describeSchedule(task.schedule)}
            step={taskStep(task, now)}
            compact={compact}
            {...(counter === null ? {} : { done: counter.done, total: counter.total, counterLabel: counter.label })}
          />
        );
      })}
    </ul>
  );
}

/**
 * The "Scheduled tasks" block under the Limits form, in the same two-column shape as the form's own groups. It takes the result
 * of one fetch the hub already made, so the Your data pane can show the same rows without asking again.
 */
export function ScheduledTasksSection({ result, now }: { result: EndpointResult<ScheduledPayload>; now?: Date }) {
  const { data, error, loading, reload } = result;
  const at = now ?? new Date();
  return (
    <section aria-label="Scheduled tasks" data-scheduled className="surface-card grid gap-4 rounded-2xl bg-surface p-5 sm:p-6 md:grid-cols-[13rem_minmax(0,1fr)] md:gap-8">
      <div>
        <h2 className="text-base font-extrabold text-ink">Scheduled tasks</h2>
        <p className="mt-1 text-[13px] leading-snug text-ink-muted">Read-only list. Routines read and draft, never send.</p>
      </div>
      <div className="relative min-w-0">
        {data !== null ? (
          <ScheduledTaskList tasks={data.tasks} now={at} />
        ) : error !== null ? (
          <div role="status" className="flex flex-wrap items-center gap-3 rounded-2xl bg-coral-soft px-4 py-3 text-sm text-coral-ink">
            <span>Scheduled tasks could not load. {error}</span>
            <button type="button" className="rounded-xl bg-surface px-3 py-1 text-xs font-bold text-ink" onClick={reload}>Reload tasks</button>
          </div>
        ) : (
          <div role="status" aria-busy={loading} className="skeleton space-y-2">
            <span className="sr-only">Loading scheduled tasks…</span>
            {[0, 1].map((n) => <span key={n} aria-hidden="true" className="sk block h-14 rounded-2xl" />)}
            <SlowLoadNotice label="scheduled tasks" />
          </div>
        )}
      </div>
    </section>
  );
}
