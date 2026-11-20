import { SNOOZE_CHOICES } from '@/lib/outreach';

export interface SnoozeGroupProps {
  disabled: boolean;
  onSnooze: (days: number) => void;
}

/** "Snooze" and its lengths as one control: a single outline with the choices inside it, not a row of pills on a pill. */
export function SnoozeGroup({ disabled, onSnooze }: SnoozeGroupProps) {
  return (
    <span role="group" aria-label="Snooze" className="flex w-full flex-wrap items-center rounded-xl border border-line bg-surface p-0.5 sm:inline-flex sm:h-8 sm:w-auto sm:flex-nowrap sm:pointer-coarse:h-11">
      <span className="px-2.5 py-1.5 text-xs font-bold text-ink-muted max-[400px]:basis-full sm:py-0">Snooze</span>
      {SNOOZE_CHOICES.map((choice) => (
        <button
          key={choice.days}
          type="button"
          disabled={disabled}
          onClick={() => onSnooze(choice.days)}
          className="h-9 flex-1 whitespace-nowrap rounded-[10px] px-2 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50 sm:h-full sm:flex-none sm:px-2.5 pointer-coarse:h-11 sm:pointer-coarse:h-full"
        >
          {choice.label}
        </button>
      ))}
    </span>
  );
}

/** A secondary action beside the snooze group: same height and outline, so a row of them reads as one set. */
export const SECONDARY_BUTTON = 'inline-flex h-9 items-center rounded-xl border border-line bg-surface px-3.5 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50 pointer-coarse:h-11 sm:h-8 sm:px-3 sm:pointer-coarse:h-11';
