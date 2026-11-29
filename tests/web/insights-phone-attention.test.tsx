// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import Insights from '@/views/Insights';
import type { PerfPayload } from '../../src/shared/api-contract';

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
    { rung: 'accepted_not_messaged', label: 'Accepted, message them', count: 2 },
    { rung: 'drafted_unsent', label: 'Drafted, never sent', count: 1 },
  ],
  attentionPeople: 4,
};

const labels = ['Replied, your turn', 'Accepted, message them', 'Drafted, never sent'];

const render = (p: PerfPayload) =>
  renderToStaticMarkup(<Insights payload={p} groupBy="company" onGroupBy={() => {}} />);

/** The `<li>` row for the given attention label. */
const attentionRow = (html: string, label: string): string => {
  const rows = html.match(/<li[^>]*>[\s\S]*?<\/li>/g) ?? [];
  const row = rows.find((r) => r.includes(label));
  if (!row) throw new Error(`attention row not found: ${label}`);
  return row;
};

const liClasses = (rowHtml: string): string[] => {
  const m = rowHtml.match(/<li[^>]+class="([^"]*)"/);
  return (m?.[1] ?? '').split(/\s+/);
};

describe('Insights attention rows are actionable on phones', () => {
  it('renders all counted attention rows', () => {
    const html = render(payload);
    for (const label of labels) expect(html).toContain(label);
  });

  it('gives every counted attention row a 44px phone touch target without changing desktop sizing', () => {
    const html = render(payload);
    for (const label of labels) {
      const classes = liClasses(attentionRow(html, label));
      expect(classes).toContain('flex');
      expect(classes).toContain('items-center');
      expect(classes).toContain('justify-between');
      expect(classes).toContain('gap-3');
      // phone-scoped 44px target
      expect(classes).toContain('max-md:min-h-[44px]');
      // desktop sizing untouched
      expect(classes).not.toContain('min-h-[44px]');
    }
  });

  it('makes each counted attention row a tappable surface on phones only', () => {
    const html = render(payload);
    for (const label of labels) {
      const classes = liClasses(attentionRow(html, label));
      expect(classes).toContain('max-md:rounded-xl');
      expect(classes).toContain('max-md:bg-surface-2');
      expect(classes).toContain('max-md:px-3');
      expect(classes).toContain('max-md:py-2');
      // desktop markup untouched
      expect(classes).not.toContain('rounded-xl');
      expect(classes).not.toContain('bg-surface-2');
      expect(classes).not.toContain('px-3');
      expect(classes).not.toContain('py-2');
    }
  });

  it('adds a phone-only chevron affordance to each counted attention row', () => {
    const html = render(payload);
    for (const label of labels) {
      const row = attentionRow(html, label);
      expect(row).toMatch(/<svg[\s\S]*?max-md:block[\s\S]*?<\/svg>/);
      // the chevron is hidden on desktop, shown on phones
      expect(row.match(/max-md:block/g)).toHaveLength(1);
    }
  });

  it('still hides zero-count attention rows on phones', () => {
    const html = render(payload);
    expect(html).toContain('max-md:hidden');
  });
});
