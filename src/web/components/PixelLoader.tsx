import type { CSSProperties } from 'react';
import { formatElapsed, useSlowLoad } from '@/lib/elapsed';
import { cn } from '@/lib/utils';

const SIDE = 4;
const DISTANCES = Array.from({ length: SIDE * SIDE }, (_, i) => Math.hypot((i % SIDE) - (SIDE - 1) / 2, Math.floor(i / SIDE) - (SIDE - 1) / 2));
const FARTHEST = Math.max(...DISTANCES);

export type PixelLoaderSize = 'xs' | 'sm' | 'md';
const SIZES: Record<PixelLoaderSize, CSSProperties> = {
  xs: { '--px-cell': '2px', '--px-gap': '1px', '--px-r': '0.5px' } as CSSProperties,
  sm: { '--px-cell': '3px', '--px-gap': '1px', '--px-r': '1px' } as CSSProperties,
  md: { '--px-cell': '6px', '--px-gap': '2px', '--px-r': '2px' } as CSSProperties,
};

export function PixelLoader({ size = 'md', className }: { size?: PixelLoaderSize; className?: string }) {
  return (
    <span aria-hidden="true" data-pixel-loader className={cn('px-grid', className)} style={SIZES[size]}>
      {DISTANCES.map((distance, i) => (
        <span key={i} className="px-cell" style={{ '--d': distance.toFixed(2), '--o': (1 - 0.6 * (distance / FARTHEST)).toFixed(2) } as CSSProperties} />
      ))}
    </span>
  );
}

export function SlowLoadNotice({ label }: { label: string }) {
  const elapsed = useSlowLoad(true);
  if (elapsed === null) return null;
  return (
    <div data-slow-load className="pointer-events-none absolute inset-x-0 top-6 z-10 flex justify-center px-4">
      <span className="sr-only">Still loading {label.toLowerCase()}.</span>
      <div aria-hidden="true" className="swap-in surface-card flex max-w-full items-center gap-3 rounded-2xl bg-surface px-4 py-2.5 text-sm text-ink-muted">
        <PixelLoader className="text-accent-foreground" />
        <span className="truncate">Still loading {label.toLowerCase()}</span>
        <b data-elapsed className="min-w-[3ch] text-right tabular-nums text-ink">{formatElapsed(elapsed)}</b>
      </div>
    </div>
  );
}
