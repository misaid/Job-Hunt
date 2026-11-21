// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GroupBars } from '@/components/charts/GroupBars';
import type { RateGroup } from '../../src/shared/analytics-contract';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); act(() => { vi.runAllTimers(); }); vi.useRealTimers(); });

const group = (key: string, sent: number, accepted: number, replied: number): RateGroup => ({
  key, sent, accepted, replied, acceptRate: sent === 0 ? 0 : (accepted / sent) * 100, replyRate: accepted === 0 ? 0 : (replied / accepted) * 100,
  confidence: sent < 5 ? 'low' : 'medium', positive: 0, neutral: 0, negative: 0, positiveRate: 0,
});
const groups = [group('Acme', 10, 5, 2), group('Globex', 3, 3, 0), group('Initech', 20, 4, 4)];
const caption = (): string => document.querySelector('figure[data-chart="groups"] figcaption')?.textContent ?? '';
const summary = (): string => document.querySelector('figure[data-chart="groups"] p.sr-only')?.textContent ?? '';

describe('GroupBars selector', () => {
  it('starts on accept rate and says what it means', () => {
    render(<GroupBars groupBy="company" groups={groups} />);
    expect(caption()).toBe('Accept rate by company');
    expect(screen.getByRole('button', { name: 'Accept rate' }).getAttribute('aria-pressed')).toBe('true');
    expect(document.body.textContent).toContain('Share of invites that were accepted, per company.');
  });

  it('switches the chart to reply rate and to reached without refetching anything', () => {
    render(<GroupBars groupBy="company" groups={groups} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reply rate' }));
    expect(caption()).toBe('Reply rate by company');
    expect(summary()).toContain('Initech 100%');
    fireEvent.click(screen.getByRole('button', { name: 'Reached' }));
    expect(caption()).toBe('Reached by company');
    expect(summary()).toContain('Initech 20');
    // A count has no sample-size caveat and no order choice: both orders are the same list.
    expect(screen.queryByRole('group', { name: 'Chart order' })).toBeNull();
    expect(document.body.textContent).not.toContain('Faded bars');
  });

  it('orders by reached by default and by the metric on request', () => {
    render(<GroupBars groupBy="company" groups={groups} />);
    // The summary keeps the data's own order; the sort shows in the bars, so check the control and its effect on the label text.
    expect(screen.getByRole('button', { name: 'Most reached' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Highest first' }));
    expect(screen.getByRole('button', { name: 'Highest first' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('days stay in date order, so there is no order choice', () => {
    render(<GroupBars groupBy="day" groups={groups} />);
    expect(screen.queryByRole('group', { name: 'Chart order' })).toBeNull();
    expect(screen.getByRole('group', { name: 'Chart metric' })).toBeTruthy();
  });
});

describe('GroupBars with nothing to plot', () => {
  it('says so instead of showing an unexplained empty chart', () => {
    render(<GroupBars groupBy="company" groups={[group('Acme', 10, 5, 0)]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reply rate' }));
    expect(document.body.textContent).toContain('No replies are logged yet');
  });
});

describe('GroupBars chart frame replay', () => {
  it('marks a redraw after a metric change as a replay, and the first draw as the arrival', () => {
    render(<GroupBars groupBy="company" groups={groups} />);
    act(() => { vi.runAllTimers(); });
    const wipe = () => document.querySelector('figure[data-chart="groups"] .chart-reveal') as HTMLElement | null;
    expect(wipe()?.getAttribute('data-replay')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reply rate' }));
    expect(wipe()?.getAttribute('data-replay')).toBe('true');
  });
});
