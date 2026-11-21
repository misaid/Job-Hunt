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
  return (
    <div className={cn('filter-bar surface-card space-y-2 rounded-2xl bg-surface p-3', className)}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1 max-sm:basis-full">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 pointer-coarse:h-4 pointer-coarse:w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            value={search}
            placeholder={searchPlaceholder}
            onChange={(event) => onSearchChange(event.target.value)}
            className="h-8 pl-8 text-xs pointer-coarse:h-11 pointer-coarse:pl-9"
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
            className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground pointer-coarse:min-h-10 pointer-coarse:px-1"
          >
            <X className="h-3 w-3" aria-hidden="true" />
            clear
          </button>
        ) : null}
        {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
      </div>
      {groups.map((group) => (
        <div key={group.key} data-filter-group={group.key} className="scroll-row flex flex-wrap items-center gap-1.5">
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
                  'filter-chip inline-flex min-h-7 items-center gap-1.5 rounded-full py-0.5 pl-2.5 pr-1 text-[11px] font-semibold pointer-coarse:min-h-10 pointer-coarse:pl-3.5 pointer-coarse:pr-1.5 pointer-coarse:text-xs',
                  active
                    // Selected: the fill carries the tone (violet by default) and a small lift, with a hairline of the same hue.
                    ? cn(
                        'shadow-[inset_0_0_0_1px_color-mix(in_srgb,currentColor_30%,transparent),0_1px_2px_color-mix(in_srgb,var(--jh-scrim-ink)_18%,transparent),0_4px_10px_-4px_color-mix(in_srgb,var(--jh-violet)_55%,transparent)]',
                        tone ?? 'bg-violet text-on-violet'
                      )
                    : 'bg-surface-2 text-ink-muted shadow-[inset_0_0_0_1px_var(--jh-line)] hover:bg-violet-soft hover:text-violet-ink'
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
