export function Segmented<T extends string>({ value, options, onChange, label, scroll = false }: {
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (next: T) => void;
  label: string;
  /** Many options: keep them on one line and scroll sideways instead of wrapping into a block. */
  scroll?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className={`inline-flex max-w-full rounded-xl bg-surface-2 p-0.5 ${scroll ? 'flex-nowrap overflow-x-auto' : 'flex-wrap'}`}>
      {options.map(([id, text]) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className={`rounded-[10px] px-3 py-1 text-[13px] font-bold ${scroll ? 'shrink-0 whitespace-nowrap' : ''} ${value === id ? 'bg-surface text-ink shadow-sm' : 'text-ink-muted hover:text-ink'}`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
