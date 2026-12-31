// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '@/App';

const summary = { generatedAt: '2026-10-20T12:00:00.000Z', counts: { sent: 0, accepted: 0, pendingApprovals: 0 }, rungs: { pendingApprovals: 0, groups: [] }, goals: { applied: { value: 0, goal: 0 }, invites: { value: 0, goal: 0 }, messages: { value: 0, goal: 0 } }, nextInterview: null };
const listed = (id: string, name: string, score: number) => ({
  id, name, headline: 'Engineer', company: 'Acme', profileUrl: `https://www.linkedin.com/in/${id}`, degree: 2, relationship: 'none',
  score, status: 'new', campaignId: null, campaignRole: null, campaignCompany: null, mediaKey: null, discoveredAt: '2026-09-01T00:00:00.000Z',
});
const detail = (id: string) => ({
  person: { ...listed(id, id === 'per_1' ? 'Dana Reed' : 'Sam Ortiz', 1), profileSlug: id, location: null },
  scoreBreakdown: null, notes: '', campaigns: [], thread: null, interactions: [],
});

beforeEach(() => {
  window.location.hash = '';
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.startsWith('(min-width: 1024px)'), media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = String(input).split('?')[0] as string;
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (url === '/api/summary') return ok(summary);
    if (url === '/api/people') return ok({ people: [listed('per_2', 'Sam Ortiz', 40), listed('per_1', 'Dana Reed', 80)] });
    if (url.startsWith('/api/person/')) return ok(detail(url.split('/').pop() as string));
    return new Response('{}', { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.location.hash = ''; });

describe('wide workspace', () => {
  it('has one sidebar entry for outreach, people and campaigns', async () => {
    render(<App />);
    const nav = screen.getByRole('navigation', { name: 'Sections' });
    expect(within(nav).queryByRole('button', { name: 'People' })).toBeNull();
    expect(within(nav).queryByRole('button', { name: 'Campaigns' })).toBeNull();
    expect(within(nav).getByRole('button', { name: 'Outreach' })).toBeTruthy();
  });

  it('lists people beside the top scorer, and picking another changes the pane and the URL', async () => {
    window.location.hash = '#/people';
    render(<App />);
    const list = await screen.findByRole('complementary', { name: 'People' });
    expect(await screen.findByRole('heading', { level: 2, name: 'Dana Reed' })).toBeTruthy();
    expect(window.location.hash).toBe('#/people');
    fireEvent.click(within(list).getByRole('button', { name: /Sam Ortiz/ }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Sam Ortiz' })).toBeTruthy();
    await waitFor(() => expect(window.location.hash).toBe('#/people/per_2'));
  });

  it('keeps the full table one click away, and a row in it returns to the panes', async () => {
    window.location.hash = '#/people';
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Table' }));
    const table = await screen.findByRole('table');
    fireEvent.click(within(table).getByText('Sam Ortiz'));
    expect(await screen.findByRole('complementary', { name: 'People' })).toBeTruthy();
    expect(await screen.findByRole('heading', { level: 2, name: 'Sam Ortiz' })).toBeTruthy();
  });

  it('brings the table back on Back after a row was opened from it', async () => {
    window.location.hash = '#/people';
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Table' }));
    fireEvent.click(within(await screen.findByRole('table')).getByText('Sam Ortiz'));
    await screen.findByRole('heading', { level: 2, name: 'Sam Ortiz' });
    window.history.back();
    expect(await screen.findByRole('table')).toBeTruthy();
  });

  it('keeps the open person when a search would put someone else first', async () => {
    window.location.hash = '#/people';
    render(<App />);
    await screen.findByRole('heading', { level: 2, name: 'Dana Reed' });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search people' }), { target: { value: 'sam' } });
    expect(screen.getByRole('heading', { level: 2, name: 'Dana Reed' })).toBeTruthy();
  });
});
