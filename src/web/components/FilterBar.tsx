import type { ReactNode } from 'react';
import { Search, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { formatCount } from '@/lib/format';
import { toneFor } from '@/lib/status-tone';
import { cn } from '@/lib/utils';

export interface FilterOption {
  value: string;
  label: string;
  count: number;
  /** A `status-<x>` key from status-tone.ts, so the chip matches its badge elsewhere. Defaults to the primary fill. */
  tone?: string;
}

export interface FilterGroup {
  key: string;
  label: string;
  options: FilterOption[];
  active: ReadonlySet<string>;
  onToggle: (value: string) => void;
}

export interface FilterBarProps {
  search: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder: string;
  groups?: FilterGroup[];
  matched: number;
  total: number;
  noun: string;
  onClear: () => void;
  className?: string;
  /** Phone-only classes for each chip row, for views that need the shared scroller to wrap instead. */
  chipRowClassName?: string;
  /**
   * Phone only: fold every group's chips into one sideways-scrolling row with a faded edge cue, keeping the group names
   * for screen readers. Desktop still gets one row per group. Off by default so other views keep their current layout.
   */
  compactPhoneFilters?: boolean;
  /** Trailing controls for this view's own table, e.g. an export button. */
  actions?: ReactNode;
}

/** A search box plus toggleable status/type chips, with a live match count. */
export function FilterBar({
  search,
  onSearchChange,
  searchPlaceholder,
  groups = [],
  matched,
  total,
  noun,
  onClear,
  className,
  chipRowClassName,
  compactPhoneFilters = false,
  actions,
}: FilterBarProps) {
  const anyActive = search.trim() !== '' || groups.some((group) => group.active.size > 0);
  const compact = compactPhoneFilters && groups.length > 0;
  // Dissolving the group wrappers on a phone lets all their chips share one scroller; on desktop they stay full-width rows.
  const groupRowClass = compact
    ? cn('scroll-row flex basis-full flex-wrap items-center gap-1.5', chipRowClassName, 'max-md:contents')
    : cn('scroll-row flex basis-full flex-wrap items-center gap-1.5', chipRowClassName);
  // On a consolidated phone row the same word can sit in two groups (e.g. "Connected" as a status and as a
  // relationship), which reads as contradictory. Disambiguate any label that appears in more than one group
  // by suffixing its group, phone-only; desktop keeps its plain labels and its own rows untouched.
  const labelCounts = compact
    ? groups.reduce<Map<string, number>>((acc, group) => {
        for (const option of group.options) acc.set(option.label, (acc.get(option.label) ?? 0) + 1);
        return acc;
      }, new Map())
    : null;
  const chipLabel = (label: string, groupLabel: string): string =>
    compact && labelCounts!.get(label)! > 1 ? `${label} (${groupLabel})` : label;
  const groupRows = groups.map((group) => (
    <div key={group.key} data-filter-group={group.key} className={groupRowClass}>
      <span className={cn('text-[11px] font-bold text-muted-foreground first-letter:uppercase', compact && 'max-md:sr-only')}>
        {group.label}
      </span>
      {group.options.map((option) => {
        const active = group.active.has(option.value);
        const tone = option.tone ? toneFor(option.tone) : undefined;
        return (
          <button
            key={option.value}
            type="button"
            data-filter-chip={`${group.key}:${option.value}`}
            aria-label={chipLabel(option.label, group.label)}
            aria-pressed={active}
            onClick={() => group.onToggle(option.value)}
            className={cn(
              'filter-chip inline-flex min-h-7 items-center gap-1.5 rounded-full py-0.5 pl-2.5 pr-1 text-[11px] font-semibold pointer-coarse:min-h-11 pointer-coarse:pl-3.5 pointer-coarse:pr-1.5 pointer-coarse:text-xs',
              compact && 'max-md:shrink-0',
              active
                // Selected: the fill carries the tone (the accent by default). On phones a matching inset
                // ring makes the applied chip unmistakable; desktop classes are untouched.
                ? cn(
                    tone ?? 'bg-primary text-primary-foreground',
                    'max-md:ring-2 max-md:ring-inset max-md:ring-current'
                  )
                : 'bg-surface-2 text-ink-muted shadow-[inset_0_0_0_1px_var(--jh-line)] hover:bg-accent hover:text-accent-foreground'
            )}
          >
            {option.label}
            <span className={cn('inline-flex min-w-5 items-center justify-center rounded-full px-1.5 text-[10px] font-bold leading-4 tabular-nums pointer-coarse:min-w-6 pointer-coarse:text-[11px] pointer-coarse:leading-5', active ? 'bg-current/15' : 'bg-surface text-ink-muted')}>{formatCount(option.count)}</span>
          </button>
        );
      })}
    </div>
  ));
  return (
    <div className={cn('filter-bar surface-card page-bar', className)}>
      <div className="flex basis-full flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1 max-sm:basis-full">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 pointer-coarse:h-4 pointer-coarse:w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            value={search}
            placeholder={searchPlaceholder}
            onChange={(event) => onSearchChange(event.target.value)}
            className="h-9 rounded-xl bg-surface-2 pl-8 text-sm shadow-none pointer-coarse:h-11 pointer-coarse:pl-9"
            data-filter-search
          />
        </div>
        <span className="result-count shrink-0 text-xs text-muted-foreground">
          {/* Desktop keeps the full "matched of total" rollup. It is hidden on phones so the shorter
             single label below stays grouped with the filter row instead of reading as disconnected microcopy. */}
          <span className="max-md:hidden">{formatCount(matched)} of {formatCount(total)} {noun}</span>
          {/* Phone: one clear label ("3 campaigns") rather than "3 of 3 campaigns" split from the filters. */}
          <span className="hidden max-md:inline">{formatCount(matched)} {noun}</span>
        </span>
        {anyActive ? (
          <button
            type="button"
            data-filter-clear
            onClick={onClear}
            className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground pointer-coarse:min-h-11 pointer-coarse:px-1"
          >
            <X className="h-3 w-3" aria-hidden="true" />
            Clear
          </button>
        ) : null}
        {actions ? <div data-filter-actions className="flex basis-full flex-wrap items-center gap-1.5 sm:basis-auto sm:shrink-0 sm:flex-nowrap">{actions}</div> : null}
      </div>
      {compact ? (
        // One scroller on a phone; the wrappers above dissolve into it and .scroll-row fades its trailing edge.
        <div data-filter-chip-strip className="scroll-row flex basis-full flex-wrap items-center gap-1.5 md:contents">
          {groupRows}
        </div>
      ) : groupRows}
    </div>
  );
}
