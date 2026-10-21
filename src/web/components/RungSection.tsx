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
  /** Copy for an empty rung. Rendered instead of the children, never as blank space. */
  empty?: string;
  children?: ReactNode;
  footer?: ReactNode;
  className?: string;
}

/**
 * One rung of the ladder: a heading with a count, the entries, or a single
 * muted line when the rung is empty. A populated urgent rung gets the accent
 * edge, because it is work waiting on a person.
 */
export function RungSection({
  rung,
  heading,
  count,
  tone = 'normal',
  empty,
  children,
  footer,
  className,
}: RungSectionProps) {
  const urgent = tone === 'urgent' && count > 0;
  return (
    <section
      data-rung={rung}
      className={cn(
        'rung rounded-lg border bg-card p-2.5 shadow-sm',
        urgent ? 'accent border-l-4 border-l-amber-500' : '',
        className
      )}
    >
      <h2 className="mb-1.5 flex items-baseline gap-2 text-sm font-semibold">
        <span className="heading">{heading}</span>
        <span className="count text-xs font-normal text-muted-foreground">{formatCount(count)}</span>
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
