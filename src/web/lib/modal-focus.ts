import { useEffect, useRef, type RefObject } from 'react';

export const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export function tabTarget(count: number, active: number, shift: boolean): number | null {
  if (count === 0) return null;
  if (active < 0) return shift ? count - 1 : 0;
  if (shift && active === 0) return count - 1;
  if (!shift && active === count - 1) return 0;
  return null;
}

export interface ModalFocusOptions {
  initialFocus?: string;
  onEscape?: () => void;
  paused?: boolean;
}

let scrollLocks = 0;
let overflowBefore = '';

/**
 * Stops the page behind a modal from scrolling. Counted, so stacked modals that close in any order
 * hand back exactly what the first one found, and only when the last one is gone.
 */
export function lockBodyScroll(): () => void {
  if (scrollLocks === 0) {
    overflowBefore = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  scrollLocks += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    scrollLocks -= 1;
    if (scrollLocks === 0) document.body.style.overflow = overflowBefore;
  };
}

export function useModalFocus(node: RefObject<HTMLElement | null>, options: ModalFocusOptions = {}): void {
  const latest = useRef(options);
  latest.current = options;
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = node.current;
    const items = (): HTMLElement[] => (root === null ? [] : [...root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)]);
    const first = latest.current.initialFocus === undefined ? null : root?.querySelector<HTMLElement>(latest.current.initialFocus) ?? null;
    (first ?? items()[0] ?? root)?.focus();
    const unlock = lockBodyScroll();
    const onKey = (event: KeyboardEvent): void => {
      if (latest.current.paused === true) return;
      if (event.key === 'Escape' && latest.current.onEscape !== undefined) {
        event.preventDefault();
        latest.current.onEscape();
        return;
      }
      if (event.key !== 'Tab' || root === null) return;
      const list = items();
      const active = list.indexOf(document.activeElement as HTMLElement);
      const target = tabTarget(list.length, root.contains(document.activeElement) ? active : -1, event.shiftKey);
      if (target === null) return;
      event.preventDefault();
      list[target]?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      unlock();
      // An exit animation delays this cleanup. If the owner has put focus somewhere on purpose in the
      // meantime, leave it there; restore only when focus was lost with the dialog (or is still in it).
      const active = document.activeElement;
      if (active === null || active === document.body || (root !== null && root.contains(active))) opener?.focus();
    };
  }, [node]);
}
