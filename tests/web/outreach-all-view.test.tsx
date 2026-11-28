// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Outreach from '@/views/Outreach';
import type { PersonDetailPayload, SummaryPayload } from '../../src/shared/api-contract';

const entry = (rung: string, personId: string, title: string, at: string) => ({ rung, personId, title, subtitle: `${title} Inc`, at, mediaKey: null, score: 61 });
const payload = {
  generatedAt: '2026-11-28T12:00:00.000Z',
  counts: { sent: 4, accepted: 3, pendingApprovals: 0 },
  rungs: {
    pendingApprovals: 0,
    groups: [
      { rung: 'replied_awaiting', label: 'Replied', entries: [entry('replied_awaiting', 'p1', 'Dana Reed', '2026-11-20T00:00:00.000Z')] },
      { rung: 'accepted_not_messaged', label: 'Accepted', entries: [entry('accepted_not_messaged', 'p2', 'Bo Low', '2026-11-24T00:00:00.000Z')] },
      { rung: 'followups_due', label: 'Follow-ups', entries: [entry('followups_due', 'p3', 'Cy Wu', '2026-11-22T00:00:00.000Z')] },
    ],
    snoozed: [{ personId: 'p4', title: 'Sam Park', subtitle: 'Acme', rung: 'replied_awaiting', at: '2026-11-10T00:00:00.000Z', until: '2026-12-01T00:00:00.000Z' }],
  },
} as unknown as SummaryPayload;

const detail = (id: string, name: string) => ({ person: { id, name }, scoreBreakdown: null, notes: null, campaigns: [], thread: null, interactions: [] }) as unknown as PersonDetailPayload;

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = String(input).split('?')[0] as string;
    if (url.startsWith('/api/person/')) {
      const id = url.split('/')[3] ?? 'p1';
      const name = payload.rungs.groups.flatMap((g) => g.entries).find((e) => e.personId === id)?.title ?? 'Sam Park';
      return new Response(JSON.stringify(detail(id, name)), { status: 200 });
    }
    if (url.startsWith('/api/draft-check')) return new Response(JSON.stringify({ ok: true, problems: [], charCount: 0, limit: 1900 }), { status: 200 });
    return new Response('{}', { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-directory-row]')];

describe('Outreach All view', () => {
  it('lists every tracked person chronologically, with search and sort', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} />);
    await user.click(screen.getByRole('button', { name: 'All' }));

    expect(rows().map((row) => row.textContent)).toEqual([
      expect.stringContaining('Bo Low'), expect.stringContaining('Cy Wu'), expect.stringContaining('Dana Reed'), expect.stringContaining('Sam Park'),
    ]);
    const search = screen.getByRole('searchbox', { name: 'Search people' });
    await user.type(search, 'dana');
    expect(rows().map((row) => row.textContent)).toEqual([expect.stringContaining('Dana Reed')]);
    await user.clear(search);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort people' }), 'oldest');
    expect(rows()[0]?.textContent).toContain('Sam Park');
  });

  it('opens the chosen conversation in the existing person pane', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} />);
    await user.click(screen.getByRole('button', { name: 'All' }));
    const dana = rows().find((row) => row.textContent?.includes('Dana Reed')) as HTMLElement;
    await user.click(within(dana).getByRole('button', { name: 'Open conversation with Dana Reed' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Dana Reed' })).toBeTruthy();
    await waitFor(() => expect(within(dana).getByRole('button', { name: 'Open conversation with Dana Reed' }).getAttribute('aria-current')).toBe('true'));
  });
});
