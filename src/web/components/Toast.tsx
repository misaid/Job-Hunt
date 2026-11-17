import { useEffect, useRef, type CSSProperties } from 'react';
import { Toaster, toast as sonner } from 'sonner';

export interface ToastMessage {
  id: number;
  text: string;
  undo?: () => void;
}

/** 2.2s, or 6s when it carries an Undo. */
const SHORT_MS = 2200;
const UNDO_MS = 6000;

/** Sonner reads these to paint the toast in the app's own ink-on-scrim look. */
const TOAST_VARS = {
  '--normal-bg': 'var(--jh-scrim-ink)',
  '--normal-text': 'var(--jh-canvas)',
  '--normal-border': 'transparent',
  fontFamily: 'inherit',
} as CSSProperties;

/**
 * Bottom toast, drawn by Sonner. The views keep their one-toast-at-a-time state; this mirrors it
 * into Sonner and reports back through `onDone` when the toast is gone for any reason.
 */
export function Toast({ toast, onDone }: { toast: ToastMessage | null; onDone: () => void }) {
  const done = useRef(onDone);
  done.current = onDone;
  const shown = useRef<{ id: number; key: string | number } | null>(null);

  useEffect(() => {
    if (toast === null) {
      if (shown.current !== null) { sonner.dismiss(shown.current.key); shown.current = null; }
      return;
    }
    // A newer toast replaces the one on screen instead of stacking under it.
    if (shown.current !== null) sonner.dismiss(shown.current.key);
    const id = toast.id;
    const key = sonner(toast.text, {
      id: `jh-toast-${id}`,
      duration: toast.undo === undefined ? SHORT_MS : UNDO_MS,
      ...(toast.undo === undefined ? {} : { action: { label: 'Undo', onClick: () => { toast.undo?.(); } } }),
      onDismiss: () => { if (shown.current?.id === id) { shown.current = null; done.current(); } },
      onAutoClose: () => { if (shown.current?.id === id) { shown.current = null; done.current(); } },
    });
    shown.current = { id, key };
  }, [toast]);

  // Leaving the view takes its toast with it.
  useEffect(() => () => { sonner.dismiss(); shown.current = null; }, []);

  return <Toaster position="bottom-center" offset={24} mobileOffset={16} visibleToasts={1} style={TOAST_VARS} />;
}
