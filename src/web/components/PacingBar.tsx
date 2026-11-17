import { cn } from '@/lib/utils';
import { formatCount } from '@/lib/format';

export interface PacingRow {
  kind: 'invite' | 'message';
  label: string;
  today: number;
  week: number;
  dailyCap: number;
  weeklyCap: number | null;
}

export interface PacingBarProps {
  rows: PacingRow[];
  className?: string;
}

/** Green with room to spare, amber approaching the cap, red at or past it. */
function trackColor(pct: number): string {
  if (pct >= 100) return 'bg-coral';
  if (pct >= 75) return 'bg-sun';
  return 'bg-mint';
}

/** How close today is to the daily cap, with the week beside it. */
export function PacingBar({ rows, className }: PacingBarProps) {
  if (rows.length === 0) {
    return <p className="empty text-xs text-muted-foreground">No pacing caps set.</p>;
  }
  return (
    <div className={cn('space-y-3', className)}>
      {rows.map((row) => {
        const daily = row.dailyCap === 0 ? 0 : Math.min(100, Math.round((row.today / row.dailyCap) * 100));
        const weekly = row.weeklyCap ? ` · ${formatCount(row.week)}/${formatCount(row.weeklyCap)} this week` : '';
        return (
          <div key={row.kind} className="pacing">
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="pacing-label font-medium">{row.label}</span>
              <span className="pacing-count tabular-nums text-muted-foreground">
                {formatCount(row.today)}/{formatCount(row.dailyCap)} today{weekly}
              </span>
            </div>
            <span className="pacing-track mt-1.5 block h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <i className={cn('block h-full rounded-full transition-[width] duration-300 ease-[var(--ease-out)]', trackColor(daily))} style={{ width: `${daily}%` }} />
            </span>
          </div>
        );
      })}
    </div>
  );
}
