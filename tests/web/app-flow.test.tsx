// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from '@/App';
import type { JobDetailPayload, JobPayload, PersonDetailPayload } from '../../src/shared/api-contract';

const job = (id: string, status: string): JobPayload => ({
  id, title: `Role ${id}`, company: 'Acme', location: 'Edmonton', workplaceType: 'hybrid', url: '', postedText: '2 days ago', postedAt: '2026-10-10T00:00:00.000Z',
  status, previousStatus: null, interviewAt: null, appliedAt: null, mediaKey: null, campaignId: null, fit: 72, contacted: 0, accepted: 0, replied: 0,
});
const detail = (j: JobPayload): JobDetailPayload => ({ job: j, fit: null, description: 'desc', campaign: null, topContacts: [] });

const summary = { generatedAt: '2026-10-20T12:00:00.000Z', counts: { sent: 0, accepted: 0, pendingApprovals: 0 }, rungs: { pendingApprovals: 0, groups: [] }, goals: { applied: { value: 0, goal: 0 }, invites: { value: 0, goal: 0 }, messages: { value: 0, goal: 0 } }, nextInterview: null };

let jobs: JobPayload[];
let statusWrites: number;
let failFirstWrite: boolean;
let fetches: string[];
let personNote: string;
let failNoteSave: boolean;
let readonlyChecks: boolean;
let noteResolvers: Array<() => void>;

const person = (): PersonDetailPayload => ({
  person: {
    id: 'per_1', name: 'Dana Reed', headline: 'Staff Engineer', company: 'Acme', profileSlug: 'dana-reed',
    profileUrl: 'https://www.linkedin.com/in/dana-reed', degree: 2, relationship: 'connected',
    location: null, score: 61, status: 'connected', campaignId: null, campaignRole: null, campaignCompany: null, mediaKey: null,
    discoveredAt: '2026-09-01T00:00:00.000Z',
  },
  scoreBreakdown: null, notes: personNote, campaigns: [], thread: null, interactions: [],
});

beforeEach(() => {
  window.location.hash = '';
  jobs = [job('a', 'applied'), job('b', 'applied')];
  statusWrites = 0;
  failFirstWrite = true;
  fetches = [];
  personNote = 'Met at a conference.';
  failNoteSave = false;
  readonlyChecks = false;
  noteResolvers = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input).split('?')[0] as string;
    fetches.push(`${init?.method ?? 'GET'} ${url}`);
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (url === '/api/runtime') return ok({ ok: true });
    if (url === '/api/summary') return ok(summary);
    if (url === '/api/jobs') return ok({ jobs });
    if (url === '/api/person/per_1/check-replies') {
      if (readonlyChecks) return new Response(JSON.stringify({ error: 'start the MCP to use this', code: 'DASHBOARD_READONLY' }), { status: 503 });
      return ok({ newReply: true, messageCount: 3 });
    }
    if (url === '/api/person/per_1/note') {
      if (failNoteSave) return new Response(JSON.stringify({ error: 'disk is full' }), { status: 500 });
      personNote = (JSON.parse(String(init?.body)) as { note: string }).note;
      return new Promise<Response>((resolve) => { noteResolvers.push(() => resolve(ok({ personId: 'per_1', notes: personNote }))); });
    }
    if (url === '/api/person/per_1') return ok(person());
    if (url.startsWith('/api/job/') && init?.method === 'POST') {
      statusWrites += 1;
      if (failFirstWrite && statusWrites === 1) return new Response(JSON.stringify({ error: 'could not archive right now' }), { status: 500 });
      jobs = jobs.map((j) => (j.id === 'a' ? { ...j, status: 'skipped', previousStatus: 'applied' } : j));
      return ok({});
    }
    if (url.startsWith('/api/job/')) return ok(detail(jobs.find((j) => j.id === url.split('/').pop()) as JobPayload));
    return new Response('{}', { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.location.hash = ''; });

describe('App', () => {
  it('archiving from the job drawer refreshes the board in place: no "Loading…", list mode kept; an earlier failure is cleared', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'List' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Role a' }));
    // The drawer waits on its own fetch; a loaded CI runner can take more than the default second.
    const archive = await screen.findByRole('button', { name: 'Archive job' }, { timeout: 5000 });

    fireEvent.click(archive);
    expect((await screen.findAllByRole('alert')).some((node) => node.textContent?.includes('could not archive right now'))).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Archive job' }));
    await waitFor(() => expect(screen.queryByText('could not archive right now')).toBeNull());
    // The board was refetched, but never swapped for the loading message, and it is still the list view.
    await waitFor(() => expect(fetches.filter((f) => f === 'GET /api/jobs').length).toBeGreaterThanOrEqual(2));
    expect(screen.queryByText(/Loading the board/)).toBeNull();
    expect(screen.getByRole('button', { name: 'List' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('reflects the open tab in the URL hash, and restores it from the hash', async () => {
    window.location.hash = '#/settings';
    render(<App />);
    await waitFor(() => expect(document.querySelector('[aria-current="page"]')?.textContent).toContain('Settings'));
    fireEvent.click(screen.getByRole('button', { name: 'Insights' }));
    await waitFor(() => expect(window.location.hash).toBe('#/insights'));
  });

  it('Check replies on the person page posts /api/person/:id/check-replies and reloads the person', async () => {
    window.location.hash = '#/people/per_1';
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Check replies' }));
    expect(await screen.findByText('New reply saved')).toBeTruthy();
    expect(fetches).toContain('POST /api/person/per_1/check-replies');
    await waitFor(() => expect(fetches.filter((f) => f === 'GET /api/person/per_1').length).toBeGreaterThanOrEqual(2));
    // The page stayed up while it refetched.
    expect(screen.queryByText(/Loading this person/)).toBeNull();
    expect((screen.getByRole('button', { name: 'Check replies' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('saving a note posts it, reloads the person and closes the editor; a second save while one runs is ignored', async () => {
    window.location.hash = '#/people/per_1';
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit note' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Note' }), { target: { value: 'Call on Friday' } });
    const save = screen.getByRole('button', { name: 'Save' });
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(noteResolvers.length).toBe(1));
    expect(fetches.filter((f) => f === 'POST /api/person/per_1/note')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Saving…' }).getAttribute('aria-busy')).toBe('true');
    noteResolvers[0]?.();
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Note' })).toBeNull());
    expect(await screen.findByText('Call on Friday')).toBeTruthy();
  });

  it('a failed note save toasts the error and keeps the editor open with the text', async () => {
    window.location.hash = '#/people/per_1';
    failNoteSave = true;
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit note' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Note' }), { target: { value: 'Call on Friday' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const text = await screen.findByText('disk is full');
    expect((text.closest('[data-sonner-toast]') as HTMLElement).dataset.type).toBe('error');
    expect((screen.getByRole('textbox', { name: 'Note' }) as HTMLTextAreaElement).value).toBe('Call on Friday');
    await waitFor(() => expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false));
  });

  it('after a check answers read-only, the check is disabled and the note can still be saved', async () => {
    window.location.hash = '#/people/per_1';
    readonlyChecks = true;
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Check replies' }));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Check replies' }) as HTMLButtonElement).disabled).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Edit note' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Note' }), { target: { value: 'Still works' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(noteResolvers.length).toBe(1));
    expect(fetches).toContain('POST /api/person/per_1/note');
  });
});
