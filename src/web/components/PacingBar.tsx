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

/** How close today is to the daily cap, with the week beside it. */
export function PacingBar({ rows, className }: PacingBarProps) {
  if (rows.length === 0) {
    return <p className="empty text-xs text-muted-foreground">No pacing caps set.</p>;
  }
  return (
    <div className={cn('space-y-2', className)}>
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
            <span className="pacing-track mt-1 block h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <i className="block h-full rounded-full bg-amber-500" style={{ width: `${daily}%` }} />
            </span>
          </div>
        );
      })}
    </div>
  );
}
