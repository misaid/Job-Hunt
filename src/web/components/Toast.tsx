import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { Toaster, toast as sonner } from 'sonner';

export interface ToastMessage {
  id: number;
  text: string;
  undo?: () => void;
  kind?: 'error' | 'loading';
}

export function useToast(): { toast: ToastMessage | null; show: (message: Omit<ToastMessage, 'id'>) => void; dismiss: () => void } {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const nextId = useRef(0);
  const show = useCallback((message: Omit<ToastMessage, 'id'>): void => {
    nextId.current += 1;
    setToast({ id: nextId.current, ...message });
  }, []);
  const dismiss = useCallback(() => setToast(null), []);
  return { toast, show, dismiss };
}

const SHORT_MS = 2200;
const UNDO_MS = 6000;
const ERROR_MS = 8000;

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

export function Toast({ toast, onDone }: { toast: ToastMessage | null; onDone: () => void }) {
  const done = useRef(onDone);
  done.current = onDone;
  const shown = useRef<{ id: number; key: string | number } | null>(null);

  useEffect(() => {
    if (toast === null) {
      if (shown.current !== null) { sonner.dismiss(shown.current.key); shown.current = null; }
      return;
    }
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

  useEffect(() => () => { sonner.dismiss(); shown.current = null; }, []);

  return <Toaster position="bottom-center" offset={24} mobileOffset={{ bottom: 'calc(var(--jh-nav-clear) + 0.75rem + var(--jh-buddy-clear))', left: 16, right: 16 }} visibleToasts={1} style={TOAST_VARS} toastOptions={{ className: 'jh-toast' }} />;
}
