import { useState, type ReactNode } from 'react';
import { Check, ChevronDown, ListFilter, Search, SlidersHorizontal, X } from 'lucide-react';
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
  actions?: ReactNode;
}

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
      <div className="contents">
        <div className="relative w-72 max-w-full max-sm:basis-full">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 pointer-coarse:h-4 pointer-coarse:w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            value={search}
            placeholder={searchPlaceholder}
            onChange={(event) => onSearchChange(event.target.value)}
            className="h-9 rounded-[0.625rem] border-line bg-surface pl-8 text-sm shadow-none pointer-coarse:h-11 pointer-coarse:pl-9"
            data-filter-search
          />
        </div>
        <span className="result-count order-2 ml-auto shrink-0 text-xs text-muted-foreground">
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
        {actions ? <div data-filter-actions className="order-3 flex basis-full flex-wrap items-center gap-1.5 sm:basis-auto sm:shrink-0 sm:flex-nowrap">{actions}</div> : null}
      </div>
      {groups.map((group) => (
        <details
          key={group.key}
          name="filter-menu"
          data-filter-group={group.key}
          className="filter-menu"
          onBlur={(event) => { if (event.relatedTarget !== null && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}
          onKeyDown={(event) => { if (event.key === 'Escape') { event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus(); } }}
        >
          <summary>
            <span className="first-letter:uppercase">{group.label}</span>
            {group.active.size === 0 ? null : <span className="min-w-5 rounded-full bg-primary px-1.5 text-center text-xs leading-5 text-primary-foreground tabular-nums">{group.active.size}</span>}
            <ChevronDown className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
          </summary>
          <div className="filter-menu-pop">
            {group.options.map((option) => {
              const active = group.active.has(option.value);
              return (
                <button
                  key={option.value}
                  type="button"
                  data-filter-chip={`${group.key}:${option.value}`}
                  aria-pressed={active}
                  onClick={() => group.onToggle(option.value)}
                  className="filter-chip flex min-h-9 items-center gap-2 rounded-lg px-2.5 text-left text-sm text-ink hover:bg-surface-2"
                >
                  <Check className={cn('h-4 w-4 shrink-0', active ? '' : 'invisible')} aria-hidden="true" />
                  <span className="flex-1">{option.label}</span>
                  <span className="text-xs tabular-nums text-ink-muted">{formatCount(option.count)}</span>
                </button>
              );
            })}
          </div>
        </details>
      ))}
    </div>
  );
}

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
            className="h-11 rounded-xl border-line bg-surface pl-9 text-sm shadow-none"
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
            className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-surface px-3.5 text-sm font-medium text-ink shadow-[0_0_0_1px_var(--jh-line)] outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {groups.length > 0 ? <ListFilter className="h-4 w-4" aria-hidden="true" /> : <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />}
            {sheetName}
            {chosen === 0 ? null : <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-medium leading-5 text-primary-foreground tabular-nums">{chosen}</span>}
          </button>
        ) : null}
      </div>
      {anyActive ? (
        <p role="status" className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
          <span className="result-count tabular-nums">{formatCount(matched)} of {formatCount(total)} {noun}</span>
          <button type="button" data-filter-clear onClick={onClear} className="inline-flex min-h-11 items-center gap-1 px-1 font-medium text-ink">
            <X className="h-3 w-3" aria-hidden="true" />
            Clear
          </button>
        </p>
      ) : null}
      <BottomSheet open={open} onClose={() => setOpen(false)} label={sheetName} title={sheetName}>
        <div className="space-y-4 pb-2">
          {groups.map((group) => (
            <div key={group.key} data-filter-group={group.key}>
              <p className="px-1 pb-1.5 text-xs font-medium text-muted-foreground first-letter:uppercase">{group.label}</p>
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
                      <span className={cn('inline-flex min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-medium leading-5 tabular-nums', active ? 'bg-current/15' : 'bg-surface text-ink-muted')}>{formatCount(option.count)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          {actions === undefined ? null : <div data-filter-actions className="flex flex-wrap items-center gap-2 border-t border-line pt-3">{actions}</div>}
        </div>
        <div className="flex items-center gap-2 border-t border-line pt-3">
          <button type="button" disabled={!anyActive} onClick={onClear} className="inline-flex h-11 flex-1 items-center justify-center rounded-xl bg-surface-2 text-sm font-medium text-ink outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">Clear all</button>
          <button type="button" onClick={() => setOpen(false)} className="inline-flex h-11 flex-[2] items-center justify-center rounded-xl bg-primary text-sm font-medium text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">Show {formatCount(matched)} {noun}</button>
        </div>
      </BottomSheet>
    </div>
  );
}
