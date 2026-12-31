// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import PromptsPanel from '@/views/PromptsPanel';
import type { PromptInfo, PromptsPayload } from '../../src/shared/api-contract';

const base = (id: string, title: string, text: string): PromptInfo => ({
  id, title, usedFor: `Used for ${title}.`, defaultText: text, text, customized: false, locked: `Locked parts of ${title}.`,
});
let server: PromptInfo[];
let calls: { method: string; path: string; body?: unknown }[];
let failNextPut: string | null;

const payload = (): PromptsPayload => ({ prompts: server.map((p) => ({ ...p })), maxChars: 4000 });

beforeEach(() => {
  calls = [];
  failNextPut = null;
  server = [base('style', 'Writing style', 'Keep it short.'), base('reply', 'Reply draft', 'Answer what they said.'), base('first_message', 'First message', 'Write the first message.')];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body === undefined ? undefined : JSON.parse(String(init.body));
    calls.push({ method, path: String(input), ...(body === undefined ? {} : { body }) });
    const m = /^\/api\/prompts\/(.+)$/.exec(String(input));
    if (String(input) === '/api/prompts') return new Response(JSON.stringify(payload()), { status: 200 });
    const entry = server.find((p) => p.id === m?.[1]);
    if (entry === undefined) return new Response('{"error":"no such prompt","code":"NOT_FOUND"}', { status: 404 });
    if (method === 'PUT') {
      if (failNextPut !== null) { const message = failNextPut; failNextPut = null; return new Response(JSON.stringify({ error: message, code: 'INVALID_INPUT' }), { status: 400 }); }
      const text = (body as { text: string }).text.trim();
      entry.text = text; entry.customized = text !== entry.defaultText;
    }
    if (method === 'DELETE') { entry.text = entry.defaultText; entry.customized = false; }
    return new Response(JSON.stringify({ prompt: { ...entry } }), { status: 200 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const box = (title: string) => screen.getByRole('textbox', { name: title }) as HTMLTextAreaElement;
const card = (title: string) => within(screen.getByRole('region', { name: title }));
const loaded = async () => { await screen.findByRole('textbox', { name: 'Writing style' }); };

describe('PromptsPanel', () => {
  it('lays every prompt out open on the page, and marks only customized ones', async () => {
    server[1]!.text = 'Reply in a sentence.'; server[1]!.customized = true;
    render(<PromptsPanel />);
    await loaded();
    for (const title of ['Writing style', 'Reply draft', 'First message']) expect(screen.getByRole('heading', { name: new RegExp(`^${title}`) })).toBeTruthy();
    expect(card('Reply draft').getByText('Customized')).toBeTruthy();
    expect(card('Writing style').queryByText('Customized')).toBeNull();
    expect(box('Writing style').value).toBe('Keep it short.');
  });

  it('typing enables Save and updates the count; Save sends a PUT and says Saved', async () => {
    render(<PromptsPanel />);
    await loaded();
    const save = card('Writing style').getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(screen.getAllByRole('button', { name: 'Save' })).toHaveLength(3);
    fireEvent.change(box('Writing style'), { target: { value: 'No lists.' } });
    expect(save.disabled).toBe(false);
    expect(screen.getByText('9 / 4000')).toBeTruthy();
    fireEvent.click(save);
    expect((await screen.findByRole('status')).textContent).toContain('Saved');
    expect(calls.find((c) => c.method === 'PUT')).toEqual({ method: 'PUT', path: '/api/prompts/style', body: { text: 'No lists.' } });
    expect(card('Writing style').getByText('Customized')).toBeTruthy();
    expect((card('Writing style').getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('a server refusal shows in an alert and keeps what was typed', async () => {
    render(<PromptsPanel />);
    await loaded();
    failNextPut = 'A prompt can be at most 4000 characters';
    fireEvent.change(box('Writing style'), { target: { value: 'Something.' } });
    fireEvent.click(card('Writing style').getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toContain('at most 4000');
    expect(box('Writing style').value).toBe('Something.');
  });

  it('blocks a blank edit and one over the limit before any request', async () => {
    render(<PromptsPanel />);
    await loaded();
    fireEvent.change(box('Writing style'), { target: { value: '   ' } });
    expect((card('Writing style').getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(box('Writing style'), { target: { value: 'x'.repeat(4001) } });
    expect((card('Writing style').getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('4001 / 4000')).toBeTruthy();
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('Reset to default is not offered for an untouched default prompt', async () => {
    render(<PromptsPanel />);
    await loaded();
    expect(card('Writing style').queryByRole('button', { name: 'Reset to default' })).toBeNull();
  });

  it('Reset to default appears for a customized prompt, resets in one click with no dialog, and Undo puts the edit back', async () => {
    server[0]!.text = 'No lists.'; server[0]!.customized = true;
    render(<PromptsPanel />);
    await loaded();
    expect(box('Writing style').value).toBe('No lists.');
    fireEvent.click(card('Writing style').getByRole('button', { name: 'Reset to default' }));
    await waitFor(() => expect(box('Writing style').value).toBe('Keep it short.'));
    expect(calls.filter((c) => c.method === 'DELETE')).toEqual([{ method: 'DELETE', path: '/api/prompts/style' }]);
    expect(card('Writing style').queryByText('Customized')).toBeNull();
    expect(card('Writing style').queryByRole('button', { name: 'Reset to default' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(box('Writing style').value).toBe('No lists.'));
    expect(calls.filter((c) => c.method === 'PUT').pop()).toEqual({ method: 'PUT', path: '/api/prompts/style', body: { text: 'No lists.' } });
    expect(card('Writing style').getByRole('button', { name: 'Reset to default' })).toBeTruthy();
  });

  it('resetting an unsaved edit just restores the default text, with no request', async () => {
    render(<PromptsPanel />);
    await loaded();
    fireEvent.change(box('Writing style'), { target: { value: 'half typed' } });
    fireEvent.click(card('Writing style').getByRole('button', { name: 'Reset to default' }));
    expect(box('Writing style').value).toBe('Keep it short.');
    expect(calls.some((c) => c.method === 'DELETE' || c.method === 'PUT')).toBe(false);
  });

  it('keeps each prompt\'s draft separate, and saving one leaves the others alone', async () => {
    render(<PromptsPanel />);
    await loaded();
    fireEvent.change(box('Writing style'), { target: { value: 'my draft' } });
    fireEvent.change(box('Reply draft'), { target: { value: 'another draft' } });
    fireEvent.click(card('Writing style').getByRole('button', { name: 'Save' }));
    await screen.findByRole('status');
    expect(box('Reply draft').value).toBe('another draft');
    expect((card('Reply draft').getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false);
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
  });

  it('shows what the code adds, read-only and collapsed until opened', async () => {
    render(<PromptsPanel />);
    await loaded();
    const details = screen.getAllByText('Added automatically')[0]!.closest('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(within(details).getByText('Locked parts of Writing style.')).toBeTruthy();
    expect(within(details).queryByRole('textbox')).toBeNull();
  });
});

describe('PromptsPanel reset and undo never lose typing', () => {
  it('Undo goes away once that prompt is edited, so it cannot wipe new typing', async () => {
    server[0]!.text = 'No lists.'; server[0]!.customized = true;
    render(<PromptsPanel />);
    await loaded();
    fireEvent.click(card('Writing style').getByRole('button', { name: 'Reset to default' }));
    await screen.findByRole('button', { name: 'Undo' });
    fireEvent.change(box('Writing style'), { target: { value: 'A brand new version' } });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull());
    expect(box('Writing style').value).toBe('A brand new version');
  });

  it('Undo goes away once the prompt is saved again, so it cannot overwrite the newer save', async () => {
    server[0]!.text = 'No lists.'; server[0]!.customized = true;
    render(<PromptsPanel />);
    await loaded();
    fireEvent.click(card('Writing style').getByRole('button', { name: 'Reset to default' }));
    await screen.findByRole('button', { name: 'Undo' });
    fireEvent.change(box('Writing style'), { target: { value: 'Newer text' } });
    fireEvent.click(card('Writing style').getByRole('button', { name: 'Save' }));
    await screen.findByRole('status');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull());
    expect(server[0]!.text).toBe('Newer text');
  });

  it('resetting a customized prompt that also has unsaved typing: Undo brings back both the saved edit and the typing', async () => {
    server[0]!.text = 'Saved edit.'; server[0]!.customized = true;
    render(<PromptsPanel />);
    await loaded();
    fireEvent.change(box('Writing style'), { target: { value: 'Typed on top, not saved' } });
    fireEvent.click(card('Writing style').getByRole('button', { name: 'Reset to default' }));
    await waitFor(() => expect(box('Writing style').value).toBe('Keep it short.'));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(server[0]!.text).toBe('Saved edit.'));
    await waitFor(() => expect(box('Writing style').value).toBe('Typed on top, not saved'));
  });

  it('resetting typed text that was never saved offers Undo too, with no request either way', async () => {
    render(<PromptsPanel />);
    await loaded();
    fireEvent.change(box('Writing style'), { target: { value: 'half typed' } });
    fireEvent.click(card('Writing style').getByRole('button', { name: 'Reset to default' }));
    expect(box('Writing style').value).toBe('Keep it short.');
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(box('Writing style').value).toBe('half typed'));
    expect(calls.some((c) => c.method === 'DELETE' || c.method === 'PUT')).toBe(false);
  });
});
