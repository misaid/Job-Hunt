import { useId } from 'react';
import { LayoutGroup, motion } from 'motion/react';

/** A raised surface that travels between options instead of blinking from one button to the next. */
const PILL = 'pointer-events-none absolute inset-0 rounded-[10px] bg-surface';
const SPRING = { type: 'spring' as const, bounce: 0, duration: 0.32 };

export function Segmented<T extends string>({ value, options, onChange, label, scroll = false }: {
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (next: T) => void;
  label: string;
  /** Many options: keep them on one line and scroll sideways instead of wrapping into a block. */
  scroll?: boolean;
}) {
  const uid = useId().replace(/:/g, '');
  const pillId = `segmented-${uid}`;
  return (
    <LayoutGroup id={pillId}>
      <div role="group" aria-label={label} className={`inline-flex max-w-full rounded-xl bg-surface-2 p-0.5 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--jh-ink-muted)_22%,var(--jh-line))] dark:shadow-none ${scroll ? 'flex-nowrap overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden' : 'flex-wrap'}`}>
        {options.map(([id, text]) => (
          <button
            key={id}
            type="button"
            aria-pressed={value === id}
            onClick={() => onChange(id)}
            className={`relative inline-flex h-8 items-center rounded-[10px] px-3 text-[13px] font-bold outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 pointer-coarse:px-3.5 ${scroll ? 'shrink-0 whitespace-nowrap' : ''} ${value === id ? 'text-ink' : 'text-ink hover:bg-surface/60'}`}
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
