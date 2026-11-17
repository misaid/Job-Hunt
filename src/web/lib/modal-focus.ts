import { useEffect, useRef, type RefObject } from 'react';

/** Everything a keyboard user can land on: enabled controls, links, and explicit tab stops. */
export const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/**
 * Where a Tab press should send focus so it never leaves a modal: the index to focus, or null to let
 * the browser move on by itself. `active` is the index of the focused control, -1 when focus is outside.
 */
export function tabTarget(count: number, active: number, shift: boolean): number | null {
  if (count === 0) return null;
  if (active < 0) return shift ? count - 1 : 0;
  if (shift && active === 0) return count - 1;
  if (!shift && active === count - 1) return 0;
  return null;
}

export interface ModalFocusOptions {
  /** Selector for the control that gets focus first. Falls back to the first focusable control. */
  initialFocus?: string;
  /** Called on Escape. Omit when the owner already handles it. */
  onEscape?: () => void;
  /** The dialog is on its way out (an exit animation): it stops answering Escape and Tab. */
  paused?: boolean;
}

/** Open modals that hold the page still, and the body overflow found before the first of them. */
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

/**
 * Modal behaviour for a dialog node: focus moves in when it opens, Tab and Shift+Tab cycle inside it,
 * Escape asks to close, the page behind stops scrolling, and focus goes back to whatever opened it
 * when it closes.
 */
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
