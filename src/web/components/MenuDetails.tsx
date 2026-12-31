import { useEffect, useRef, type ComponentPropsWithoutRef } from 'react';

/** A `<details>` popover that also closes on Escape, an outside press, or focus moving elsewhere. */
export function MenuDetails({ pinned = false, ...props }: ComponentPropsWithoutRef<'details'> & { pinned?: boolean }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const onPress = (event: Event): void => {
      const menu = ref.current;
      if (menu?.open && menu.dataset.pinned === undefined && !menu.contains(event.target as Node)) menu.open = false;
    };
    const onKey = (event: KeyboardEvent): void => {
      const menu = ref.current;
      if (event.key !== 'Escape' || !menu?.open || menu.dataset.pinned !== undefined) return;
      event.preventDefault();
      menu.open = false;
      menu.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown', onPress);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onPress); document.removeEventListener('keydown', onKey); };
  }, []);
  return (
    <details
      {...props}
      {...(pinned ? { open: true, 'data-pinned': true } : {})}
      ref={ref}
      onBlur={(event) => { if (!pinned && event.relatedTarget !== null && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}
    />
  );
}
