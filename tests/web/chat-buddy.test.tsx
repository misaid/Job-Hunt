// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '@/App';
import type { ChatAgentEvent, ChatConnectionPayload, ChatListItem, ChatPayload, ChatRunPayload, ChatTurn } from '../../src/shared/api-contract';

const CHAT_ID = 'c_00000000000000b1';
let pendingApprovals: number;
const summary = () => ({
  generatedAt: '2026-11-24T12:00:00.000Z',
  counts: { sent: 0, accepted: 0, pendingApprovals },
  rungs: { pendingApprovals, groups: [] },
  goals: { applied: { value: 0, goal: 0 }, invites: { value: 0, goal: 0 }, messages: { value: 0, goal: 0 } },
  nextInterview: null,
  browserQueue: { holding: null, waiting: 0 },
});

const RUN_EVENTS: ChatAgentEvent[] = [
  { type: 'step', n: 1 },
  { type: 'text', text: 'Two match.' },
  { type: 'finish', summary: { runId: 'r_1', stop: 'done', steps: 1, spendUsd: 0.01, spendEstimated: false, promptTokens: 100, completionTokens: 10 } },
];
const turns = (): ChatTurn[] => [
  { id: 't_1', at: new Date().toISOString(), role: 'user', text: 'Which roles fit me?', events: [], modelMessages: [] },
  { id: 't_2', at: new Date().toISOString(), role: 'assistant', text: 'Two match.', events: RUN_EVENTS, run: { runId: 'r_1', stop: 'done', steps: 1, spendUsd: 0.01, spendEstimated: false, promptTokens: 100, completionTokens: 10 }, modelMessages: [] },
];

let connection: ChatConnectionPayload;
let stored: ChatPayload;
let list: ChatListItem[];
const OTHER_ID = 'c_00000000000000b2';
let activeRun: { chatId: string; runId: string } | null;
let runState: ChatRunPayload;
let finishRun: () => void;

/** Arms the mock run: the POST sees `running`, and `finishRun()` moves it to the saved answer. */
function armRun(text: string): void {
  activeRun = { chatId: CHAT_ID, runId: 'r_1' };
  runState = {
    chatId: CHAT_ID, runId: 'r_1', status: 'running', startedAt: new Date().toISOString(), endedAt: null,
    pendingText: text, events: RUN_EVENTS.slice(0, 1),
  };
  finishRun = () => {
    if (activeRun === null) return;
    runState = {
      ...runState, status: 'finished', endedAt: new Date().toISOString(), events: RUN_EVENTS,
      summary: { runId: 'r_1', stop: 'done', steps: 1, spendUsd: 0.01, spendEstimated: false, promptTokens: 100, completionTokens: 10 },
    };
    stored = { ...stored, title: 'Which roles fit me?', turns: turns() };
    activeRun = null;
  };
}

beforeEach(() => {
  window.location.hash = '#/board';
  pendingApprovals = 0;
  connection = { connected: true, last4: 'a91f', model: 'anthropic/claude-sonnet-5.5', maxSteps: 20, maxSpendUsd: 0.5 };
  stored = { id: CHAT_ID, title: 'New chat', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), turns: [] };
  activeRun = null;
  runState = {
    chatId: CHAT_ID, runId: 'r_1', status: 'running', startedAt: new Date().toISOString(), endedAt: null,
    pendingText: '', events: [],
  };
  finishRun = () => {};
  list = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input).split('?')[0] as string;
    const method = init?.method ?? 'GET';
    const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url === '/api/runtime') return ok({ ok: true });
    if (url === '/api/summary') return ok(summary());
    if (url === '/api/jobs') return ok({ jobs: [] });
    if (url === '/api/chat/connection') return ok(connection);
    if (url === '/api/chat/changes') return ok({ changes: [] });
    if (url === '/api/chat/runs/active') return ok({ run: activeRun });
    if (/^\/api\/chat\/chats\/c_[0-9a-f]+\/runs\/r_[0-9a-f]+$/.test(url)) return ok(runState);
    if (url === '/api/chat/cancel') { finishRun(); return ok({ cancelled: true }); }
    if (url === '/api/chat/chats' && method === 'POST') return ok(stored, 201);
    if (url === '/api/chat/chats') return ok({ chats: list });
    if (url === `/api/chat/chats/${OTHER_ID}`) return ok({ id: OTHER_ID, title: 'Who replied this week?', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), turns: turns() });
    if (url === `/api/chat/chats/${CHAT_ID}/messages`) {
      const { text } = JSON.parse(String(init?.body)) as { text: string };
      armRun(text);
      return ok({ chatId: CHAT_ID, runId: 'r_1' }, 202);
    }
    if (url === `/api/chat/chats/${CHAT_ID}`) return ok(stored);
    return new Response('{}', { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.location.hash = ''; });

