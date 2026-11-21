import { Media, type MediaKind } from '@/components/Media';
import { cn } from '@/lib/utils';

export interface MediaCellProps {
  kind: MediaKind;
  mediaKey: string | null;
  label: string;
  className?: string;
  /** See Media: a ring colour around the avatar. */
  ring?: string | null;
}

/** A picture or a monogram, beside the name it belongs to. */
export function MediaCell({ kind, mediaKey, label, className, ring }: MediaCellProps) {
  return (
    <span className={cn('with-media flex min-w-0 items-center gap-2', className)}>
      <Media kind={kind} mediaKey={mediaKey} label={label} {...(ring === undefined ? {} : { ring })} />
      <span className="min-w-0 truncate">{label}</span>
    </span>
  );
}
