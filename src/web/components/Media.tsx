import { useState } from 'react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';

type LoadingStatus = 'idle' | 'loading' | 'loaded' | 'error';

export type MediaKind = 'person' | 'company';

export interface MediaProps {
  kind: MediaKind;
  mediaKey: string | null;
  label: string;
  className?: string;
  ring?: string | null;
}

export function initialsOf(label: string): string {
  const parts = label.trim().split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('') || '?';
}

/**
 * The fallback monogram exists only in the branch with no media key, so an image and a monogram can never share an avatar.
 * Radix swaps the picture in once it has loaded and reports a failed load, so a missing file becomes a monogram.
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
