import { useRef, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui/button';
import { READONLY_TEXT } from '@/lib/compose';
import { hasReplyRate, MIN_SENDS_FOR_RATE, orderFirstMessageVariants } from '@/lib/outreach';
import type { VariantPayload } from '../../shared/api-contract';

/** More than this many variants and the list scrolls inside a fixed height instead of pushing the page down. */
const MAX_UNSCROLLED = 6;

export interface SayHiPickerProps {
  variants: VariantPayload[];
  /** The picked variant's id, or null before a pick. */
  selected: string | null;
  /** A review is in flight or Claude is working: picking and Personalize are off. */
  busy: boolean;
  /** The dashboard is view-only: nothing here can run. */
  readonly: boolean;
  personalizing: boolean;
  onPick: (variantId: string) => void;
  onPersonalize: () => void;
}

/** The first-message variants as selectable cards, with Personalize once one is picked. Picking is a radio group: arrow keys move it. */
export default function SayHiPicker({ variants, selected, busy, readonly, personalizing, onPick, onPersonalize }: SayHiPickerProps) {
  const ordered = orderFirstMessageVariants(variants);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  if (ordered.length === 0) return null;
  const off = busy || readonly;
  const selectedIndex = ordered.findIndex((variant) => variant.id === selected);
  // One tab stop: the picked card, or the first before a pick.
  const tabStop = selectedIndex === -1 ? 0 : selectedIndex;

  const move = (event: KeyboardEvent<HTMLDivElement>): void => {
    const delta = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0;
    if (delta === 0 || off) return;
    event.preventDefault();
    const from = refs.current.findIndex((node) => node !== null && node === document.activeElement);
    const next = (((from === -1 ? tabStop : from) + delta) % ordered.length + ordered.length) % ordered.length;
    refs.current[next]?.focus();
    onPick(ordered[next]!.id);
  };

  return (
    <div className="space-y-2">
      <div
        role="radiogroup"
        aria-label="First message variant"
        onKeyDown={move}
        className={`grid grid-cols-1 gap-2 ${ordered.length > MAX_UNSCROLLED ? 'max-h-72 overflow-y-auto p-0.5' : ''}`}
      >
        {ordered.map((variant, index) => (
          <button
            key={variant.id}
            ref={(node) => { refs.current[index] = node; }}
            type="button"
            role="radio"
            aria-checked={variant.id === selected}
            aria-disabled={off ? true : undefined}
            tabIndex={index === tabStop ? 0 : -1}
            title={readonly ? READONLY_TEXT : undefined}
            onClick={() => { if (!off) onPick(variant.id); }}
            className="say-hi-card flex w-full items-start gap-3 rounded-xl px-3 py-2 text-left"
          >
            <span className="say-hi-dot mt-0.5" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-3">
                <b className="min-w-0 truncate text-sm text-ink"><span className="mr-1.5 text-violet-ink">{variant.code}</span>{variant.name}</b>
                {hasReplyRate(variant) && variant.stats !== null ? (
                  <span className="shrink-0 text-xs tabular-nums text-ink-muted">{Math.round(variant.stats.replyRate)}% reply · {variant.stats.sent} sent</span>
                ) : null}
              </span>
              <span className="mt-0.5 line-clamp-2 text-xs leading-snug text-ink-muted">{variant.template}</span>
            </span>
          </button>
        ))}
      </div>
      {ordered.some(hasReplyRate) ? null : <p className="text-xs text-ink-muted">Reply rates show up once a variant has {MIN_SENDS_FOR_RATE} sends.</p>}
      {selected === null ? null : (
        <Button
          type="button"
          variant="soft"
          size="sm"
          disabled={off || personalizing}
          aria-busy={personalizing ? true : undefined}
          title={readonly ? READONLY_TEXT : undefined}
          className="disabled:pointer-events-auto disabled:cursor-not-allowed pointer-coarse:h-11"
          onClick={onPersonalize}
        >
          {personalizing ? 'Personalizing…' : 'Personalize with Claude'}
        </Button>
      )}
    </div>
  );
}
