/** A short burst for an offer. Skipped when the person prefers reduced motion. */
export function celebrate(): void {
  if (typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  void import('canvas-confetti').then(({ default: confetti }) => {
    confetti({ particleCount: 90, spread: 80, origin: { y: 0.65 }, zIndex: 100, disableForReducedMotion: true });
  });
}
