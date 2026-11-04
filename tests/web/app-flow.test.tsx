// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from '@/App';
import type { JobDetailPayload, JobPayload } from '../../src/shared/api-contract';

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

beforeEach(() => {
  window.location.hash = '';
  jobs = [job('a', 'applied'), job('b', 'applied')];
  statusWrites = 0;
  failFirstWrite = true;
  fetches = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input).split('?')[0] as string;
    fetches.push(`${init?.method ?? 'GET'} ${url}`);
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (url === '/api/runtime') return ok({ takeOverRequest: null });
    if (url === '/api/summary') return ok(summary);
    if (url === '/api/jobs') return ok({ jobs });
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
    fireEvent.click(await screen.findByRole('button', { name: 'Details for Role a' }).catch(() => screen.getByText('Role a')));
    const archive = await screen.findByRole('button', { name: 'Archive job' });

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
    expect(window.location.hash).toBe('#/insights');
  });
});
