// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import Board from '@/views/Board';
import Campaigns from '@/views/Campaigns';
import Insights from '@/views/Insights';
import Outreach from '@/views/Outreach';
import { HEAT_CLASS, heatLevel } from '@/lib/heat';
import type { CampaignsPayload, JobPayload, JobsPayload, PerfPayload, SummaryPayload } from '../../src/shared/api-contract';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const css = (file: string) => fs.readFileSync(path.resolve(__dirname, '../../src/web', file), 'utf8');

describe('campaign archive toast', () => {
  const row = (over: Partial<CampaignsPayload['campaigns'][number]> = {}) => ({
    campaignId: 'c1', company: 'Acme', roleTitle: 'Data Engineer', status: 'active', archivedAt: null as string | null, companyMediaKey: null,
    targets: 12, contacted: 3, accepted: 2, replied: 1, topScore: 61, createdAt: '2026-10-15T00:00:00.000Z', ...over,
  });

  it('archives with a toast that offers Undo, and Undo calls the inverse route', async () => {
    const posts: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => { posts.push(`${init?.method} ${url}`); return new Response('{}', { status: 200 }); }));
    render(<Campaigns payload={{ campaigns: [row()] }} onOpen={() => {}} />);
    fireEvent.click(document.querySelector('[data-archive-campaign="c1"]') as HTMLElement);
    const toast = await screen.findByText('Acme · Data Engineer archived');
    expect(toast).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(posts).toEqual(['POST /api/campaign/c1/archive', 'POST /api/campaign/c1/unarchive']));
    // Undo is final: the "restored" toast does not offer another Undo.
    expect(await screen.findByText('Acme · Data Engineer restored')).toBeTruthy();
    // (the first toast is still animating out for a moment, so wait for it)
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull());
  });

  it('does not dim the restore/detail links on an archived card', () => {
    render(<Campaigns payload={{ campaigns: [row({ archivedAt: '2026-10-20T00:00:00.000Z' })] }} onOpen={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Show archived/ }));
    const card = document.querySelector('[data-campaign-card="c1"]') as HTMLElement;
    expect(card.className).not.toContain('opacity-60');
    const restore = card.querySelector('[data-archive-campaign="c1"]') as HTMLElement;
    expect(restore.closest('.opacity-60')).toBeNull();
    // ...while the summary above them is still visibly de-emphasised.
    expect(card.querySelector('.opacity-60')).not.toBeNull();
  });
});

