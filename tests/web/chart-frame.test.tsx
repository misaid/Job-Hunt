// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChartFrame } from '@/components/charts/chart-kit';

afterEach(cleanup);

describe('ChartFrame', () => {
  it('paints its frame first and mounts the chart afterwards, so many charts never block one render', async () => {
    render(<ChartFrame id="a" caption="A"><span data-testid="chart-a" /></ChartFrame>);
    // The frame (and its reserved height) is there at once; the chart is not.
    expect(document.querySelector('[data-chart="a"]')).not.toBeNull();
    expect(screen.queryByTestId('chart-a')).toBeNull();
    expect(await screen.findByTestId('chart-a')).toBeTruthy();
  });

  it('mounts several charts in separate tasks, not all at once', async () => {
    const mounted: number[] = [];
    const Probe = ({ n }: { n: number }) => { mounted.push(n); return <span data-testid={`c${n}`} />; };
    render(<>{[1, 2, 3].map((n) => <ChartFrame key={n} id={`c${n}`} caption="c"><Probe n={n} /></ChartFrame>)}</>);
    await waitFor(() => expect(screen.getByTestId('c1')).toBeTruthy());
    // When the first has landed the others are still waiting their turn.
    expect(screen.queryByTestId('c3')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('c3')).toBeTruthy());
    expect(mounted).toEqual([1, 2, 3]);
  });

  it('still names the chart in server-rendered markup', () => {
    expect(renderToStaticMarkup(<ChartFrame id="funnel" caption="Funnel"><i /></ChartFrame>)).toContain('data-chart="funnel"');
  });
});
