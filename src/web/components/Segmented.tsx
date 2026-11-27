export function Segmented<T extends string>({ value, options, onChange, label, scroll = false }: {
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (next: T) => void;
  label: string;
  /** Many options: keep them on one line and scroll sideways instead of wrapping into a block. */
  scroll?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className={`inline-flex max-w-full rounded-xl bg-surface-2 p-0.5 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--jh-ink-muted)_22%,var(--jh-line))] dark:shadow-none ${scroll ? 'flex-nowrap overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden' : 'flex-wrap'}`}>
      {options.map(([id, text]) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className={`inline-flex h-8 items-center rounded-[10px] px-3 text-[13px] font-bold outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-10 pointer-coarse:px-3.5 ${scroll ? 'shrink-0 whitespace-nowrap' : ''} ${value === id ? 'bg-surface text-ink shadow-[0_1px_2px_color-mix(in_srgb,var(--jh-ink)_12%,transparent)]' : 'text-ink hover:bg-surface/60'}`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
