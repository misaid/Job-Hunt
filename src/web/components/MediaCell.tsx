import { Media, type MediaKind } from '@/components/Media';
import { cn } from '@/lib/utils';

export interface MediaCellProps {
  kind: MediaKind;
  mediaKey: string | null;
  label: string;
  className?: string;
}

/** A picture or a monogram, beside the name it belongs to. */
export function MediaCell({ kind, mediaKey, label, className }: MediaCellProps) {
  return (
    <span className={cn('with-media flex min-w-0 items-center gap-2', className)}>
      <Media kind={kind} mediaKey={mediaKey} label={label} />
      <span className="min-w-0 truncate">{label}</span>
    </span>
  );
}
