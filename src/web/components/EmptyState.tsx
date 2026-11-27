import type { ReactNode } from 'react';
import { SearchX } from 'lucide-react';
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
        'empty-state enter-settle flex flex-col items-center gap-2.5 rounded-2xl bg-surface px-6 py-16 text-center',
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

/**
 * The empty result of a search or filter, as opposed to a tab with no data at all. It says what happened in one line and
 * offers the way out (the same reset as the filter bar's "clear"), so a dead end is one click from a list again.
 */
export function FilterEmptyState({ message, onClear, className }: { message: string; onClear: () => void; className?: string }) {
  return (
    <div
      data-filter-empty
      className={cn('enter-settle flex flex-col items-center gap-2.5 rounded-2xl bg-surface px-6 py-12 text-center ring-1 ring-line', className)}
    >
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-accent text-accent-foreground [&_svg]:h-5 [&_svg]:w-5">
        <SearchX aria-hidden="true" />
      </span>
      <p className="text-sm font-medium text-ink">{message}</p>
      <button
        type="button"
        data-filter-empty-clear
        onClick={onClear}
        className="inline-flex h-8 items-center rounded-xl bg-surface-2 px-3.5 text-xs font-bold text-ink shadow-[inset_0_0_0_1px_var(--jh-line)] hover:bg-accent hover:text-accent-foreground pointer-coarse:h-11 pointer-coarse:px-5"
      >
        Clear filters
      </button>
    </div>
  );
}
