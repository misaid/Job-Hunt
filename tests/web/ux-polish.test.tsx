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
    const listPanel = () => document.querySelector('[data-view-panel="list"]') as HTMLElement;
    expect(listPanel().textContent).toContain('Role a');
    rerender(<Board payload={{ jobs: [job('a'), job('b')] } as JobsPayload} onOpenJob={() => {}} />);
    expect(listPanel().textContent).toContain('Role b');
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
    expect(await screen.findByRole('heading', { name: 'Nothing due' })).toBeTruthy();
    expect(screen.queryByText('Inbox zero')).toBeNull();
    expect(screen.queryByText(/until you reload/)).toBeNull();
    expect(calls).toContain('POST /api/today/snooze');
    fireEvent.click(screen.getByRole('button', { name: 'Wake all' }));
    expect(await screen.findByRole('button', { name: 'Tomorrow' })).toBeTruthy();
    expect(calls).toContain('POST /api/today/unsnooze');
    expect(onRefresh).toHaveBeenCalledTimes(2);
  });

  it('the toast Undo puts back just that person', async () => {
    render(<Outreach payload={payload([entry('p1', 'Dana Reed'), entry('p2', 'Bo Low')])} />);
    fireEvent.click(await screen.findByRole('button', { name: 'In 3 days' }));
    expect(await screen.findByText(/^Snoozed Dana Reed, back /)).toBeTruthy();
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

describe('Outreach after a reload, drafts and first messages', () => {
  const entry = (id: string, title: string, rung = 'replied_awaiting') => ({ rung, personId: id, title, subtitle: 'Acme', at: '2026-10-20T00:00:00.000Z', mediaKey: null, score: 61 });
  const snoozedRow = (id: string, title: string) => ({ personId: id, title, subtitle: 'Acme', rung: 'replied_awaiting', until: '2099-01-01T00:00:00.000Z', at: '2026-10-20T00:00:00.000Z' });
  const payload = (groups: { rung: string; entries: ReturnType<typeof entry>[] }[], snoozed: ReturnType<typeof snoozedRow>[] = []) => ({
    generatedAt: '2026-10-20T12:00:00.000Z', counts: { sent: 1, accepted: 1, pendingApprovals: 0 },
    rungs: { pendingApprovals: 0, snoozed, groups: groups.map((group) => ({ label: group.rung, ...group })) },
  }) as unknown as SummaryPayload;
  let calls: string[];
  beforeEach(() => {
    calls = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${String(input)}`);
      return new Response(JSON.stringify({ person: {}, scoreBreakdown: null, notes: null, campaigns: [], interactions: [], thread: null }), { status: 200 });
    }));
  });

  it('lists people snoozed on the server when nothing is due, and Wake now un-snoozes one', async () => {
    const onRefresh = vi.fn();
    render(<Outreach payload={payload([], [snoozedRow('p1', 'Dana Reed'), snoozedRow('p2', 'Bo Low')])} onRefresh={onRefresh} />);
    expect(screen.getByRole('heading', { name: 'Nothing due' })).toBeTruthy();
    expect(screen.queryByText('Inbox zero')).toBeNull();
    expect(screen.getByText(/2 snoozed/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Wake Dana Reed now' }));
    await waitFor(() => expect(calls).toContain('POST /api/today/unsnooze'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Wake Dana Reed now' })).toBeNull());
    expect(screen.getByRole('button', { name: 'Wake Bo Low now' })).toBeTruthy();
    expect(onRefresh).toHaveBeenCalled();
  });

  it('shows a Snoozed group at the foot of the queue while others are still due', () => {
    render(<Outreach payload={payload([{ rung: 'replied_awaiting', entries: [entry('p3', 'Sam Ortiz')] }], [snoozedRow('p1', 'Dana Reed')])} />);
    expect(screen.getByText('Snoozed (1)')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Wake Dana Reed now' })).toBeTruthy();
  });

  it('offers Write my own, with a hint, to an accepted person who has no draft', async () => {
    render(<Outreach payload={payload([{ rung: 'accepted_not_messaged', entries: [entry('p4', 'Priya Nair', 'accepted_not_messaged')] }])} />);
    const write = await screen.findByRole('button', { name: 'Write my own' });
    expect(screen.getByText('Ask your assistant to prepare a first message.')).toBeTruthy();
    fireEvent.click(write);
    // Still nothing to read: there is no reply to answer yet.
    expect(screen.queryByRole('button', { name: 'Read thread and draft' })).toBeNull();
    expect(await screen.findByRole('textbox')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Review and send' })).toBeTruthy();
  });

  it('keeps a typed draft in the memory the app owns when the view is left and opened again', async () => {
    const memory = new Map();
    const view = <Outreach payload={payload([{ rung: 'accepted_not_messaged', entries: [entry('p4', 'Priya Nair', 'accepted_not_messaged')] }])} memory={memory} />;
    const first = render(view);
    fireEvent.click(await screen.findByRole('button', { name: 'Write my own' }));
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Typed by hand, keep me please' } });
    await waitFor(() => expect(memory.get('p4')?.text).toBe('Typed by hand, keep me please'));
    first.unmount();
    render(view);
    expect(((await screen.findByRole('textbox')) as HTMLTextAreaElement).value).toBe('Typed by hand, keep me please');
  });
});

describe('Board stage ageing', () => {
  const NOW = new Date('2026-11-12T12:00:00.000Z');
  const aged = (id: string, days: number, over: Partial<JobPayload> = {}): JobPayload => ({
    id, title: `Role ${id}`, company: 'Acme', location: '', workplaceType: 'remote', url: '', postedText: '', postedAt: null,
    status: 'applied', previousStatus: null, interviewAt: null, appliedAt: null, mediaKey: null, campaignId: null, fit: 50,
    contacted: 0, accepted: 0, replied: 0, stageAt: new Date(NOW.getTime() - days * 86_400_000).toISOString(), ...over,
  });

  it('shows the age on every card but offers Nudge and Mark rejected only once it has gone quiet', () => {
    render(<Board payload={{ jobs: [aged('a', 12), aged('b', 2)] } as JobsPayload} onOpenJob={() => {}} onNudge={() => true} now={NOW} />);
    expect(screen.getByText('Applied · 12 days, no reply').className).toContain('text-sun-ink');
    expect(screen.getByText('Applied · 2 days, no reply').className).not.toContain('text-sun-ink');
    expect(screen.getAllByRole('button', { name: 'Nudge a contact' })).toHaveLength(1);
    // Every card has the icon button; only the stale one also has the text link (named differently so the two never share a name).
    expect(screen.getAllByRole('button', { name: /^Mark .* rejected$/ })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: /^Mark rejected, / })).toHaveLength(1);
  });

  it('every card carries a Mark rejected icon button in its action cluster, stale or not', () => {
    render(<Board payload={{ jobs: [aged('a', 1), aged('b', 30), aged('c', 3, { status: 'phone_screen' })] } as JobsPayload} onOpenJob={() => {}} now={NOW} />);
    for (const id of ['a', 'b', 'c']) {
      const button = screen.getByRole('button', { name: `Mark Role ${id} rejected` });
      expect(button.closest('.card-actions')).not.toBeNull();
      expect(button.getAttribute('data-job-reject')).toBe(id);
    }
  });

  it('Nudge hands the job to the app and makes no request', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const open = vi.fn(() => true);
    render(<Board payload={{ jobs: [aged('a', 12)] } as JobsPayload} onOpenJob={() => {}} onNudge={open} now={NOW} />);
    fireEvent.click(screen.getByRole('button', { name: 'Nudge a contact' }));
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: 'a', company: 'Acme' }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Nudge with nobody at the company stays on the card and says so', async () => {
    render(<Board payload={{ jobs: [aged('a', 12, { company: 'Hooli' })] } as JobsPayload} onOpenJob={() => {}} onNudge={() => false} now={NOW} />);
    fireEvent.click(screen.getByRole('button', { name: 'Nudge a contact' }));
    expect(await screen.findByText('No contacts at Hooli. Ask your assistant to find people.')).toBeTruthy();
    expect(screen.getByText('Role a')).toBeTruthy();
  });

  it('moves focus to the next card after Mark rejected, and to the restored card after Undo', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    render(<Board payload={{ jobs: [aged('a', 12), aged('b', 2)] } as JobsPayload} onOpenJob={() => {}} onNudge={() => true} now={NOW} />);
    fireEvent.click(screen.getByRole('button', { name: 'Mark Role a rejected' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Details for Role b' })));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Details for Role a' })));
  });

  it('Mark rejected moves the card off the board and offers Undo back to Applied', async () => {
    const posts: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => { posts.push(`${init?.method} ${url} ${String(init?.body)}`); return new Response('{}', { status: 200 }); }));
    render(<Board payload={{ jobs: [aged('a', 12)] } as JobsPayload} onOpenJob={() => {}} onNudge={() => true} now={NOW} />);
    fireEvent.click(screen.getByRole('button', { name: 'Mark Role a rejected' }));
    expect(await screen.findByText('Role a marked rejected')).toBeTruthy();
    expect(posts[0]).toBe('POST /api/job/a/status {"status":"rejected"}');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(posts[1]).toBe('POST /api/job/a/status {"status":"applied"}'));
  });
});

describe('Board Rejected pool', () => {
  const NOW = new Date('2026-11-12T12:00:00.000Z');
  const rejected: JobPayload = {
    id: 'r', title: 'Role r', company: 'Hooli', location: '', workplaceType: 'remote', url: '', postedText: '', postedAt: null,
    status: 'rejected', previousStatus: 'phone_screen', interviewAt: null, appliedAt: null, mediaKey: null, campaignId: null, fit: 50,
    contacted: 0, accepted: 0, replied: 0, stageAt: '2026-11-03T12:00:00.000Z',
  };

  it('lists rejected jobs apart from Archive, with a count, the rejection date and a Restore to the earlier stage', async () => {
    const posts: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => { posts.push(`${init?.method} ${url}`); return new Response('{}', { status: 200 }); }));
    render(<Board payload={{ jobs: [rejected] } as JobsPayload} onOpenJob={() => {}} now={NOW} />);
    const section = screen.getByRole('region', { name: 'Rejected' });
    expect(section.textContent).toContain('1');
    fireEvent.click(screen.getByRole('button', { name: /^Rejected/ }));
    expect(section.textContent).toContain('rejected Nov 3');
    expect(section.textContent).toContain('was Phone screen');
    fireEvent.click(screen.getByRole('button', { name: 'Restore Role r to Phone screen' }));
    await waitFor(() => expect(posts).toEqual(['POST /api/job/r/restore']));
    await waitFor(() => expect(screen.getByRole('region', { name: 'Rejected' }).textContent).toContain('Nothing rejected'));
  });

  it('Mark rejected sends the card there and the count goes up', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    const job = { ...rejected, id: 'a', title: 'Role a', status: 'applied', previousStatus: null, stageAt: '2026-10-20T12:00:00.000Z' };
    render(<Board payload={{ jobs: [job] } as JobsPayload} onOpenJob={() => {}} now={NOW} />);
    fireEvent.click(screen.getByRole('button', { name: 'Mark Role a rejected' }));
    await screen.findByText('Role a marked rejected');
    expect(screen.getByRole('region', { name: 'Rejected' }).textContent).toContain('1');
  });
});

describe('Insights', () => {
  const empty: PerfPayload = {
    funnel: [], overTime: [], groups: { groupBy: 'company', groups: [], totals: { sent: 0, accepted: 0, replied: 0, acceptRate: 0, replyRate: 0 } },
    scores: { buckets: [], total: 0, min: 0, max: 0 }, pacing: { rows: [] },
    timeToAccept: { buckets: [], total: 0, min: 0, max: 0, unit: 'days' }, timeToReply: { buckets: [], total: 0, min: 0, max: 0, unit: 'days' },
    heatmap: { weeks: ['This week', 'Last week', '2 weeks ago', '3 weeks ago'], rows: ['Mon'].map((day) => ({ day, counts: [0, 0, 0, 0] })), max: 0 },
    jobHeatmap: { weeks: ['This week', 'Last week', '2 weeks ago', '3 weeks ago'], rows: [], max: 0 },
    pipeline: [{ stage: 'applied', label: 'Applied', count: 0 }], leaderboard: [], attention: [{ rung: 'replied_awaiting', label: 'Replied', count: 0 }], attentionPeople: 0,
  };

  it('explains an empty heatmap, pipeline and attention list instead of drawing blank grids and bars', () => {
    render(<Insights payload={empty} groupBy="company" onGroupBy={() => {}} />);
    expect(screen.getAllByText('No sends yet.').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/No applications yet\./).length).toBeGreaterThan(0);
    expect(screen.getByText('Nothing needs you.')).toBeTruthy();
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
  const heat = css('heat.css');
  const block = (start: string): Record<string, string> => {
    const open = heat.indexOf(start);
    const body = heat.slice(open, heat.indexOf('}', open));
    return Object.fromEntries([...body.matchAll(/--jh-([\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1] as string, m[2] as string]));
  };
  const light = block(':root {');
  const dark = block(':root[data-theme="dark"]');

  it('maps counts to one of five levels', () => {
    expect(heatLevel(0, 8)).toBe('none');
    expect(heatLevel(1, 8)).toBe('low');
    expect(heatLevel(4, 8)).toBe('mid');
    expect(heatLevel(6, 8)).toBe('high');
    expect(heatLevel(8, 8)).toBe('peak');
    expect(heatLevel(3, 0)).toBe('none');
  });

  for (const [theme, palette] of [['light', light], ['dark', dark]] as const) {
    for (const [index, level] of ['none', 'low', 'mid', 'high', 'peak'].entries()) {
      it(`${level} cells meet 4.5:1 in the ${theme} theme`, () => {
        const ground = palette[`heat-${index + 1}`] as string;
        const ink = palette[`heat-${index + 1}-ink`] as string;
        expect(ground).toMatch(/^#[0-9a-f]{6}$/);
        expect(ink).toMatch(/^#[0-9a-f]{6}$/);
        expect(contrast(ground, ink)).toBeGreaterThanOrEqual(4.5);
        expect(HEAT_CLASS[level as keyof typeof HEAT_CLASS]).toBe(`bg-heat-${index + 1} text-heat-${index + 1}-ink`);
      });
    }
  }
});

describe('global focus ring', () => {
  it('draws a 2px neutral accent-ink ring with a 2px offset on focus-visible', () => {
    const rule = css('index.css');
    expect(rule).toMatch(/:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--jh-accent-ink\)[^}]*outline-offset:\s*2px/);
  });
});
