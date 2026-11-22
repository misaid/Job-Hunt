import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { statusLabel } from '@/lib/labels';
import { toneFor } from '@/lib/status-tone';
import { cn } from '@/lib/utils';

export interface ChipProps {
  label: string;
  /** `stat`, `stat muted`, `status-<status>` — the classes the old view used. */
  kind?: string;
  icon?: ReactNode;
  className?: string;
  /** Native tooltip, e.g. the denominator behind a rate. */
  title?: string;
}

/** A small pill. Zero counts stay muted so the eye skips them; status chips carry a tone. */
export function Chip({ label, kind = '', icon, className, title }: ChipProps) {
  const muted = kind.includes('muted');
  const tone = toneFor(kind);
  return (
    <Badge
      variant={muted ? 'outline' : 'secondary'}
      title={title}
      className={cn(
        'chip inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium',
        kind,
        tone ?? (muted ? 'border-transparent text-muted-foreground' : 'border-transparent'),
        className
      )}
    >
      {icon === undefined ? null : <span className="-ml-0.5 flex h-3 w-3 items-center justify-center [&>svg]:h-3 [&>svg]:w-3">{icon}</span>}
      {label}
    </Badge>
  );
}

/**
 * A status as a pill with a leading dot, in the soft fill and ink of its tone: the one shape every status wears
 * (People rows, Campaign cards), so "connected" or "active" reads the same wherever it shows up.
 */
export function StatusPill({ status, label, className }: { status: string; label?: string; className?: string }) {
  return (
    <Chip
      label={label ?? statusLabel(status)}
      kind={`status-${status}`}
      icon={<span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />}
      className={cn('gap-1.5 whitespace-nowrap', className)}
    />
  );
}
