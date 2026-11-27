import { Check, Clock, TriangleAlert } from 'lucide-react';
import { NumberTicker } from '@/components/NumberTicker';
import { PixelLoader } from '@/components/PixelLoader';
import { StatusPill } from '@/components/Chip';
import { STATE_LABELS } from '@/lib/scheduled';
import { cn } from '@/lib/utils';
import type { ScheduledTaskState } from '../../shared/api-contract';

export type TaskState = ScheduledTaskState;

export interface TaskRowProps {
  state: TaskState;
  title: string;
  /** A short muted tag after the title, such as the schedule. */
  meta?: string;
  /** The step line: what the task is doing now, or how it last ended. */
  step: string;
  /** The counter "done/total". Leave both out for "n/a". */
  done?: number;
  total?: number;
  /** Said to screen readers and shown as a tooltip next to the counter. */
  counterLabel?: string;
  /** A tighter row with no state pill, for lists inside another card. */
  compact?: boolean;
  id?: string;
}

const count = (n: number): string => String(Math.round(n));

/** The state glyph sits in the same soft/ink tile the Insights tiles use, so each state keeps one hue in both themes. */
const GLYPH_TONE: Record<TaskState, string> = {
  running: 'bg-accent text-accent-foreground',
  done: 'bg-mint-soft text-mint-ink',
  failed: 'bg-coral-soft text-coral-ink',
  waiting: 'bg-sun-soft text-sun-ink',
};

function Glyph({ state }: { state: TaskState }) {
  return (
    <span aria-hidden="true" data-glyph={state} className={cn('tone-tile', GLYPH_TONE[state])}>
      {state === 'running' ? <PixelLoader size="sm" /> : state === 'done' ? <Check strokeWidth={3} /> : state === 'failed' ? <TriangleAlert /> : <Clock />}
    </span>
  );
}

/**
 * One live task: a glyph for its state, a title, a step line and a counter. Read-only on purpose, there is nothing to press.
 * Render it inside a list; it is the `li`. The state is also said in words (sr-only) so colour never carries it alone.
 */
export function TaskRow({ state, title, meta, step, done, total, counterLabel, compact = false, id }: TaskRowProps) {
  const counted = done !== undefined && total !== undefined && total > 0 ? { done, total } : null;
  return (
    <li
      data-task-state={state}
      {...(id === undefined ? {} : { 'data-task-id': id })}
      className={cn('flex items-center gap-3', compact ? 'py-1.5' : 'rounded-2xl bg-surface-2 px-3 py-2.5')}
    >
      <Glyph state={state} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2 text-sm font-bold text-ink">
          <span>{title}</span>
          <span className="sr-only">{STATE_LABELS[state]}</span>
          {meta === undefined ? null : <span className="text-xs font-medium text-ink-muted">{meta}</span>}
        </p>
        <p className="mt-0.5 text-xs leading-snug text-ink-muted [overflow-wrap:anywhere]">{step}</p>
      </div>
      <span data-task-count title={counterLabel} className={cn('shrink-0 text-sm font-bold tabular-nums', counted !== null && counted.done === 0 ? 'text-ink-muted' : 'text-ink')}>
        {counted === null ? <span className="font-medium text-ink-muted">n/a</span> : <><NumberTicker value={counted.done} format={count} />/{counted.total}</>}
        {counterLabel === undefined || counted === null ? null : <span className="sr-only">, {counterLabel}</span>}
      </span>
      {compact ? null : <span aria-hidden="true" className="max-sm:hidden"><StatusPill status={state} label={STATE_LABELS[state]} /></span>}
    </li>
  );
}
