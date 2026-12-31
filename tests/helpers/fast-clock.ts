import { afterEach, beforeEach, vi } from 'vitest';

/**
 * Runs each test in the file on a fake clock that jumps straight to the next timer, so code that waits like a person does
 * (typing pauses, confirmation polls) keeps its order and its deadlines without the wall-clock wait.
 */
export function useFastClock(): void {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setTimerTickMode('nextTimerAsync');
  });
  afterEach(() => { vi.useRealTimers(); });
}
