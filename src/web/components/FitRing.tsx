import type { ReactNode } from 'react';
import { FIT_PILL, FIT_STROKE } from '@/components/JobCard';
import { fitTone } from '@/lib/board';
import { cn } from '@/lib/utils';

/**
 * A person's fit as a ring around their avatar. The bands and colours are the Fit pill's (fitTone, FIT_PILL): mint from 60,
 * sun from 30, quiet below. With no score there is only the track and no badge. The arc runs clockwise from the top for the score out of 100 over a hairline track, and the
 * number sits on a small badge at the lower right, so the score never rests on colour alone. Screen readers hear "Fit 66".
 * Static on purpose: it is read many times a day.
 */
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
