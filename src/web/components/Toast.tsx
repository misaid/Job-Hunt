import { useEffect, useRef, type CSSProperties } from 'react';
import { Toaster, toast as sonner } from 'sonner';

export interface ToastMessage {
  id: number;
  text: string;
  undo?: () => void;
  /** A failure: stays long enough to read, in the coral warning tones, with a close button. `loading` is work in flight: a spinner that stays until the view replaces or clears it. */
  kind?: 'error' | 'loading';
}

/** 2.2s, 6s when it carries an Undo, 8s for a failure. */
const SHORT_MS = 2200;
const UNDO_MS = 6000;
const ERROR_MS = 8000;

/** Sonner reads these to paint the toast in the app's own surface and ink, in both themes (the shape and shadow are in index.css, `.jh-toast`). */
const TOAST_VARS = {
  '--normal-bg': 'var(--jh-surface)',
  '--normal-text': 'var(--jh-ink)',
  '--normal-border': 'var(--jh-line)',
  '--border-radius': '14px',
  '--error-bg': 'var(--jh-coral-soft)',
  '--error-text': 'var(--jh-coral-ink)',
  '--error-border': 'var(--jh-coral-ink)',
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
    const gone = (): void => { if (shown.current?.id === id) { shown.current = null; done.current(); } };
    const common = { id: `jh-toast-${id}`, onDismiss: gone, onAutoClose: gone };
    const key = toast.kind === 'loading'
      ? sonner.loading(toast.text, { ...common, duration: Infinity })
      : toast.kind === 'error'
      // richColors is what makes Sonner read the --error-* variables above.
      ? sonner.error(toast.text, { ...common, duration: ERROR_MS, closeButton: true, richColors: true })
      : sonner(toast.text, {
        ...common,
        duration: toast.undo === undefined ? SHORT_MS : UNDO_MS,
        ...(toast.undo === undefined ? {} : { action: { label: 'Undo', onClick: () => { toast.undo?.(); } } }),
      });
    shown.current = { id, key };
  }, [toast]);

  // Leaving the view takes its toast with it.
  useEffect(() => () => { sonner.dismiss(); shown.current = null; }, []);

  return <Toaster position="bottom-center" offset={24} mobileOffset={{ bottom: 'calc(var(--jh-nav-clear) + 0.75rem + var(--jh-buddy-clear))', left: 16, right: 16 }} visibleToasts={1} style={TOAST_VARS} toastOptions={{ className: 'jh-toast' }} />;
}
