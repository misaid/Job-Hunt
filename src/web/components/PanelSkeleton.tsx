import type { CSSProperties } from 'react';

export type SkeletonVariant = 'board' | 'people' | 'generic';

/** A bar or tile of the ghost layout. Colour comes from the .skeleton tokens in index.css, so both themes follow. */
function Bar({ className = '' }: { className?: string }) {
  return <span className={`sk block ${className}`} />;
}

/** Each sweeping card or row starts a little after the one before it, so the light travels down the page. */
const lag = (n: number): CSSProperties => ({ '--i': n } as CSSProperties);

/** Ghost cards per lane: the board never has the same count twice, so this one does not look stamped. */
const LANES = [3, 2, 3, 2, 1];
const NAME_WIDTHS = ['w-32', 'w-24', 'w-36', 'w-28', 'w-20', 'w-32', 'w-24', 'w-28'];
const CHIP_WIDTHS = ['w-20', 'w-16', 'w-24', 'w-14', 'w-20'];

function BoardSkeleton() {
  return (
    <div data-skeleton="board" className="skeleton space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Bar className="h-9 w-40 rounded-xl" />
        <span className="flex-1" />
        <Bar className="h-9 w-56 rounded-xl max-sm:hidden" />
        <Bar className="h-9 w-36 rounded-xl" />
      </div>
      {/* Phone: one lane at a time under a stage switcher. */}
      <Bar className="h-9 w-full rounded-xl md:hidden" />
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
        {LANES.map((cards, lane) => (
          <div key={lane} className={`min-h-40 rounded-2xl bg-surface-2 p-2.5 ${lane === 0 ? '' : 'max-md:hidden'}`}>
            <div className="mb-2 flex items-center gap-2 px-1 max-md:hidden">
              <Bar className="h-2.5 w-2.5 rounded-full" />
              <Bar className="h-4 w-20 rounded-full" />
              <Bar className="h-4 w-6 rounded-full" />
            </div>
            {Array.from({ length: cards }, (_, k) => (
              <div key={k} style={lag(lane + k)} className="sk-sweep mb-2.5 rounded-2xl bg-surface p-3 shadow-sm">
                <div className="mb-2.5 flex items-center gap-2">
                  <Bar className="h-7 w-7 shrink-0 rounded-lg" />
                  <Bar className="h-3 w-2/3 rounded-full" />
                </div>
                <Bar className="h-3.5 w-5/6 rounded-full" />
                <Bar className="mt-1.5 h-3.5 w-1/2 rounded-full" />
                <Bar className="mt-3 h-6 w-20 rounded-full" />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function PeopleSkeleton() {
  return (
    <div data-skeleton="people" className="skeleton space-y-2.5">
      <div className="space-y-3 rounded-2xl bg-surface p-3">
        <div className="flex items-center gap-2">
          <Bar className="h-8 min-w-0 flex-1 rounded-lg" />
          <Bar className="h-3 w-24 rounded-full max-sm:hidden" />
          <Bar className="h-8 w-24 rounded-lg" />
        </div>
        {[5, 3].map((count, group) => (
          <div key={group} className="flex items-center gap-1.5 overflow-hidden">
            <Bar className="h-3 w-12 shrink-0 rounded-full" />
            {Array.from({ length: count }, (_, k) => <Bar key={k} className={`h-6 shrink-0 rounded-full ${CHIP_WIDTHS[k % CHIP_WIDTHS.length]}`} />)}
          </div>
        ))}
      </div>
      <div className="overflow-hidden rounded-2xl bg-surface">
        {NAME_WIDTHS.map((width, row) => (
          <div key={row} style={lag(row)} className="sk-sweep flex items-center gap-3 border-b border-line px-3 py-2.5 last:border-b-0">
            <Bar className="h-8 w-8 shrink-0 rounded-full" />
            <div className="min-w-0 flex-1 space-y-1.5 md:w-1/5 md:flex-none">
              <Bar className={`h-3 rounded-full ${width}`} />
              <Bar className="h-2.5 w-20 rounded-full md:hidden" />
            </div>
            <Bar className="h-3 min-w-0 flex-1 rounded-full max-md:hidden" />
            <Bar className="h-3 w-20 shrink-0 rounded-full max-md:hidden" />
            <Bar className="h-5 w-16 shrink-0 rounded-full" />
            <Bar className="h-5 w-8 shrink-0 rounded-md" />
          </div>
        ))}
      </div>
    </div>
  );
}

function GenericSkeleton() {
  return (
    <div data-skeleton="generic" className="skeleton space-y-4">
      <Bar className="h-7 w-48 rounded-lg" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((n) => (
          <div key={n} style={lag(n)} className="sk-sweep space-y-3 rounded-2xl bg-surface p-4 shadow-sm">
            <div className="flex items-center gap-2.5">
              <Bar className="h-8 w-8 shrink-0 rounded-lg" />
              <Bar className="h-3.5 w-2/3 rounded-full" />
            </div>
            <Bar className="h-3 w-full rounded-full" />
            <Bar className="h-3 w-4/5 rounded-full" />
            <Bar className="h-6 w-20 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Ghost layout shown while a view loads: the same bones as the real thing (lanes and cards, a filter bar and rows,
 * plain cards), so the page does not jump when the content lands. Purely visual and hidden from assistive tech;
 * the panel around it carries the status text.
 */
export function PanelSkeleton({ variant = 'generic' }: { variant?: SkeletonVariant }) {
  return (
    <div aria-hidden="true">
      {variant === 'board' ? <BoardSkeleton /> : variant === 'people' ? <PeopleSkeleton /> : <GenericSkeleton />}
    </div>
  );
}
