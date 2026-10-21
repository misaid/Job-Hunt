import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export interface ChipProps {
  label: string;
  /** `stat`, `stat muted`, `status-<status>` — the classes the old view used. */
  kind?: string;
  className?: string;
}

/** A small pill. Zero counts stay muted so the eye skips them. */
export function Chip({ label, kind = '', className }: ChipProps) {
  const muted = kind.includes('muted');
  return (
    <Badge
      variant={muted ? 'outline' : 'secondary'}
      className={cn(
        'chip rounded-full font-medium',
        kind,
        muted ? 'border-transparent text-muted-foreground' : 'border-transparent',
        className
      )}
    >
      {label}
    </Badge>
  );
}
