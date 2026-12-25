import { useEffect, useRef, useState } from 'react';
import { animate } from 'motion/react';

function motionAllowed(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: no-preference)').matches;
}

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
