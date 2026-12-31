// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '@/App';

const summary = { generatedAt: '2026-10-20T12:00:00.000Z', counts: { sent: 0, accepted: 0, pendingApprovals: 0 }, rungs: { pendingApprovals: 0, groups: [] }, goals: { applied: { value: 0, goal: 0 }, invites: { value: 0, goal: 0 }, messages: { value: 0, goal: 0 } }, nextInterview: null };
const jobs = [{ id: 'j1', title: 'Backend Developer', company: 'Acme', location: 'Edmonton', workplaceType: 'hybrid', url: '', postedText: '', postedAt: null, status: 'applied', previousStatus: null, interviewAt: null, appliedAt: null, mediaKey: null, campaignId: null, fit: 70, contacted: 0, accepted: 0, replied: 0 }];
const people = [{ id: 'p1', name: 'Priya Raman', headline: 'Engineering Manager', company: 'Acme', campaignCompany: null }];

// The palette is a lazy module. Under a full-suite load its dynamic import can take longer than Testing Library's
// one-second default, so wait for it explicitly instead of treating a slow transform as a missing dialog.
const PALETTE_WAIT = { timeout: 5000 };
const findPaletteBox = () => screen.findByRole('combobox', {}, PALETTE_WAIT);

beforeEach(() => {
  // cmdk measures its list; jsdom has neither of these.
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  Element.prototype.scrollIntoView = () => {};
  window.location.hash = '';
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = String(input).split('?')[0] as string;
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (url === '/api/runtime') return ok({ ok: true });
    if (url === '/api/summary') return ok(summary);
    if (url === '/api/jobs') return ok({ jobs });
    if (url === '/api/people') return ok({ people });
    if (url === '/api/campaigns') return ok({ campaigns: [] });
    if (url === '/api/chat/connection') return ok({ connected: true, last4: null, model: 'mock', maxSteps: 8, maxSpendUsd: 1 });
    if (url === '/api/chat/models') return ok({ models: [] });
    if (url === '/api/chat/chats') return ok({ chats: [] });
    if (url.endsWith('/changes')) return ok({ changes: [] });
    return new Response('{}', { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.location.hash = ''; });

describe('command palette', () => {
  it('opens from the header button, is a combobox over a listbox, and puts focus back on Esc', async () => {
    render(<App />);
    const trigger = await screen.findByRole('button', { name: 'Search and jump' });
    trigger.focus();
    fireEvent.click(trigger);
    const box = await findPaletteBox();
    expect(document.activeElement).toBe(box);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByRole('listbox')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });

  it('Ctrl+K opens it, arrows and Enter jump to a tab, and the chosen tab opens', async () => {
    render(<App />);
    await screen.findByRole('button', { name: 'Search and jump' });
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const box = await findPaletteBox();
    fireEvent.change(box, { target: { value: 'sett' } });
    await waitFor(() => expect(screen.getByRole('option', { selected: true }).textContent).toMatch(/Settings/), PALETTE_WAIT);
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Settings' }).getAttribute('aria-current')).toBe('page'));
  });

  it('Cmd+K then New chat starts a fresh conversation and opens Chat', async () => {
    render(<App />);
    await screen.findByRole('button', { name: 'Search and jump' });
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    const box = await findPaletteBox();
    fireEvent.change(box, { target: { value: 'new chat' } });
    const option = await screen.findByRole('option', { name: /New chat/ }, PALETTE_WAIT);
    fireEvent.click(option);
    await waitFor(() => expect(window.location.hash).toContain('chat'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('New chat from the Changes view returns to a fresh conversation', async () => {
    window.location.hash = '#/chat';
    render(<App />);
    await screen.findByRole('button', { name: 'Search and jump' });
    const changesButton = within(await screen.findByRole('group', { name: 'Chat view' })).getByRole('button', { name: 'Changes' });
    fireEvent.click(changesButton);
    // The switch moves from the chat list to the page bar with the view, so it is looked up again.
    await waitFor(() => expect(within(screen.getByRole('group', { name: 'Chat view' })).getByRole('button', { name: 'Changes' }).getAttribute('aria-pressed')).toBe('true'));

    fireEvent.click(screen.getByRole('button', { name: 'Search and jump' }));
    const box = within(await screen.findByRole('dialog', {}, PALETTE_WAIT)).getByRole('combobox');
    fireEvent.change(box, { target: { value: 'new chat' } });
    fireEvent.click(await screen.findByRole('option', { name: /New chat/ }, PALETTE_WAIT));

    const chatButton = within(await screen.findByRole('group', { name: 'Chat view' })).getByRole('button', { name: 'Chat' });
    await waitFor(() => expect(chatButton.getAttribute('aria-pressed')).toBe('true'));
    expect(screen.getByPlaceholderText('Ask about jobs, people or replies')).toBeTruthy();
  });

  it('finds a person from the loaded data and opens them', async () => {
    render(<App />);
    await screen.findByRole('button', { name: 'Search and jump' });
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    const box = await findPaletteBox();
    fireEvent.change(box, { target: { value: 'priya' } });
    const option = await screen.findByRole('option', { name: /Priya Raman/ }, PALETTE_WAIT);
    fireEvent.click(option);
    await waitFor(() => expect(window.location.hash).toContain('people'));
  });

  it('? opens the shortcut sheet outside fields and is ignored inside one', async () => {
    render(<App />);
    await screen.findByRole('button', { name: 'Search and jump' });
    const field = document.createElement('input');
    document.body.appendChild(field);
    fireEvent.keyDown(field, { key: '?' });
    expect(screen.queryByRole('dialog')).toBeNull();
    field.remove();
    fireEvent.keyDown(window, { key: '?' });
    expect(await screen.findByRole('heading', { name: 'Keyboard shortcuts' })).toBeTruthy();
    expect(screen.getByText('Snooze this person')).toBeTruthy();
  });

  it('keeps Tab inside the dialog', async () => {
    render(<App />);
    await screen.findByRole('button', { name: 'Search and jump' });
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const box = await findPaletteBox();
    const close = screen.getByRole('button', { name: 'Close' });
    close.focus();
    fireEvent.keyDown(close, { key: 'Tab' });
    expect(document.activeElement).toBe(box);
  });
});
