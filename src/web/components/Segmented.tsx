import { useId } from 'react';
import { LayoutGroup, motion } from 'motion/react';
import { cn } from '@/lib/utils';

/** A raised surface that travels between options instead of blinking from one button to the next. */
const PILL = 'pointer-events-none absolute inset-0 rounded-md bg-surface';
const SPRING = { type: 'spring' as const, bounce: 0, duration: 0.32 };

export function Segmented<T extends string>({ value, options, onChange, label, scroll = false, compact = false, className }: {
  value: T;
  /** The optional third item is the full accessible name when a short label is shown on a phone. The optional fourth item is extra phone-scoped classes for that option's button. */
  options: readonly (readonly [T, string, string?, string?])[];
  onChange: (next: T) => void;
  label: string;
  /** Many options: keep them on one line and scroll sideways instead of wrapping into a block. */
  scroll?: boolean;
  /** Phone-only tighter spacing for a dense row of tabs. */
  compact?: boolean;
  /** Optional surface overrides, e.g. to join this group into a larger phone control. */
  className?: string;
}) {
  const uid = useId().replace(/:/g, '');
  const pillId = `segmented-${uid}`;
  return (
    <LayoutGroup id={pillId}>
      <div role="group" aria-label={label} className={cn('inline-flex max-w-full min-w-0 rounded-md bg-surface-2 p-0.5', scroll ? 'flex-nowrap overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden max-md:w-full' : 'flex-wrap', compact ? 'max-md:gap-1' : '', className)}>
        {options.map(([id, text, ariaLabel, btnClassName]) => (
          <button
            key={id}
            type="button"
            aria-label={ariaLabel}
            aria-pressed={value === id}
            onClick={() => onChange(id)}
            className={`relative inline-flex h-8 items-center rounded-md px-3 text-[13px] font-bold outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 pointer-coarse:px-3.5 ${scroll ? 'shrink-0 whitespace-nowrap' : ''} ${compact ? 'max-md:!px-2 max-md:text-xs' : ''} ${btnClassName ?? ''} ${value === id ? 'text-ink' : 'text-ink hover:bg-surface/60'}`}
          >
            {value === id ? (
              <motion.span
                aria-hidden="true"
                layoutId={pillId}
                data-segment-pill="segmented"
                data-segment-value={id}
                transition={SPRING}
                className={PILL}
              />
            ) : null}
            <span className="relative z-10">{text}</span>
          </button>
        ))}
      </div>
    </LayoutGroup>
  );
}
