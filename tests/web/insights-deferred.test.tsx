// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import Insights from '@/views/Insights';
import type { PerfPayload } from '../../src/shared/api-contract';

afterEach(cleanup);

const payload = {
  groups: { groupBy: 'company', groups: [], totals: { sent: 0, accepted: 0, replied: 0, acceptRate: 0, replyRate: 0 } },
  pipeline: [], attention: [], attentionPeople: 0, funnel: [], leaderboard: [],
  heatmap: { dayparts: [], rows: [], max: 0 },
  jobHeatmap: { weeks: [], rows: [], max: 0 },
  overTime: [], scores: { buckets: [] }, pacing: { rows: [] }, timeToAccept: { buckets: [] }, timeToReply: { buckets: [] },
} as unknown as PerfPayload;

describe('Insights deferred charts', () => {
  it('shows the numbers at once and the chart section once the background pass has run', async () => {
    render(<Insights payload={payload} groupBy="company" onGroupBy={() => {}} />);
    expect(screen.getByText('People contacted')).toBeTruthy();
    expect(await screen.findByText('By company')).toBeTruthy();
  });
});
