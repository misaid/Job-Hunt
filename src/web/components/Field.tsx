import { cloneElement, useId, type ReactElement, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

export const FIELD_INPUT =
  'h-9 w-full rounded-[0.625rem] border border-line bg-surface-2 px-3 text-sm text-ink tabular-nums placeholder:text-ink-muted pointer-coarse:h-11 ' +
  'transition-[border-color,background-color] duration-150 ease-[var(--ease-out)] ' +
  'hover:border-ink-muted/50 focus-visible:border-accent-ink focus-visible:bg-surface focus-visible:outline-ring/40 ' +
  'aria-[invalid=true]:border-coral-ink disabled:opacity-50';

export interface FieldProps {
  label: string;
  hint?: string;
  unit?: string;
  className?: string;
  children: ReactElement<{ id?: string; className?: string; 'aria-describedby'?: string }>;
}

export function Field({ label, hint, unit, className, children }: FieldProps): ReactNode {
  const id = useId();
  const hintId = `${id}-hint`;
  const input = cloneElement(children, {
    id,
    ...(hint === undefined ? {} : { 'aria-describedby': hintId }),
    className: cn(FIELD_INPUT, unit === undefined ? '' : 'pr-[4.5rem]', children.props.className),
  });
  return (
    <div className={cn('field flex min-w-0 flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-sm font-semibold text-ink">{label}</label>
      <div className="field-control relative">
        {input}
        {unit === undefined ? null : <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-ink-muted">{unit}</span>}
      </div>
      {hint === undefined ? null : <p id={hintId} className="field-hint text-xs leading-snug text-ink-muted">{hint}</p>}
    </div>
  );
}
