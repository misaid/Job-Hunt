import type { PacingRow } from '../../../shared/analytics-contract';
import { formatCount } from '@/lib/format';

export interface PacingChartProps {
  rows: PacingRow[];
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

function Used({ used, cap }: { used: number; cap: number }) {
  return <><b className={`tabular-nums ${used === 0 ? 'text-ink-muted' : 'text-ink'}`}>{formatCount(used)}</b> / {formatCount(cap)}</>;
}

export function PacingChart({ rows }: PacingChartProps) {
  return (
    <ul data-chart="pacing" className="space-y-2.5">
      {rows.map((row) => {
        const share = row.dailyCap > 0 ? Math.min(100, (row.today / row.dailyCap) * 100) : 0;
        return (
          <li key={row.kind} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 text-xs sm:grid-cols-[9.5rem_minmax(0,1fr)_13rem]">
            <span className="font-bold text-ink">{capital(row.label)}</span>
            <span className="tabular-nums text-ink-muted max-sm:col-start-2 max-sm:row-start-1 sm:col-start-3 sm:row-start-1 sm:text-right">
              <Used used={row.today} cap={row.dailyCap} /> today
              {row.weeklyCap === null ? null : <> · <Used used={row.week} cap={row.weeklyCap} /> this week</>}
            </span>
            <span
              role="meter"
              aria-label={`${capital(row.label)} today`}
              aria-valuemin={0}
              aria-valuemax={row.dailyCap}
              aria-valuenow={Math.min(row.today, row.dailyCap)}
              className="h-2 overflow-hidden rounded-full bg-surface-2 max-sm:col-span-2 sm:col-start-2 sm:row-start-1"
            >
              <span className="block h-full rounded-full bg-primary" style={{ width: `${share}%` }} />
            </span>
          </li>
        );
      })}
    </ul>
  );
}
