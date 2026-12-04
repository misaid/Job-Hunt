import { useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useModalFocus } from '@/lib/modal-focus';

/**
 * A phone sheet: one surface that rises over a scrim. It holds the secondary actions a phone screen has no room to show
 * (a page's menu, a filter set, a card's actions) so the page itself stays to the one thing you came for. It reuses the
 * modal focus helper: focus lands inside, Tab stays inside, Escape closes, the page behind stops scrolling and focus
 * returns to whatever opened it. The scrim fades while the sheet rises; reduced motion keeps only a short fade.
 * Drawn above the floating section bar (z-50) and into the body, so a transformed page wrapper cannot trap it.
 */
export function BottomSheet({ open, onClose, label, title, children }: { open: boolean; onClose: () => void; label: string; title?: string; children: ReactNode }) {
  return createPortal(
    <AnimatePresence>
      {open ? <SheetPanel key="sheet" onClose={onClose} label={label} title={title}>{children}</SheetPanel> : null}
    </AnimatePresence>,
    document.body,
  );
}

function SheetPanel({ onClose, label, title, children }: { onClose: () => void; label: string; title: string | undefined; children: ReactNode }) {
  const sheet = useRef<HTMLDivElement>(null);
  const calm = useReducedMotion() === true;
  useModalFocus(sheet, { onEscape: onClose });
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <motion.div
        aria-hidden="true"
        data-sheet-scrim
        className="absolute inset-0 bg-scrim"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: { duration: calm ? 0.12 : 0.18 } }}
        transition={{ duration: calm ? 0.12 : 0.2, ease: 'easeOut' }}
        onPointerDown={onClose}
      />
      <motion.div
        ref={sheet}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className="relative max-h-[85dvh] w-full overflow-y-auto overscroll-contain rounded-t-2xl border-t border-line bg-surface px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 shadow-[0_-12px_32px_-16px_color-mix(in_srgb,var(--jh-scrim-ink)_45%,transparent)] outline-none"
        initial={calm ? { opacity: 0 } : { y: '100%' }}
        animate={calm ? { opacity: 1 } : { y: 0 }}
        exit={calm ? { opacity: 0, transition: { duration: 0.12 } } : { y: '100%', transition: { duration: 0.18, ease: [0.4, 0, 1, 1] } }}
        transition={{ duration: calm ? 0.12 : 0.26, ease: [0.32, 0.72, 0, 1] }}
      >
        <span aria-hidden="true" className="mx-auto mb-2 block h-1 w-10 rounded-full bg-line" />
        {title === undefined ? null : <h2 className="card-h truncate px-3 pb-2">{title}</h2>}
        {children}
      </motion.div>
    </div>
  );
}

/** One row of a sheet's action list: a 56px target, label left, optional note under it. */
export function SheetAction({ children, note, onClick, disabled = false, danger = false, busy = false }: { children: ReactNode; note?: string | undefined; onClick: () => void; disabled?: boolean; danger?: boolean; busy?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-busy={busy ? true : undefined}
      onClick={onClick}
      className={`flex min-h-14 w-full flex-col items-start justify-center rounded-xl px-3 text-left text-[15px] font-bold outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${danger ? 'text-coral-ink hover:bg-coral-soft' : 'text-ink hover:bg-surface-2'}`}
    >
      {children}
      {note === undefined ? null : <span className="text-xs font-medium text-ink-muted">{note}</span>}
    </button>
  );
}
