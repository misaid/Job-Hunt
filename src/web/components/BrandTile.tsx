import { useId } from 'react';

/**
 * The brand mark drawn inline (the same artwork as brand/favicon.svg), so its tile follows the palette: a soft gradient
 * on --jh-brand instead of a fixed accent. The spark (class buddy-spark) can turn on its own in the chat buddy.
 */
export function BrandTile({ className }: { className?: string }) {
  const gradient = useId();
  return (
    <svg viewBox="0 0 512 512" className={className} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: 'color-mix(in srgb, var(--jh-brand) 80%, white)' }} />
          <stop offset="1" style={{ stopColor: 'var(--jh-brand)' }} />
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="116" fill={`url(#${gradient})`} />
      <path d="M192 196v-24a24 24 0 0 1 24-24h80a24 24 0 0 1 24 24v24" fill="none" stroke="var(--jh-on-accent)" strokeWidth="28" strokeLinecap="round" />
      <rect x="96" y="196" width="320" height="208" rx="36" fill="var(--jh-on-accent)" />
      <g stroke="#FF5470" strokeWidth="22" strokeLinecap="round"><path d="M256 242v96" /><path d="M214 266l84 48" /><path d="M298 266l-84 48" /></g>
      <path className="buddy-spark" d="M400 62q4 46 50 50-46 4-50 50-4-46-50-50 46-4 50-50z" fill="#FFB300" />
    </svg>
  );
}
