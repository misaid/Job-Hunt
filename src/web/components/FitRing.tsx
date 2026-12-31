import type { ReactNode } from 'react';
import { Media } from '@/components/Media';
import { FIT_PILL, FIT_STROKE } from '@/components/JobCard';
import { fitTone } from '@/lib/board';
import { cn } from '@/lib/utils';

export function FitRing({ fit, size, children, className }: { fit: number | null; size: number; children: ReactNode; className?: string }) {
  const tone = fitTone(fit);
  const stroke = size >= 44 ? 3 : 2.5;
  const box = size + 2 * (stroke + 1.5);
  const r = (box - stroke) / 2;
  const length = 2 * Math.PI * r;
  const share = fit === null ? 0 : Math.max(0, Math.min(1, fit / 100));
  const label = fit === null ? 'No fit score' : `Fit ${fit}`;
  return (
    <span data-fit-ring={tone} title={label} className={cn('relative inline-flex flex-none items-center justify-center', className)} style={{ width: box, height: box }}>
      <svg aria-hidden="true" width={box} height={box} viewBox={`0 0 ${box} ${box}`} className="absolute inset-0 -rotate-90">
        <circle cx={box / 2} cy={box / 2} r={r} fill="none" stroke="var(--jh-line)" strokeWidth={stroke} />
        {share === 0 ? null : (
          <circle cx={box / 2} cy={box / 2} r={r} fill="none" stroke={FIT_STROKE[tone]} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${length * share} ${length}`} />
        )}
      </svg>
      {children}
      {fit === null ? null : <span
        aria-hidden="true"
        data-fit-badge
        className={cn('absolute -bottom-1 -right-1.5 inline-flex h-4 min-w-[1.375rem] items-center justify-center rounded-full px-1 text-[10px] font-extrabold leading-none tabular-nums shadow-[0_0_0_2px_var(--jh-surface)]', FIT_PILL[tone])}
      >
        {fit}
      </span>}
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function RowAvatar({ score, mediaKey, label }: { score: number | null; mediaKey: string | null; label: string }) {
  if (score === null) return <Media kind="person" mediaKey={mediaKey} label={label} className="mx-1 h-9 w-9" />;
  return <FitRing fit={score} size={36}><Media kind="person" mediaKey={mediaKey} label={label} className="h-9 w-9" /></FitRing>;
}
