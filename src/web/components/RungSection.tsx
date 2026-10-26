import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { formatCount } from '@/lib/format';

export type RungTone = 'urgent' | 'normal' | 'dense';

export interface RungSectionProps {
  /** The rung key, kept on the node so a section can be found in the markup. */
  rung: string;
  heading: string;
  count: number;
  tone?: RungTone;
  icon?: ReactNode;
  /** Copy for an empty rung. Rendered instead of the children, never as blank space. */
  empty?: string;
  /** A small control in the heading, e.g. a clear action for a to-do rung. */
  action?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  className?: string;
}

/**
 * One rung of the ladder: a heading with a count, the entries, or a single
 * muted line when the rung is empty. A populated urgent rung gets a warm
 * tint and a filled count badge, because it is work waiting on a person —
 * a 1px ring, not a heavy color bar, carries the urgency.
 */
export function RungSection({
  rung,
  heading,
  count,
  tone = 'normal',
  icon,
  empty,
  action,
  children,
  footer,
  className,
}: RungSectionProps) {
  const urgent = tone === 'urgent' && count > 0;
  return (
    <section
      data-rung={rung}
      className={cn(
        'rung rounded-xl border bg-card p-3.5 shadow-sm transition-colors',
        urgent ? 'accent border-amber-300/70 bg-amber-50/60 dark:border-amber-400/25 dark:bg-amber-400/[0.06]' : '',
        className
      )}
    >
      <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
        {icon === undefined ? null : (
          <span className={cn('heading-icon flex h-5 w-5 items-center justify-center', urgent ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground')}>
            {icon}
          </span>
        )}
        <span className="heading">{heading}</span>
        <span
          className={cn(
            'count ml-auto rounded-full px-1.5 py-0.5 text-[11px] font-medium tabular-nums',
            count > 0 ? 'bg-muted text-muted-foreground' : 'text-muted-foreground/60'
          )}
        >
          {formatCount(count)}
        </span>
        {action}
      </h2>
      {empty === undefined ? (
        <>
          {children}
          {footer === undefined ? null : <div className="mt-2">{footer}</div>}
        </>
      ) : (
        <p className="empty text-xs text-muted-foreground">{empty}</p>
      )}
    </section>
  );
}
