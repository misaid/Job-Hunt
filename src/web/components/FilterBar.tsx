import { useState, type ReactNode } from 'react';
import { ListFilter, Search, SlidersHorizontal, X } from 'lucide-react';
import { BottomSheet } from '@/components/BottomSheet';
import { Input } from '@/components/ui/input';
import { formatCount } from '@/lib/format';
import { useIsPhone } from '@/lib/media';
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
  actions,
}: FilterBarProps) {
  const anyActive = search.trim() !== '' || groups.some((group) => group.active.size > 0);
  const phone = useIsPhone();
  if (phone) {
    return <PhoneFilterBar search={search} onSearchChange={onSearchChange} groups={groups} matched={matched} total={total} noun={noun} onClear={onClear} anyActive={anyActive} actions={actions} className={className} />;
  }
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
          {formatCount(matched)} of {formatCount(total)} {noun}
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
      {groups.map((group) => (
        <div key={group.key} data-filter-group={group.key} className="scroll-row flex basis-full flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold text-muted-foreground first-letter:uppercase">{group.label}</span>
          {group.options.map((option) => {
            const active = group.active.has(option.value);
            const tone = option.tone ? toneFor(option.tone) : undefined;
            return (
              <button
                key={option.value}
                type="button"
                data-filter-chip={`${group.key}:${option.value}`}
                aria-pressed={active}
                onClick={() => group.onToggle(option.value)}
                className={cn(
                  'filter-chip inline-flex min-h-7 items-center gap-1.5 rounded-full py-0.5 pl-2.5 pr-1 text-[11px] font-semibold pointer-coarse:min-h-11 pointer-coarse:pl-3.5 pointer-coarse:pr-1.5 pointer-coarse:text-xs',
                  active
                    // Selected: the fill carries the tone (the accent by default). No halo or lift.
                    ? (tone ?? 'bg-primary text-primary-foreground')
                    : 'bg-surface-2 text-ink-muted shadow-[inset_0_0_0_1px_var(--jh-line)] hover:bg-accent hover:text-accent-foreground'
                )}
              >
                {option.label}
                <span className={cn('inline-flex min-w-5 items-center justify-center rounded-full px-1.5 text-[10px] font-bold leading-4 tabular-nums pointer-coarse:min-w-6 pointer-coarse:text-[11px] pointer-coarse:leading-5', active ? 'bg-current/15' : 'bg-surface text-ink-muted')}>{formatCount(option.count)}</span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/**
 * Phone: the search field and one Filter button on a single 44px row. The status and relationship chips (two rows that ran
 * off the screen edge) and the page's own actions live in a bottom sheet, so the list starts right under the search. A
 * line with the match count and Clear shows only while something narrows the list.
 */
function PhoneFilterBar({ search, onSearchChange, groups, matched, total, noun, onClear, anyActive, actions, className }: Omit<FilterBarProps, 'groups' | 'searchPlaceholder'> & { groups: FilterGroup[]; anyActive: boolean }) {
  const [open, setOpen] = useState(false);
  const chosen = groups.reduce((sum, group) => sum + group.active.size, 0);
  const hasSheet = groups.length > 0 || actions !== undefined;
  // With chips to choose, the sheet is a filter; with only a page's own controls (sort, export), it is its options.
  const sheetName = groups.length > 0 ? 'Filter' : 'Options';
  return (
    <div className={cn('filter-bar space-y-1.5', className)}>
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            value={search}
            placeholder={`Search ${noun}`}
            aria-label={`Search ${noun}`}
            onChange={(event) => onSearchChange(event.target.value)}
            className="h-11 rounded-xl bg-surface pl-9 text-sm shadow-[0_0_0_1px_var(--jh-line)]"
            data-filter-search
          />
        </div>
        {hasSheet ? (
          <button
            type="button"
            data-filter-open
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => setOpen(true)}
            className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-surface px-3.5 text-sm font-bold text-ink shadow-[0_0_0_1px_var(--jh-line)] outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {groups.length > 0 ? <ListFilter className="h-4 w-4" aria-hidden="true" /> : <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />}
            {sheetName}
            {chosen === 0 ? null : <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-bold leading-5 text-primary-foreground tabular-nums">{chosen}</span>}
          </button>
        ) : null}
      </div>
      {anyActive ? (
        <p role="status" className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
          <span className="result-count tabular-nums">{formatCount(matched)} of {formatCount(total)} {noun}</span>
          <button type="button" data-filter-clear onClick={onClear} className="inline-flex min-h-11 items-center gap-1 px-1 font-bold text-ink">
            <X className="h-3 w-3" aria-hidden="true" />
            Clear
          </button>
        </p>
      ) : null}
      <BottomSheet open={open} onClose={() => setOpen(false)} label={sheetName} title={sheetName}>
        <div className="space-y-4 pb-2">
          {groups.map((group) => (
            <div key={group.key} data-filter-group={group.key}>
              <p className="px-1 pb-1.5 text-xs font-bold text-muted-foreground first-letter:uppercase">{group.label}</p>
              <div className="flex flex-wrap gap-2">
                {group.options.map((option) => {
                  const active = group.active.has(option.value);
                  const tone = option.tone ? toneFor(option.tone) : undefined;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      data-filter-chip={`${group.key}:${option.value}`}
                      aria-pressed={active}
                      onClick={() => group.onToggle(option.value)}
                      className={cn(
                        'inline-flex min-h-11 items-center gap-2 rounded-full pl-4 pr-2.5 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        active ? (tone ?? 'bg-primary text-primary-foreground') : 'bg-surface-2 text-ink shadow-[inset_0_0_0_1px_var(--jh-line)]',
                      )}
                    >
                      {option.label}
                      <span className={cn('inline-flex min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-bold leading-5 tabular-nums', active ? 'bg-current/15' : 'bg-surface text-ink-muted')}>{formatCount(option.count)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          {actions === undefined ? null : <div data-filter-actions className="flex flex-wrap items-center gap-2 border-t border-line pt-3">{actions}</div>}
        </div>
        <div className="flex items-center gap-2 border-t border-line pt-3">
          <button type="button" disabled={!anyActive} onClick={onClear} className="inline-flex h-11 flex-1 items-center justify-center rounded-xl bg-surface-2 text-sm font-bold text-ink outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">Clear all</button>
          <button type="button" onClick={() => setOpen(false)} className="inline-flex h-11 flex-[2] items-center justify-center rounded-xl bg-primary text-sm font-bold text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">Show {formatCount(matched)} {noun}</button>
        </div>
      </BottomSheet>
    </div>
  );
}
