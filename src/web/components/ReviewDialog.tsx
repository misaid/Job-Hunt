import { useRef } from 'react';
import { motion, useIsPresent } from 'motion/react';
import { Check } from 'lucide-react';
import { Media } from '@/components/Media';
import { Button } from '@/components/ui/button';
import { useModalFocus } from '@/lib/modal-focus';
import type { ActionError } from '@/lib/compose';
import type { ReviewResult } from '../../shared/api-contract';

export interface ReviewDialogProps {
  review: ReviewResult;
  onConfirm: () => void;
  onCancel: () => void;
  sending: boolean;
  error: ActionError | null;
}

/** The last look before a send: exactly what goes out, to whom, and the one button that sends it. */
export default function ReviewDialog({ review, onConfirm, onCancel, sending, error }: ReviewDialogProps) {
  const { recipient } = review;
  // An unknown outcome or a stale review can never be confirmed again; the user starts a new review.
  const locked = error !== null && (error.kind === 'ambiguous' || error.kind === 'stale');
  const dialog = useRef<HTMLDivElement>(null);
  // A send in flight cannot be backed out of: Escape and the backdrop do nothing until it settles.
  // While it fades out (150ms, faster than the 200ms entrance) it is already closed: nothing in it answers.
  const present = useIsPresent();
  const close = (): void => { if (!sending && present) onCancel(); };
  // Focus starts on the safe choice (back out), never on the button that sends.
  useModalFocus(dialog, { initialFocus: '[data-autofocus]', onEscape: close, paused: !present });
  return (
    <motion.div className={`fixed inset-0 z-40 flex items-end justify-center bg-scrim p-3 sm:items-center sm:p-4 ${present ? '' : 'pointer-events-none'}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.15 } }} transition={{ duration: 0.2 }} onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
      <motion.div ref={dialog} role="dialog" aria-modal="true" aria-label="Review before sending" className="max-h-[calc(100dvh-1.5rem)] w-full max-w-lg space-y-3 overflow-y-auto overscroll-contain rounded-2xl bg-surface p-4 shadow-[0_12px_32px_-16px_color-mix(in_srgb,var(--jh-scrim-ink)_35%,transparent)] sm:p-5" initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.15, ease: [0.23, 1, 0.32, 1] } }} transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}>
        <div className="flex items-center gap-3">
          <Media kind="person" mediaKey={recipient.mediaKey} label={recipient.name} />
          <div className="min-w-0">
            <b className="block truncate text-ink">{recipient.name}</b>
            <a href={recipient.profileUrl} target="_blank" rel="noreferrer" className="block truncate text-xs font-bold text-accent-foreground hover:underline">{recipient.profileUrl}</a>
          </div>
        </div>
        <p className="whitespace-pre-line rounded-xl bg-surface-2 p-3 text-sm text-ink">{review.text}</p>
        <ul className="space-y-0.5 text-xs">
          {review.checks.map((line) => <li key={line} className="flex items-start gap-1 text-mint-ink"><Check className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />{line}</li>)}
        </ul>
        {error === null ? null : <p role="alert" className="rounded-xl bg-coral-soft px-3 py-2 text-sm text-coral-ink">{error.text}</p>}
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
          <Button type="button" variant="soft" data-autofocus disabled={sending} className="px-3.5 pointer-coarse:h-11" onClick={onCancel}>{locked ? 'Close' : 'Back to editing'}</Button>
          {/* The label carries a name of any length, so it may wrap instead of pushing out of the dialog. */}
          <Button
            type="button"
            variant="cta"
            disabled={sending || locked}
            onClick={onConfirm}
            className="h-auto min-h-9 whitespace-normal px-3.5 pointer-coarse:min-h-11 disabled:pointer-events-auto disabled:cursor-not-allowed disabled:hover:bg-primary"
          >
            <span key={sending ? 'busy' : 'idle'} className="swap-in">{sending ? 'Sending…' : `Yes, send to ${recipient.name}`}</span>
          </Button>
        </div>
      </motion.div>
    </motion.div>
  );
}
