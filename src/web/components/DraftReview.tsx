import { useEffect, useReducer, useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import ReviewDialog from '@/components/ReviewDialog';
import { Toast, type ToastMessage } from '@/components/Toast';
import { postJson } from '@/lib/api';
import { ReviewFlow } from '@/lib/compose';
import type { DraftView } from '@/lib/chat';

export interface DraftReviewProps {
  draft: DraftView;
  onClose: () => void;
  onSent: () => void;
}

/**
 * A chat draft reviewed and sent where it was made. The same review-and-send state machine and send transition as
 * Outreach, so a draft cannot be sent without a fresh review and an explicit confirmation. Confirming drops the
 * dialog and lets the "Sending…" toast take over; success confirms the send and a failure brings the dialog back with
 * the reason. The host stays mounted until that toast is done, so the outcome is not lost when the chat popover closes.
 */
export default function DraftReview({ draft, onClose, onSent }: DraftReviewProps) {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [sent, setSent] = useState(false);
  const name = useRef(draft.name);
  const started = useRef(false);
  const onSentRef = useRef(onSent);
  onSentRef.current = onSent;
  const flowRef = useRef<ReviewFlow | null>(null);
  if (flowRef.current === null && draft.personId !== null) {
    flowRef.current = new ReviewFlow(
      postJson,
      `/api/person/${encodeURIComponent(draft.personId)}`,
      rerender,
      () => {
        setSent(true);
        setToast({ id: Date.now(), text: `Sent to ${name.current}` });
        onSentRef.current();
      },
      () => {
        // ReviewFlow stores the reason in its state; the alert below shows it. Do not close here, or the reason would
        // unmount with the dialog before the reader can see why nothing was sent.
      },
    );
  }
  const flow = flowRef.current;
  const { review, reviewing, sending, error } = flow?.state ?? { review: null, reviewing: false, sending: false, error: null };
  if (review !== null) name.current = review.recipient.name;
  useEffect(() => {
    if (flow === null || started.current) return;
    started.current = true;
    void flow.start(draft.text);
  }, [flow, draft.text]);
  useEffect(() => {
    if (sending) setToast({ id: Date.now(), text: `Sending to ${name.current}…`, kind: 'loading' });
    else setToast((shown) => (shown?.kind === 'loading' ? null : shown));
  }, [sending]);

  if (flow === null) {
    return <Toast toast={{ id: Date.now(), text: `Open ${draft.name} in Outreach to review this draft.`, kind: 'error' }} onDone={onClose} />;
  }
  return (
    <>
      <AnimatePresence>
        {review === null || sending || sent ? null : (
          <ReviewDialog
            review={review}
            onConfirm={() => { void flow.confirm(); }}
            onCancel={() => { flow.cancel(); onClose(); }}
            sending={sending}
            error={error}
          />
        )}
        {review !== null || error === null || sent ? null : (
          <div role="alert" className="fixed inset-x-3 bottom-3 z-40 mx-auto max-w-lg rounded-2xl bg-surface p-4 text-sm text-coral-ink shadow-[0_8px_20px_-12px_color-mix(in_srgb,var(--jh-scrim-ink)_30%,transparent)] sm:bottom-4">
            <p>{error.text}</p>
            <button type="button" onClick={onClose} className="mt-2 font-bold underline">Close</button>
          </div>
        )}
      </AnimatePresence>
      <Toast toast={toast} onDone={() => { if (sent) onClose(); else setToast(null); }} />
    </>
  );
}
