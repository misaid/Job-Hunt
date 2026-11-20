import { SNOOZE_CHOICES } from '@/lib/outreach';

export interface SnoozeGroupProps {
  disabled: boolean;
  onSnooze: (days: number) => void;
}

/** "Snooze" and its lengths as one control: a single outline with the choices inside it, not a row of pills on a pill. */
export function SnoozeGroup({ disabled, onSnooze }: SnoozeGroupProps) {
  return (
    <span role="group" aria-label="Snooze" className="inline-flex h-8 items-center rounded-xl border border-line bg-surface p-0.5">
      <span className="px-2.5 text-xs font-bold text-ink-muted">Snooze</span>
      {SNOOZE_CHOICES.map((choice) => (
        <button
          key={choice.days}
          type="button"
          disabled={disabled}
          onClick={() => onSnooze(choice.days)}
          className="h-full whitespace-nowrap rounded-[10px] px-2.5 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
        >
          {choice.label}
        </button>
      ))}
    </span>
  );
}

/** A secondary action beside the snooze group: same height and outline, so a row of them reads as one set. */
export const SECONDARY_BUTTON = 'inline-flex h-8 items-center rounded-xl border border-line bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50';
