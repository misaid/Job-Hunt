import { useState } from 'react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';

/** The states Radix reports while it preloads the picture. */
type LoadingStatus = 'idle' | 'loading' | 'loaded' | 'error';

export type MediaKind = 'person' | 'company';

export interface MediaProps {
  kind: MediaKind;
  /** Present only when a media record exists; null means "no picture captured". */
  mediaKey: string | null;
  label: string;
  className?: string;
  /** A CSS colour for a 2px ring around the avatar (a 1px gap, then the ring). Omit for none. */
  ring?: string | null;
}

/** Two letters at most, like the old monogram: a name is not an identity. */
export function initialsOf(label: string): string {
  const parts = label.trim().split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('') || '?';
}

/**
 * A picture when one was captured, a monogram when it was not.
 *
 * The two are structurally exclusive: the fallback exists only in the branch
 * that has no media key, so an image and a monogram can never end up in the
 * same avatar. That was a real bug in the old view.
 *
 * Radix swaps the picture in only once it has loaded, and reports a failed
 * load, so a captured file that is missing becomes a monogram rather than a
 * broken image.
 */
export function Media({ kind, mediaKey, label, className, ring }: MediaProps) {
  const [failedKey, setFailedKey] = useState<string | null>(null);

  return (
    <Avatar
      data-media={kind}
      data-media-key={mediaKey ?? undefined}
      data-status-ring={ring === null || ring === undefined ? undefined : ''}
      style={ring === null || ring === undefined ? undefined : { boxShadow: `0 0 0 1px var(--jh-canvas), 0 0 0 2.5px ${ring}` }}
      className={cn('media h-9 w-9 shrink-0 overflow-hidden rounded-full bg-muted', className)}
    >
      {mediaKey !== null && failedKey !== mediaKey ? (
        <AvatarImage
          className="avatar h-full w-full object-cover"
          src={`/media/${kind}/${encodeURIComponent(mediaKey)}`}
          alt=""
          loading="lazy"
          onLoadingStatusChange={(status: LoadingStatus) => {
            if (status === 'error') setFailedKey(mediaKey);
          }}
        />
      ) : (
        <AvatarFallback className="monogram bg-muted text-xs font-semibold uppercase leading-none text-muted-foreground">
          {initialsOf(label)}
        </AvatarFallback>
      )}
    </Avatar>
  );
}
