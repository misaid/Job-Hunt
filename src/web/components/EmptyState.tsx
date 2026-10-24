import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  description?: string;
  className?: string;
}

/**
 * The whole-page empty state — a tab with no data at all, not a filtered-down
 * result. A bare line of muted text read as unfinished on a wide screen: one
 * sentence floating with nothing around it. This gives every such screen the
 * same quiet, deliberate shape (icon, heading, one line of help) instead of
 * leaving each view to invent its own.
 */
export function EmptyState({ icon, title, description, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'empty-state flex flex-col items-center gap-2.5 rounded-xl border border-dashed bg-muted/20 px-6 py-16 text-center',
        className
      )}
    >
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground [&_svg]:h-5 [&_svg]:w-5">
        {icon}
      </span>
      <p className="text-sm font-medium">{title}</p>
      {description === undefined ? null : (
        <p className="max-w-sm text-xs text-muted-foreground">{description}</p>
      )}
    </div>
  );
}
