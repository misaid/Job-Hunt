import { cn } from '@/lib/utils';

export interface TabLinkProps<T extends string = string> {
  /** The tab this control routes to. */
  tab: T;
  label: string;
  onNavigate: (tab: T) => void;
  className?: string;
}

/**
 * A control that routes to another tab. It keeps the `data-tab` attribute the
 * old view used, so the route stays legible in the markup.
 */
export function TabLink<T extends string>({ tab, label, onNavigate, className }: TabLinkProps<T>) {
  return (
    <button
      type="button"
      className={cn('link font-medium text-amber-600 underline underline-offset-2 hover:text-amber-700', className)}
      data-tab={tab}
      onClick={() => onNavigate(tab)}
    >
      {label}
    </button>
  );
}
