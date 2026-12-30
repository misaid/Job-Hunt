import { useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useModalFocus } from '@/lib/modal-focus';

/** Drawn above the floating section bar (z-50) and into the body, so a transformed page wrapper cannot trap it. */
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
  useModalFocus(sheet, { onEscape: onClose });
  return (
    <SheetFrame sheet={sheet} onClose={onClose} scrimAttr="data-sheet-scrim" label={label} tabIndex={-1} className="max-h-[85dvh] overflow-y-auto overscroll-contain px-4 outline-none">
      {title === undefined ? null : <h2 className="card-h truncate px-3 pb-2">{title}</h2>}
      {children}
    </SheetFrame>
  );
}

export function SheetFrame({ sheet, onClose, scrimAttr, label, id, tabIndex, className, children }: { sheet: RefObject<HTMLDivElement | null>; onClose: () => void; scrimAttr: string; label: string; id?: string; tabIndex?: number; className: string; children: ReactNode }) {
  const calm = useReducedMotion() === true;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <motion.div
        aria-hidden="true"
        {...{ [scrimAttr]: true }}
        className="absolute inset-0 bg-scrim"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: { duration: calm ? 0.12 : 0.18 } }}
        transition={{ duration: calm ? 0.12 : 0.2, ease: 'easeOut' }}
        onPointerDown={onClose}
      />
      <motion.div
        ref={sheet}
        id={id}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={tabIndex}
        className={`relative w-full rounded-t-2xl border-t border-line bg-surface pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 shadow-[0_-8px_24px_-18px_color-mix(in_srgb,var(--jh-scrim-ink)_30%,transparent)] ${className}`}
        initial={calm ? { opacity: 0 } : { y: '100%' }}
        animate={calm ? { opacity: 1 } : { y: 0 }}
        exit={calm ? { opacity: 0, transition: { duration: 0.12 } } : { y: '100%', transition: { duration: 0.18, ease: [0.4, 0, 1, 1] } }}
        transition={{ duration: calm ? 0.12 : 0.26, ease: [0.32, 0.72, 0, 1] }}
      >
        <span aria-hidden="true" className="mx-auto mb-2 block h-1 w-10 rounded-full bg-line" />
        {children}
      </motion.div>
    </div>
  );
}

export function SheetAction({ children, note, onClick, disabled = false, danger = false, busy = false }: { children: ReactNode; note?: string | undefined; onClick: () => void; disabled?: boolean; danger?: boolean; busy?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-busy={busy ? true : undefined}
      onClick={onClick}
      className={`flex min-h-14 w-full flex-col items-start justify-center rounded-xl px-3 text-left text-[15px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${danger ? 'text-coral-ink hover:bg-coral-soft' : 'text-ink hover:bg-surface-2'}`}
    >
      {children}
      {note === undefined ? null : <span className="text-xs font-medium text-ink-muted">{note}</span>}
    </button>
  );
}
