import { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';

export interface ToastMessage {
  id: number;
  text: string;
  undo?: () => void;
}

/** Bottom toast: 2.2s, or 6s when it carries an Undo. */
export function Toast({ toast, onDone }: { toast: ToastMessage | null; onDone: () => void }) {
  useEffect(() => {
    if (toast === null) return undefined;
    const timer = setTimeout(onDone, toast.undo === undefined ? 2200 : 6000);
    return () => clearTimeout(timer);
  }, [toast, onDone]);

  return (
    <AnimatePresence>
      {toast === null ? null : (
        <motion.div
          key={toast.id}
          role="status"
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 30 }}
          transition={{ duration: 0.25, ease: [0.23, 1, 0.32, 1] }}
          className="fixed left-1/2 top-3 z-50 max-w-[calc(100vw-2rem)] sm:bottom-6 sm:top-auto flex -translate-x-1/2 items-center gap-3 rounded-xl bg-scrim-ink px-4 py-2.5 text-sm font-semibold text-canvas shadow-lg"
        >
          {toast.text}
          {toast.undo === undefined ? null : (
            <button type="button" className="font-bold underline underline-offset-2" onClick={() => { toast.undo?.(); onDone(); }}>Undo</button>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
