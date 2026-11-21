import { useEffect, useRef, type CSSProperties } from 'react';
import { Toaster, toast as sonner } from 'sonner';

export interface ToastMessage {
  id: number;
  text: string;
  undo?: () => void;
  /** A failure: stays long enough to read, in the coral warning tones, with a close button. */
  kind?: 'error';
}

/** 2.2s, 6s when it carries an Undo, 8s for a failure. */
const SHORT_MS = 2200;
const UNDO_MS = 6000;
const ERROR_MS = 8000;

/** Sonner reads these to paint the toast in the app's own ink-on-scrim look. */
const TOAST_VARS = {
  '--normal-bg': 'var(--jh-scrim-ink)',
  '--normal-text': 'var(--jh-canvas)',
  '--normal-border': 'transparent',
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
    const key = toast.kind === 'error'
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

  return <Toaster position="bottom-center" offset={24} mobileOffset={{ bottom: 'calc(var(--jh-nav-clear) + 0.5rem)', left: 16, right: 16 }} visibleToasts={1} style={TOAST_VARS} />;
}