const buddy = () => screen.findByRole('button', { name: /^Ask J\*b Hunt/ });
const nav = () => screen.findByRole('navigation', { name: 'Sections' });

describe('Chat buddy', () => {
  it('sits on the Board and is not on the Chat tab', async () => {
    render(<App />);
    expect(await buddy()).toBeTruthy();
    fireEvent.click(within(await nav()).getByRole('button', { name: /Chat/ }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Ask J\*b Hunt/ })).toBeNull());
  });

  it('is not rendered when the app opens on the Chat tab', async () => {
    window.location.hash = '#/chat';
    render(<App />);
    await nav();
    await screen.findByRole('textbox', { name: 'Message' });
    expect(screen.queryByRole('button', { name: /^Ask J\*b Hunt/ })).toBeNull();
  });

  it('shows no badge for drafts waiting: the buddy is not a draft counter', async () => {
    for (const n of [0, 3, 120]) {
      pendingApprovals = n;
      render(<App />);
      const button = await screen.findByRole('button', { name: 'Ask J*b Hunt' });
      await waitFor(() => expect(button.getAttribute('data-mood')).toBe('ready'));
      expect(button.querySelector('[data-buddy-dot]')).toBeNull();
      expect(button.textContent).toBe('');
      cleanup();
    }
  });

  it('shows a plain dot when a run finishes while the popover is closed, none while it runs, and clears it on opening the chat', async () => {
    render(<App />);
    const button = await buddy();
    fireEvent.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Ask J*b Hunt' });
    const input = within(dialog).getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;
    await waitFor(() => expect(input.disabled).toBe(false));
    fireEvent.change(input, { target: { value: 'Which roles fit me?' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(button.getAttribute('data-mood')).toBe('working'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Still running: the working mood says so, no dot.
    expect(button.querySelector('[data-buddy-dot]')).toBeNull();
    await act(async () => { finishRun(); });
    await waitFor(() => expect(button.getAttribute('data-mood')).toBe('ready'));
    const dot = button.querySelector('[data-buddy-dot]') as HTMLElement;
    expect(dot).toBeTruthy();
    expect(dot.getAttribute('aria-hidden')).toBe('true');
    expect(dot.textContent).toBe('');
    expect(button.getAttribute('aria-label')).toBe('Ask J*b Hunt, new reply');
    fireEvent.click(button);
    await screen.findByRole('dialog', { name: 'Ask J*b Hunt' });
    await waitFor(() => expect(button.querySelector('[data-buddy-dot]')).toBeNull());
    expect(button.getAttribute('aria-label')).toBe('Ask J*b Hunt');
  });

  it('shows no dot when the run finishes while you are looking at that chat', async () => {
    render(<App />);
    const button = await buddy();
    fireEvent.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Ask J*b Hunt' });
    const input = within(dialog).getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;
    await waitFor(() => expect(input.disabled).toBe(false));
    fireEvent.change(input, { target: { value: 'Which roles fit me?' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(button.getAttribute('data-mood')).toBe('working'));
    await act(async () => { finishRun(); });
    await waitFor(() => expect(button.getAttribute('data-mood')).toBe('ready'));
    expect(await within(dialog).findByText('Two match.')).toBeTruthy();
    expect(button.querySelector('[data-buddy-dot]')).toBeNull();
  });

  it('fades when no key is set, and the popover asks to connect OpenRouter', async () => {
    connection = { connected: false, last4: null, model: null, maxSteps: 20, maxSpendUsd: 0.5 };
    render(<App />);
    const button = await buddy();
    await waitFor(() => expect(button.getAttribute('data-mood')).toBe('nokey'));
    fireEvent.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Ask J*b Hunt' });
    expect(within(dialog).getByText('Connect OpenRouter to start chatting')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Open Settings' }));
    await waitFor(() => expect(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { name: /Settings/ }).getAttribute('aria-current')).toBe('page'));
  });

  it('opens a dialog on click with focus in the composer; Esc closes it and returns focus to the buddy', async () => {
    render(<App />);
    const button = await buddy();
    await waitFor(() => expect(button.getAttribute('data-mood')).toBe('ready'));
    fireEvent.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Ask J*b Hunt' });
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(dialog.getAttribute('data-instant')).toBe('false');
    const input = within(dialog).getByRole('textbox', { name: 'Message' });
    await waitFor(() => expect(document.activeElement).toBe(input));
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });

  it('closes again when the buddy is clicked a second time', async () => {
    render(<App />);
    const button = await buddy();
    fireEvent.click(button);
    await screen.findByRole('dialog', { name: 'Ask J*b Hunt' });
    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('opens with / outside a field, without animation, and ignores / typed in a field', async () => {
    render(<App />);
    await buddy();
    const field = document.createElement('input');
    document.body.appendChild(field);
    field.focus();
    fireEvent.keyDown(field, { key: '/' });
    expect(screen.queryByRole('dialog')).toBeNull();
    field.remove();
    fireEvent.keyDown(document.body, { key: '/' });
    const dialog = await screen.findByRole('dialog', { name: 'Ask J*b Hunt' });
    expect(dialog.getAttribute('data-instant')).toBe('true');
  });

  it('expand opens the Chat tab and closes the popover', async () => {
    render(<App />);
    fireEvent.click(await buddy());
    const dialog = await screen.findByRole('dialog', { name: 'Ask J*b Hunt' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Open full chat' }));
    await waitFor(() => expect(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { name: /Chat/ }).getAttribute('aria-current')).toBe('page'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Ask J\*b Hunt/ })).toBeNull();
  });

  it('works while a run is in progress, and the run keeps going when the popover closes', async () => {
    render(<App />);
    const button = await buddy();
    fireEvent.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Ask J*b Hunt' });
    const input = within(dialog).getByRole('textbox', { name: 'Message' }) as HTMLInputElement;
    await waitFor(() => expect(input.disabled).toBe(false));
    fireEvent.change(input, { target: { value: 'Which roles fit me?' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(button.getAttribute('data-mood')).toBe('working'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(button.getAttribute('data-mood')).toBe('working');
    await act(async () => { finishRun(); });
    await waitFor(() => expect(button.getAttribute('data-mood')).toBe('ready'));
    fireEvent.click(button);
    expect(await within(await screen.findByRole('dialog', { name: 'Ask J*b Hunt' })).findByText('Two match.')).toBeTruthy();
  });

  it('names the open chat in its header: New chat before the first message', async () => {
    render(<App />);
    fireEvent.click(await buddy());
    const dialog = await screen.findByRole('dialog', { name: 'Ask J*b Hunt' });
    expect(within(dialog).getByRole('button', { name: 'Chat: New chat. Switch chats' })).toBeTruthy();
  });

  it('switches to a recent chat from the header list, then starts a new one with the plus', async () => {
    const now = new Date().toISOString();
    list = [
      { id: OTHER_ID, title: 'Who replied this week?', updatedAt: now, preview: 'Two did.' },
      { id: 'c_00000000000000b3', title: 'Older question', updatedAt: now, preview: '' },
    ];
    render(<App />);
    fireEvent.click(await buddy());
    const dialog = await screen.findByRole('dialog', { name: 'Ask J*b Hunt' });
    const switcher = within(dialog).getByRole('button', { name: /^Chat: New chat/ });
    fireEvent.click(switcher);
    expect(switcher.getAttribute('aria-expanded')).toBe('true');
    const recent = await within(dialog).findByRole('group', { name: 'Recent chats' });
    expect(within(recent).getByRole('button', { name: /Older question/ })).toBeTruthy();
    // The same grouping and labels as the Chat tab's list.
    expect(within(recent).getByRole('group', { name: 'Today' })).toBeTruthy();
    // Esc closes the list first and leaves the popover open.
    fireEvent.keyDown(recent, { key: 'Escape' });
    expect(within(dialog).queryByRole('group', { name: 'Recent chats' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Ask J*b Hunt' })).toBeTruthy();
    expect(document.activeElement).toBe(switcher);

    fireEvent.click(switcher);
    fireEvent.click(within(await within(dialog).findByRole('group', { name: 'Recent chats' })).getByRole('button', { name: /Who replied this week\?/ }));
    expect(await within(dialog).findByRole('button', { name: 'Chat: Who replied this week?. Switch chats' })).toBeTruthy();
    expect(await within(dialog).findByText('Two match.')).toBeTruthy();
    expect(within(dialog).queryByRole('group', { name: 'Recent chats' })).toBeNull();

    // The open chat is the one marked in the list.
    fireEvent.click(within(dialog).getByRole('button', { name: /^Chat: Who replied/ }));
    const marked = within(await within(dialog).findByRole('group', { name: 'Recent chats' })).getByRole('button', { name: /Who replied this week\?/ });
    expect(marked.getAttribute('aria-current')).toBe('true');
    fireEvent.keyDown(marked, { key: 'Escape' });

    fireEvent.click(within(dialog).getByRole('button', { name: 'New chat' }));
    expect(await within(dialog).findByRole('button', { name: 'Chat: New chat. Switch chats' })).toBeTruthy();
    expect(within(dialog).queryByText('Two match.')).toBeNull();
  });
});
