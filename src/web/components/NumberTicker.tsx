import { useEffect, useRef, useState } from 'react';
import { animate } from 'motion/react';

/** Only a real browser that allows motion counts up. Server rendering and tests get the final number straight away. */
function motionAllowed(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: no-preference)').matches;
}

/**
 * A number that counts up to its value the first time it appears, then from the old value to the new one when it changes.
 * Ease-out, so the first digits move at once. The text is real, so it stays selectable and readable by assistive tech.
 */
export function NumberTicker({ value, format }: { value: number; format: (n: number) => string }) {
  const [shown, setShown] = useState(() => (motionAllowed() ? 0 : value));
  const from = useRef(shown);
  useEffect(() => {
    if (!motionAllowed()) {
      from.current = value;
      setShown(value);
      return undefined;
    }
    const controls = animate(from.current, value, {
      duration: 0.3,
      ease: [0.23, 1, 0.32, 1],
      onUpdate: (latest) => { from.current = latest; setShown(latest); },
    });
    return () => controls.stop();
  }, [value]);
  return <>{format(shown)}</>;
}
