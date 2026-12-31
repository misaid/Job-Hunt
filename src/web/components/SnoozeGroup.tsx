import { SNOOZE_CHOICES } from '@/lib/outreach';

export interface SnoozeGroupProps {
  disabled: boolean;
  onSnooze: (days: number) => void;
  /** One button that opens the choices, for a row that also holds the main action. */
  menu?: boolean;
}

export function SnoozeGroup({ disabled, onSnooze, menu = false }: SnoozeGroupProps) {
  if (menu) {
    return (
      <details className="filter-menu filter-menu-up">
        <summary>Snooze</summary>
        <span role="group" aria-label="Snooze" className="filter-menu-pop">
          {SNOOZE_CHOICES.map((choice) => (
            <button
              key={choice.days}
              type="button"
              disabled={disabled}
              onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); onSnooze(choice.days); }}
              className="h-9 whitespace-nowrap rounded-lg px-3 text-left text-sm text-ink hover:bg-surface-2 disabled:opacity-50 pointer-coarse:h-11"
            >
              {choice.label}
            </button>
          ))}
        </span>
      </details>
    );
  }
  return (
    <span role="group" aria-label="Snooze" className="flex w-full flex-wrap items-center rounded-xl border border-line bg-surface p-0.5 sm:inline-flex sm:h-8 sm:w-auto sm:flex-nowrap sm:pointer-coarse:h-11">
      <span className="px-2.5 py-1.5 text-xs font-medium text-ink-muted max-[400px]:basis-full sm:py-0">Snooze</span>
      {SNOOZE_CHOICES.map((choice) => (
        <button
          key={choice.days}
          type="button"
          disabled={disabled}
          onClick={() => onSnooze(choice.days)}
          className="h-9 flex-1 whitespace-nowrap rounded-[10px] px-2 text-xs font-medium text-ink hover:bg-surface-2 disabled:opacity-50 sm:h-full sm:flex-none sm:px-2.5 pointer-coarse:h-11 sm:pointer-coarse:h-full"
        >
          {choice.label}
        </button>
      ))}
    </span>
  );
}

export const SECONDARY_BUTTON = 'inline-flex h-9 items-center rounded-xl border border-line bg-surface px-3.5 text-sm font-medium text-ink hover:bg-surface-2 disabled:opacity-50 pointer-coarse:h-11 sm:h-9 sm:px-3 sm:pointer-coarse:h-11';
