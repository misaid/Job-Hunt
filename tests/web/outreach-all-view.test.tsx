// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Outreach from '@/views/Outreach';
import type { PersonDetailPayload, SummaryPayload } from '../../src/shared/api-contract';

const entry = (rung: string, personId: string, title: string, at: string, subtitle = `${title} Inc`) => ({ rung, personId, title, subtitle, at, mediaKey: null, score: 61 });
const payload = {
  generatedAt: '2026-11-28T12:00:00.000Z',
  counts: { sent: 4, accepted: 3, pendingApprovals: 0 },
  rungs: {
    pendingApprovals: 0,
    groups: [
      { rung: 'replied_awaiting', label: 'Replied', entries: [entry('replied_awaiting', 'p1', 'Dana Reed', '2026-11-20T00:00:00.000Z', 'New reply, not opened')] },
      { rung: 'accepted_not_messaged', label: 'Accepted', entries: [entry('accepted_not_messaged', 'p2', 'Bo Low', '2026-11-24T00:00:00.000Z')] },
      { rung: 'followups_due', label: 'Follow-ups', entries: [entry('followups_due', 'p3', 'Cy Wu', '2026-11-22T00:00:00.000Z')] },
    ],
    snoozed: [{ personId: 'p4', title: 'Sam Park', subtitle: '2 days since your last message', rung: 'replied_awaiting', at: '2026-11-10T00:00:00.000Z', until: '2026-12-01T00:00:00.000Z' }],
    directory: [
      { personId: 'p1', title: 'Dana Reed', subtitle: 'Staff Engineer · Northwind', company: 'Northwind', at: '2026-11-20T00:00:00.000Z', mediaKey: null },
      { personId: 'p2', title: 'Bo Low', subtitle: 'Engineer · Contoso', company: 'Contoso', at: '2026-11-24T00:00:00.000Z', mediaKey: null },
      { personId: 'p3', title: 'Cy Wu', subtitle: 'Engineer · Initech', company: 'Initech', at: '2026-11-22T00:00:00.000Z', mediaKey: null },
      { personId: 'p4', title: 'Sam Park', subtitle: 'Engineer · Globex', company: 'Globex', at: '2026-11-10T00:00:00.000Z', mediaKey: null },
    ],
  },
} as unknown as SummaryPayload;

const detail = (id: string, name: string) => ({ person: { id, name }, scoreBreakdown: null, notes: null, campaigns: [], thread: null, interactions: [] }) as unknown as PersonDetailPayload;

/** matchMedia that answers per query, so a test can be a phone, a tablet or a desktop. */
function stubMedia(matches: (query: string) => boolean): void {
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({ matches: matches(query), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn() })));
}

beforeEach(() => {
  scrollIntoView.mockReset();
  Element.prototype.scrollIntoView = scrollIntoView;
  // A narrow window that is not a phone (768 to 1023px): the two-column layout is off and the pane sits under the list.
  stubMedia((query) => query.includes('1023'));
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
afterEach(() => { cleanup(); vi.unstubAllGlobals(); Element.prototype.scrollIntoView = originalScrollIntoView; });

const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-directory-row]')];
const scrollIntoView = vi.fn();
const originalScrollIntoView = Element.prototype.scrollIntoView;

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
    await user.type(search, 'northwind');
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

  it('brings the person pane into view on a phone after picking a row', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} />);
    await user.click(screen.getByRole('button', { name: 'All' }));
    scrollIntoView.mockClear();
    const dana = rows().find((row) => row.textContent?.includes('Dana Reed')) as HTMLElement;
    await user.click(within(dana).getByRole('button', { name: 'Open conversation with Dana Reed' }));

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
  });

  it('keeps the view toggle first and the people count between it and the checks', () => {
    render(<Outreach payload={payload} />);
    const toggle = screen.getByRole('group', { name: 'Outreach view' });
    const count = screen.getByTestId('directory-size');
    const checks = screen.getByRole('button', { name: 'Check inbox' });
    expect(toggle.compareDocumentPosition(count) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(count.compareDocumentPosition(checks) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('exposes the reserved people count only in All', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} />);
    const count = screen.getByTestId('directory-size');
    expect(count.getAttribute('aria-hidden')).toBe('true');
    expect(count.textContent).toBe('4 people');
    await user.click(screen.getByRole('button', { name: 'All' }));
    expect(count.getAttribute('aria-hidden')).toBe('false');
  });

  describe('on a phone', () => {
    beforeEach(() => stubMedia(() => true));

    it('lists the queue as tappable people and opens one full screen, with Back returning to the list', async () => {
      const user = userEvent.setup();
      render(<Outreach payload={payload} />);
      expect(screen.queryByRole('region', { name: 'Conversation' })).toBeNull();
      await user.click(screen.getByRole('button', { name: /Dana Reed/ }));
      const detail = await screen.findByRole('region', { name: 'Conversation' });
      expect(within(detail).getByRole('heading', { level: 2, name: 'Dana Reed' })).toBeTruthy();
      await user.click(within(detail).getByRole('button', { name: 'Back to Outreach' }));
      await waitFor(() => expect(screen.queryByRole('region', { name: 'Conversation' })).toBeNull());
      expect(screen.getByRole('button', { name: /Dana Reed/ })).toBeTruthy();
    });

    it('steps to the next person from the detail header', async () => {
      const user = userEvent.setup();
      render(<Outreach payload={payload} />);
      await user.click(screen.getByRole('button', { name: /Dana Reed/ }));
      const detail = await screen.findByRole('region', { name: 'Conversation' });
      expect(within(detail).getByRole('button', { name: 'Previous person' }).hasAttribute('disabled')).toBe(true);
      await user.click(within(detail).getByRole('button', { name: 'Next person' }));
      expect(await within(detail).findByRole('heading', { level: 2, name: 'Bo Low' })).toBeTruthy();
    });

    it('keeps Check inbox and Check accepted behind one menu button', async () => {
      const user = userEvent.setup();
      render(<Outreach payload={payload} />);
      expect(screen.queryByRole('button', { name: 'Check inbox' })).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Outreach actions' }));
      const sheet = await screen.findByRole('dialog', { name: 'Outreach actions' });
      expect(within(sheet).getByRole('button', { name: /Check inbox/ })).toBeTruthy();
      expect(within(sheet).getByRole('button', { name: /Check accepted/ })).toBeTruthy();
    });

    it('opens an All row full screen too', async () => {
      const user = userEvent.setup();
      render(<Outreach payload={payload} />);
      await user.click(screen.getByRole('button', { name: 'All' }));
      const bo = rows().find((row) => row.textContent?.includes('Bo Low')) as HTMLElement;
      await user.click(within(bo).getByRole('button', { name: 'Open conversation with Bo Low' }));
      const detail = await screen.findByRole('region', { name: 'Conversation' });
      expect(within(detail).getByRole('heading', { level: 2, name: 'Bo Low' })).toBeTruthy();
    });
  });
});
