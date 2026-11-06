// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChartFrame } from '@/components/charts/chart-kit';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  cleanup();
  // Drain anything left in the module-level queue so no test inherits another's.
  act(() => { vi.runAllTimers(); });
  vi.useRealTimers();
});

/** Runs exactly one pending timer (one task). */
const step = (): void => { act(() => { vi.advanceTimersToNextTimer(); }); };

describe('ChartFrame', () => {
  it('paints its frame first and mounts the chart afterwards, so many charts never block one render', () => {
    render(<ChartFrame id="a" caption="A"><span data-testid="chart-a" /></ChartFrame>);
    // The frame (and its reserved height) is there at once; the chart is not.
    expect(document.querySelector('[data-chart="a"]')).not.toBeNull();
    expect(screen.queryByTestId('chart-a')).toBeNull();
    act(() => { vi.runAllTimers(); });
    expect(screen.getByTestId('chart-a')).toBeTruthy();
  });

  it('mounts several charts in separate tasks, not all at once', () => {
    render(<>{[1, 2, 3].map((n) => <ChartFrame key={n} id={`c${n}`} caption="c"><span data-testid={`c${n}`} /></ChartFrame>)}</>);
    for (let guard = 0; guard < 20 && screen.queryByTestId('c1') === null; guard += 1) step();
    // The moment the first has landed, the others are still waiting their turn.
    expect(screen.getByTestId('c1')).toBeTruthy();
    expect(screen.queryByTestId('c2')).toBeNull();
    expect(screen.queryByTestId('c3')).toBeNull();
    for (let guard = 0; guard < 20 && screen.queryByTestId('c3') === null; guard += 1) step();
    expect(screen.getByTestId('c2')).toBeTruthy();
    expect(screen.getByTestId('c3')).toBeTruthy();
  });

  it('a chart that unmounts before its turn is dropped from the queue', () => {
    const { rerender } = render(<>
      <ChartFrame id="x" caption="x"><span data-testid="x" /></ChartFrame>
      <ChartFrame id="y" caption="y"><span data-testid="y" /></ChartFrame>
    </>);
    rerender(<ChartFrame id="y" caption="y"><span data-testid="y" /></ChartFrame>);
    act(() => { vi.runAllTimers(); });
    expect(screen.queryByTestId('x')).toBeNull();
    expect(screen.getByTestId('y')).toBeTruthy();
  });

  it('still names the chart in server-rendered markup', () => {
    expect(renderToStaticMarkup(<ChartFrame id="funnel" caption="Funnel"><i /></ChartFrame>)).toContain('data-chart="funnel"');
  });
});

describe('ChartFrame when animation frames never fire', () => {
  it('still mounts its chart from the fallback timer', () => {
    vi.stubGlobal('requestAnimationFrame', () => 0); // a frame that never arrives
    render(<ChartFrame id="z" caption="z"><span data-testid="z" /></ChartFrame>);
    expect(screen.queryByTestId('z')).toBeNull();
    act(() => { vi.advanceTimersByTime(300); });
    expect(screen.getByTestId('z')).toBeTruthy();
    vi.unstubAllGlobals();
  });
});
