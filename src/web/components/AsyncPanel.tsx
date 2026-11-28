import { useEffect, type ReactNode } from 'react';
import { PanelSkeleton, type SkeletonVariant } from '@/components/PanelSkeleton';
import { SlowLoadNotice } from '@/components/PixelLoader';
import { useEndpoint, type EndpointResult } from '@/lib/api';

export type PanelState = 'loading' | 'error' | 'empty' | 'ready' | 'ready-with-error';

/** What a panel shows, from what the endpoint has produced so far. A payload already on screen always wins over a later failure. */
export function panelState(r: { data: unknown; error: string | null; loading: boolean }): PanelState {
  if (r.data !== null) return r.error === null ? 'ready' : 'ready-with-error';
  if (r.loading) return 'loading';
  return r.error === null ? 'empty' : 'error';
}

const box = 'rounded-2xl p-6 text-center text-sm';

function RetryButton({ onRetry }: { onRetry: () => void }) {
  return (
    <button type="button" className="rounded-xl bg-primary px-3 py-1.5 text-sm font-bold text-primary-foreground" onClick={onRetry}>
      Try again
    </button>
  );
}

/**
 * Fetches one endpoint and hands the payload to its view, or says why it could not. A new `reloadKey`
 * (or "Try again") refetches in place: the view stays mounted with its filters and scroll, and the
 * fresh payload replaces the old one when it arrives.
 */
export function AsyncPanel<T>({
  path,
  reloadKey,
  children,
  onLoaded,
  label = 'This view',
  keepPrevious,
  variant,
  remember,
}: {
  path: string;
  /** Changing it refetches the same path and keeps the current payload on screen meanwhile. */
  reloadKey?: number | string;
  children: (data: T) => ReactNode;
  onLoaded?: (data: T) => void;
  /** Names the view in the loading and error messages. */
  label?: string;
  /** Names the payload's shape. A changed `path` keeps a payload loaded under the same name on screen, dimmed and busy, until the new one arrives. */
  keepPrevious?: string;
  /** The ghost layout shown while loading. Defaults to plain cards. */
  variant?: SkeletonVariant;
  /** Show the last payload this path returned straight away on a return visit, and refresh it behind. For tabs. */
  remember?: boolean;
}) {
  const result = useEndpoint<T>(path, reloadKey, keepPrevious, remember === true);
  return <ResolvedPanel<T> result={result} {...(onLoaded === undefined ? {} : { onLoaded })} label={label} {...(keepPrevious === undefined ? {} : { keepPrevious })} {...(variant === undefined ? {} : { variant })}>{children}</ResolvedPanel>;
}

/**
 * The same states for a result the owner already fetches (one request for the summary, not two).
 * `keepPrevious` here only dims the view while it refreshes.
 */
export function ResolvedPanel<T>({
  result: { data, error, loading, reload },
  children,
  onLoaded,
  label = 'This view',
  keepPrevious,
  variant,
}: {
  result: EndpointResult<T>;
  children: (data: T) => ReactNode;
  onLoaded?: (data: T) => void;
  label?: string;
  keepPrevious?: string;
  variant?: SkeletonVariant;
}) {
  useEffect(() => {
    if (data !== null && onLoaded !== undefined) onLoaded(data);
  }, [data, onLoaded]);
  const state = panelState({ data, error, loading });

  if (state === 'loading') {
    return (
      // Held back 250ms and faded in (enter-late), so a fast answer never flashes a skeleton. The ghost layout is
      // hidden from assistive tech; the sr-only line is what a screen reader hears. A load that runs past 1.2s adds the pixel
      // loader and a running clock over the top of the skeleton (SlowLoadNotice renders nothing before then).
      <div role="status" aria-live="polite" aria-busy="true" className="enter-late relative">
        <span className="sr-only">Loading {label.toLowerCase()}…</span>
        <PanelSkeleton {...(variant === undefined ? {} : { variant })} />
        <SlowLoadNotice label={label} />
      </div>
    );
  }
  if (state === 'error') {
    return (
      <div role="alert" className={`${box} space-y-3 bg-coral-soft text-coral-ink`}>
        <p><b>{label} could not load.</b></p>
        <p className="text-xs">{error}</p>
        <RetryButton onRetry={reload} />
      </div>
    );
  }
  if (state === 'empty' || data === null) {
    return (
      <div role="status" aria-live="polite" className={`${box} bg-surface text-ink-muted`}>
        Nothing to show.
      </div>
    );
  }
  return (
    <div aria-busy={loading} className={`transition-opacity duration-200 ${keepPrevious !== undefined && loading ? 'opacity-60' : ''}`}>
      {state === 'ready-with-error' ? (
        <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-coral-soft px-3 py-2 text-sm text-coral-ink">
          <span>Could not refresh: {error}. Showing older data.</span>
          <RetryButton onRetry={reload} />
        </div>
      ) : null}
      {children(data)}
    </div>
  );
}