describe('board cards on touch', () => {
  const job = (id: string): JobPayload => ({
    id, title: `Role ${id}`, company: 'Acme', location: 'Edmonton', workplaceType: 'hybrid', url: '', postedText: '2 days ago', postedAt: '2026-10-10T00:00:00.000Z',
    status: 'applied', previousStatus: null, interviewAt: null, appliedAt: null, mediaKey: null, campaignId: null, fit: 72, contacted: 0, accepted: 0, replied: 0,
  });

  it('only the grip blocks touch scrolling, not the card body', () => {
    render(<Board payload={{ jobs: [job('a')] } as JobsPayload} onOpenJob={() => {}} />);
    const handle = screen.getByRole('button', { name: 'Drag Role a to another stage' });
    expect(handle.className).toContain('touch-none');
    const card = handle.closest('[data-stage] > div, [data-stage] div') as HTMLElement;
    expect(document.querySelectorAll('.touch-none')).toHaveLength(1);
    expect(card.className).not.toContain('touch-none');
  });

  it('shows a new payload on the same mounted board, keeping the view mode', () => {
    const { rerender } = render(<Board payload={{ jobs: [job('a')] } as JobsPayload} onOpenJob={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    expect(screen.getByText('Role a')).toBeTruthy();
    rerender(<Board payload={{ jobs: [job('a'), job('b')] } as JobsPayload} onOpenJob={() => {}} />);
    expect(screen.getByText('Role b')).toBeTruthy();
    // Still in List mode: the Segmented control for it is still pressed.
    expect(screen.getByRole('button', { name: 'List' }).getAttribute('aria-pressed')).toBe('true');
  });
});

describe('Outreach snooze', () => {
  const entry = (id: string, title: string) => ({ rung: 'replied_awaiting', personId: id, title, subtitle: 'Acme', at: '2026-10-20T00:00:00.000Z', mediaKey: null, score: 61 });
  const payload = (people: ReturnType<typeof entry>[]) => ({
    generatedAt: '2026-10-20T12:00:00.000Z', counts: { sent: 1, accepted: 1, pendingApprovals: 0 },
    rungs: { pendingApprovals: 0, groups: [{ rung: 'replied_awaiting', label: 'Replied', entries: people }] },
  }) as unknown as SummaryPayload;
  let calls: string[];
  beforeEach(() => {
    calls = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${String(input)}`);
      return new Response(JSON.stringify({ person: {}, scoreBreakdown: null, notes: null, campaigns: [], interactions: [], thread: null }), { status: 200 });
    }));
  });

  it('says "Snoozed N" with an honest undo that reverses it on the server', async () => {
    const onRefresh = vi.fn();
    render(<Outreach payload={payload([entry('p1', 'Dana Reed')])} onRefresh={onRefresh} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Tomorrow' }));
    expect(await screen.findByRole('heading', { name: 'Snoozed 1' })).toBeTruthy();
    expect(screen.queryByText('Inbox zero')).toBeNull();
    expect(screen.queryByText(/until you reload/)).toBeNull();
    expect(calls).toContain('POST /api/today/snooze');
    fireEvent.click(screen.getByRole('button', { name: 'Undo, bring them back' }));
    expect(await screen.findByRole('button', { name: 'Tomorrow' })).toBeTruthy();
    expect(calls).toContain('POST /api/today/unsnooze');
    expect(onRefresh).toHaveBeenCalledTimes(2);
  });

  it('the toast Undo puts back just that person', async () => {
    render(<Outreach payload={payload([entry('p1', 'Dana Reed'), entry('p2', 'Bo Low')])} />);
    fireEvent.click(await screen.findByRole('button', { name: 'In 3 days' }));
    expect(await screen.findByText('Snoozed Dana Reed until 3 days')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect((await screen.findAllByText('Dana Reed')).length).toBeGreaterThan(0);
    expect(calls).toContain('POST /api/today/unsnooze');
  });

  it('moves focus to the next person after a snooze', async () => {
    render(<Outreach payload={payload([entry('p1', 'Dana Reed'), entry('p2', 'Bo Low')])} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Tomorrow' }));
    await waitFor(() => expect(document.activeElement?.tagName).toBe('H2'));
    expect(document.activeElement?.textContent).toBe('Bo Low');
  });

  it('tags a person who is back from a snooze', async () => {
    const back = { ...entry('p1', 'Dana Reed'), snoozedAt: '2026-10-14T12:00:00.000Z' };
    render(<Outreach payload={payload([back])} />);
    expect((await screen.findAllByText(/^Snoozed from /)).length).toBeGreaterThan(0);
  });
});

describe('Insights', () => {
  const empty: PerfPayload = {
    funnel: [], overTime: [], groups: { groupBy: 'company', groups: [], totals: { sent: 0, accepted: 0, replied: 0, acceptRate: 0, replyRate: 0 } },
    scores: { buckets: [], total: 0, min: 0, max: 0 }, pacing: { rows: [] },
    timeToAccept: { buckets: [], total: 0, min: 0, max: 0, unit: 'days' }, timeToReply: { buckets: [], total: 0, min: 0, max: 0, unit: 'days' },
    heatmap: { dayparts: ['Morning', 'Midday', 'Afternoon', 'Evening'], rows: ['Mon'].map((day) => ({ day, counts: [0, 0, 0, 0] })), max: 0 },
    pipeline: [{ stage: 'applied', label: 'Applied', count: 0 }], leaderboard: [], attention: [{ rung: 'replied_awaiting', label: 'Replied', count: 0 }],
  };

  it('explains an empty heatmap, pipeline and attention list instead of drawing blank grids and bars', () => {
    render(<Insights payload={empty} groupBy="company" onGroupBy={() => {}} />);
    expect(screen.getByText(/Once you send, this shows when/)).toBeTruthy();
    expect(screen.getByText(/No applications yet\./)).toBeTruthy();
    expect(screen.getByText('Nothing needs you right now.')).toBeTruthy();
    expect(screen.queryByRole('img', { name: /sends$/ })).toBeNull();
  });
});

/** WCAG relative-luminance contrast between two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const lum = (hex: string): number => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe('heatmap contrast', () => {
  const tokens = css('tokens.css');
  const block = (start: string): Record<string, string> => {
    const open = tokens.indexOf(start);
    const body = tokens.slice(open, tokens.indexOf('}', open));
    return Object.fromEntries([...body.matchAll(/--jh-([\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1] as string, m[2] as string]));
  };
  const light = block(':root {');
  const dark = block(':root[data-theme="dark"]');
  const pairs = { none: ['surface-2', 'ink'], low: ['violet-soft', 'violet-ink'], high: ['violet', 'on-violet'] } as const;

  it('maps counts to a level, with the count always readable', () => {
    expect(heatLevel(0, 4)).toBe('none');
    expect(heatLevel(1, 4)).toBe('low');
    expect(heatLevel(4, 4)).toBe('high');
    expect(heatLevel(3, 0)).toBe('none');
  });

  for (const [theme, palette] of [['light', light], ['dark', dark]] as const) {
    for (const [level, [ground, ink]] of Object.entries(pairs)) {
      it(`${level} cells meet 4.5:1 in the ${theme} theme`, () => {
        expect(contrast(palette[ground] as string, palette[ink] as string)).toBeGreaterThanOrEqual(4.5);
        expect(HEAT_CLASS[level as keyof typeof HEAT_CLASS]).toContain(ground === 'surface-2' ? 'bg-surface-2' : `bg-${ground}`);
      });
    }
  }
});

describe('global focus ring', () => {
  it('draws a 2px violet-ink ring with a 2px offset on focus-visible', () => {
    const rule = css('index.css');
    expect(rule).toMatch(/:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--jh-violet-ink\)[^}]*outline-offset:\s*2px/);
  });
});
