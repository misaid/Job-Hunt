// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import Insights from '@/views/Insights';
import type { PerfPayload } from '../../src/shared/api-contract';

afterEach(cleanup);

const payload: PerfPayload = {
  funnel: [{ key: 'discovered', label: 'Discovered', count: 48, percentOfDiscovered: null }],
  overTime: [],
  groups: { groupBy: 'company', groups: [], totals: { sent: 20, accepted: 8, replied: 3, acceptRate: 40, replyRate: 15 } },
  scores: { buckets: [], total: 0, min: 0, max: 0 },
  pacing: { rows: [] },
  timeToAccept: { buckets: [], total: 0, min: 0, max: 0, unit: 'days' },
  timeToReply: { buckets: [], total: 0, min: 0, max: 0, unit: 'days' },
  heatmap: { dayparts: ['Morning'], rows: [{ day: 'Mon', counts: [4] }], max: 4 },
  pipeline: [{ stage: 'applied', label: 'Applied', count: 5 }],
  leaderboard: [],
  attention: [
    { rung: 'replied_awaiting', label: 'Replied, your turn', count: 2 },
    { rung: 'followups_due', label: 'Follow-ups due', count: 2 },
    { rung: 'drafted_unsent', label: 'Drafts', count: 1 },
    { rung: 'new_jobs', label: 'New jobs', count: 0 },
  ],
  attentionPeople: 4,
};

const show = () => render(<Insights payload={payload} groupBy="company" onGroupBy={() => {}} />);

describe('Insights on phones', () => {
  it('explains the overlap beside the headline instead of in a tiny footnote', () => {
    show();
    const headline = screen.getByText(/people are waiting on you/);
    const note = screen.getByText('Categories add up to 5 (lists overlap).');
    expect(note.parentElement).toBe(headline.parentElement);
    expect(note.className).toMatch(/(^|\s)hidden(\s|$)/);
    expect(note.className).toContain('max-md:block');
    expect(note.className).not.toMatch(/\btext-xs\b|\btext-ink-muted\b/);

    const footnote = screen.getByText('Lists overlap, so they add up to 5.');
    expect(footnote.className).toContain('max-md:hidden');
    expect(footnote.className).not.toMatch(/(^|\s)md:hidden(\s|$)/);
  });

  it('hides zero-count attention rows on phones but leaves them on desktop', () => {
    show();
    const zeroRow = screen.getByText('New jobs').closest('li');
    expect(zeroRow?.className).toContain('max-md:hidden');
    expect(zeroRow?.className).not.toMatch(/(^|\s)hidden(\s|$)/);

    const countedRow = screen.getByText('Replied, your turn').closest('li');
    expect(countedRow?.className).not.toContain('max-md:hidden');
  });
});
