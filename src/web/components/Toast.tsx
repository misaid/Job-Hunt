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
          exit={{ opacity: 0, y: 20 }}
          className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-xl bg-scrim-ink px-4 py-2.5 text-sm font-semibold text-canvas shadow-lg"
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
