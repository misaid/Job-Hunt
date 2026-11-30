// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '@/App';
import type { ChatAgentEvent, ChatConnectionPayload, ChatListItem, ChatPayload, ChatRunPayload, ChatTurn } from '../../src/shared/api-contract';

const CHAT_ID = 'c_00000000000000a1';
const summary = {
  generatedAt: '2026-11-24T12:00:00.000Z',
  counts: { sent: 0, accepted: 0, pendingApprovals: 3 },
  rungs: { pendingApprovals: 3, groups: [] },
  goals: { applied: { value: 0, goal: 0 }, invites: { value: 0, goal: 0 }, messages: { value: 0, goal: 0 } },
  nextInterview: null,
  browserQueue: { holding: null, waiting: 0 },
};

const RUN_EVENTS: ChatAgentEvent[] = [
  { type: 'step', n: 1 },
  { type: 'tool_call', id: 'call_1', name: 'list_jobs', args: { limit: 5 } },
  { type: 'tool_result', id: 'call_1', name: 'list_jobs', ok: true, ms: 300, text: JSON.stringify([{ id: 'job_1', title: 'Staff Data Engineer', company: 'Acme Robotics', location: 'Remote', fit: { total: 90 } }]) },
  { type: 'step', n: 2 },
  { type: 'tool_call', id: 'call_2', name: 'send_message', args: { approvalId: 'ap_1' } },
  { type: 'tool_result', id: 'call_2', name: 'send_message', ok: false, ms: 0, text: 'No such tool: send_message. Use one of the tools offered.' },
  { type: 'tool_call', id: 'call_3', name: 'prepare_message', args: { personId: 'per_1', text: 'Hi Sam, checking back on the platform role.' } },
  { type: 'tool_result', id: 'call_3', name: 'prepare_message', ok: true, ms: 1100, text: JSON.stringify({ approvalId: 'ap_2', preview: 'Message Sam Rivera (43 chars):\n\nHi Sam, checking back on the platform role.' }) },
  { type: 'text', text: 'Two match. Acme has the stronger fit.' },
  { type: 'finish', summary: { runId: 'r_1', stop: 'done', steps: 2, spendUsd: 0.04, spendEstimated: false, promptTokens: 8000, completionTokens: 1200 } },
];

const savedTurns = (events: ChatAgentEvent[], text: string): ChatTurn[] => {
  const finish = events.find((e): e is Extract<ChatAgentEvent, { type: 'finish' }> => e.type === 'finish');
  return [
    { id: 't_1', at: new Date().toISOString(), role: 'user', text: 'Which roles fit me?', events: [], modelMessages: [] },
    { id: 't_2', at: new Date().toISOString(), role: 'assistant', text, events, ...(finish ? { run: finish.summary } : {}), modelMessages: [] },
  ];
};

let connection: ChatConnectionPayload;
let chats: ChatListItem[];
let stored: ChatPayload;
let fetches: string[];
let activeRun: { chatId: string; runId: string } | null;
let runState: ChatRunPayload;
let initialEvents: ChatAgentEvent[];
let completion: { events: ChatAgentEvent[]; text: string; status?: 'finished' | 'interrupted'; error?: string };
let finishRun: () => void;
let autoFinish: boolean;
let messageStatus: number;
let messageError: string;
/** When set, the chat creation request waits for it (and still answers 201 once it resolves). */
let createGate: Promise<void> | null;
/** When set, the message POST waits for it before claiming the run and answering 202. */
let messageGate: Promise<void> | null;
/** The real server saves the user turn before it answers 202; flip this to reproduce that ordering. */
let saveUserTurnOnPost: boolean;

/** Arms the mock run: the POST sees `running`, and `finishRun()` moves it to its terminal state. */
function armRun(text: string): void {
  activeRun = { chatId: CHAT_ID, runId: 'r_1' };
  runState = {
    chatId: CHAT_ID, runId: 'r_1', status: 'running', startedAt: new Date().toISOString(), endedAt: null,
    pendingText: text, events: initialEvents,
  };
  finishRun = () => {
    if (activeRun === null) return;
    const done = completion.events.find((e): e is Extract<ChatAgentEvent, { type: 'finish' }> => e.type === 'finish');
    runState = {
      ...runState,
      status: completion.status ?? 'finished',
      endedAt: new Date().toISOString(),
      events: completion.events,
      ...(done ? { summary: done.summary } : {}),
      ...(completion.error ? { error: completion.error } : {}),
    };
    stored = { ...stored, title: 'Which roles fit me?', turns: savedTurns(completion.events, completion.text) };
    activeRun = null;
  };
  if (autoFinish) queueMicrotask(finishRun);
}

/** The gated POST honours AbortSignal the way fetch does, so a Stop really stops the request we made. */
function waitForGate(gate: Promise<void> | null, signal?: AbortSignal | null): Promise<void> {
  if (gate === null) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onAbort = (): void => reject(new DOMException('Aborted', 'AbortError'));
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener('abort', onAbort, { once: true });
    const done = (fn: () => void): void => {
      signal?.removeEventListener('abort', onAbort);
      fn();
    };
    gate.then(() => done(() => resolve()), (err: unknown) => done(() => reject(err)));
  });
}

beforeEach(() => {
  window.location.hash = '#/chat';
  connection = { connected: true, last4: 'a91f', model: 'anthropic/claude-sonnet-5.5', maxSteps: 20, maxSpendUsd: 0.5 };
  chats = [];
  stored = { id: CHAT_ID, title: 'New chat', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), turns: [] };
  fetches = [];
  activeRun = null;
  runState = {
    chatId: CHAT_ID, runId: 'r_1', status: 'running', startedAt: new Date().toISOString(), endedAt: null,
    pendingText: '', events: [],
  };
  initialEvents = RUN_EVENTS.slice(0, 4);
  completion = { events: RUN_EVENTS, text: 'Two match. Acme has the stronger fit.' };
  finishRun = () => undefined;
  autoFinish = true;
  messageStatus = 200;
  messageError = '';
  createGate = null;
  messageGate = null;
  saveUserTurnOnPost = false;
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input).split('?')[0] as string;
    const method = init?.method ?? 'GET';
    fetches.push(`${method} ${url}`);
    const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url === '/api/runtime') return ok({ ok: true });
    if (url === '/api/summary') return ok(summary);
    if (url === '/api/jobs') return ok({ jobs: [] });
    if (url === '/api/chat/connection') return ok(connection);
    if (url === '/api/chat/changes') return ok({ changes: [] });
    if (url === '/api/chat/runs/active') return ok({ run: activeRun });
    if (/^\/api\/chat\/chats\/c_[0-9a-f]+\/runs\/r_[0-9a-f]+$/.test(url)) return ok(runState);
    if (url === '/api/chat/cancel') { finishRun(); return ok({ cancelled: true }); }
    if (url === '/api/chat/chats' && method === 'POST') {
      if (createGate) await createGate;
      chats = [{ id: CHAT_ID, title: 'New chat', updatedAt: stored.updatedAt, preview: '' }, ...chats];
      return ok(stored, 201);
    }
    if (url === '/api/chat/chats') return ok({ chats });
    if (url === `/api/chat/chats/${CHAT_ID}/messages`) {
      await waitForGate(messageGate, init?.signal);
      if (messageStatus !== 200) return ok({ error: messageError, code: 'IN_FLIGHT' }, messageStatus);
      const { text } = JSON.parse(String(init?.body)) as { text: string };
      armRun(text);
      if (saveUserTurnOnPost) {
        stored = { ...stored, turns: [{ id: 't_user', at: new Date().toISOString(), role: 'user', text, events: [], modelMessages: [] }] };
      }
      return ok({ chatId: CHAT_ID, runId: 'r_1' }, 202);
    }
    if (url.startsWith('/api/chat/chats/c_') && method === 'PATCH') {
      const id = url.split('/').pop() as string;
      const title = (JSON.parse(String(init?.body)) as { title: string }).title;
      chats = chats.map((c) => (c.id === id ? { ...c, title } : c));
      return ok({ id, title, createdAt: stored.createdAt, updatedAt: stored.updatedAt, turns: [] });
    }
    if (url.startsWith('/api/chat/chats/c_') && method === 'DELETE') {
      const id = url.split('/').pop() as string;
      chats = chats.filter((c) => c.id !== id);
      return ok({ deleted: true });
    }
    if (url === `/api/chat/chats/${CHAT_ID}`) return ok(stored);
    if (url === '/api/person/per_1/review' && method === 'POST') {
      return ok({
        approvalId: 'ap_2', text: 'Hi Sam, checking back on the platform role.', textHash: 'h',
        recipient: { personId: 'per_1', name: 'Sam Rivera', profileUrl: 'https://www.linkedin.com/in/sam', mediaKey: null },
        checks: ['Checked'],
      });
    }
    if (url === '/api/approval/ap_2/send' && method === 'POST') return ok({ status: 'sent', interactionAt: '2026-11-29T12:00:00.000Z' });
    return new Response('{}', { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.location.hash = ''; });

const composer = () => screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;
async function ask(text: string): Promise<void> {
  await waitFor(() => expect(composer().disabled).toBe(false));
  fireEvent.change(composer(), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
}

describe('Chat tab', () => {
  it('appears in the tab bar between Insights and Settings', async () => {
    render(<App />);
    const nav = await screen.findByRole('navigation', { name: 'Sections' });
    const labels = within(nav).getAllByRole('button').map((b) => b.textContent?.trim());
    expect(labels.indexOf('Chat')).toBe(labels.indexOf('Insights') + 1);
    expect(labels.indexOf('Settings')).toBe(labels.indexOf('Chat') + 1);
    await waitFor(() => expect(document.querySelector('[aria-current="page"]')?.textContent).toContain('Chat'));
  });

  it('gives the composer a 44px touch target', async () => {
    render(<App />);
    await waitFor(() => expect(composer().disabled).toBe(false));
    expect(composer().className).toContain('pointer-coarse:min-h-11');
  });

  it('polls live run state and then shows the final answer from the saved chat', async () => {
    autoFinish = false;
    render(<App />);
    await ask('Which roles fit me?');
    const live = await screen.findByTestId('live-trace');
    await waitFor(() => expect(within(live).getByText('List jobs')).toBeTruthy());
    expect(screen.getByText('Which roles fit me?')).toBeTruthy();
    expect(screen.queryByText('Two match. Acme has the stronger fit.')).toBeNull();
    // Quiet for screen readers: the ticking seconds are hidden and outside any status region, the log is busy while the
    // run streams, and the only spoken line is the step.
    const elapsed = within(live).getByTestId('live-elapsed');
    expect(elapsed.getAttribute('aria-hidden')).toBe('true');
    expect(elapsed.closest('[role="status"], [aria-live]')).toBeNull();
    expect(live.closest('[role="status"], [aria-live]')).toBeNull();
    expect(screen.getByRole('log', { name: 'Conversation' }).getAttribute('aria-busy')).toBe('true');
    expect(screen.getAllByRole('status').map((n) => n.textContent)).toContain('Working · step 2');
    await act(async () => { finishRun(); });
    expect(await screen.findByText('Two match. Acme has the stronger fit.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId('live-trace')).toBeNull());
    // History is the saved turns, read back from the server after the run ended.
    await waitFor(() => expect(fetches).toContain(`GET /api/chat/chats/${CHAT_ID}`));
    expect(fetches).toContain('POST /api/chat/chats');
    expect(fetches).toContain('GET /api/chat/runs/active');
    expect(fetches).toContain(`GET /api/chat/chats/${CHAT_ID}/runs/r_1`);
    // The job row uses the board's Fit pill.
    const fit = screen.getAllByText('Fit 90%')[0] as HTMLElement;
    expect(fit.className).toContain('bg-mint-soft');
  });

  it('shows the sent message once when the server has saved the user turn before the run ends', async () => {
    autoFinish = false;
    saveUserTurnOnPost = true;
    render(<App />);
    await ask('Which roles fit me?');
    await screen.findByTestId('live-trace');
    const log = screen.getByRole('log', { name: 'Conversation' });
    await waitFor(() => expect(within(log).getAllByText('Which roles fit me?')).toHaveLength(1));
    expect(log.querySelectorAll('[data-role="user"]')).toHaveLength(1);
    await act(async () => { finishRun(); });
    await waitFor(() => expect(within(log).getAllByText('Which roles fit me?')).toHaveLength(1));
    expect(log.querySelectorAll('[data-role="user"]')).toHaveLength(1);
  });

  it('reattaches to an active run on mount and shows its events', async () => {
    autoFinish = false;
    initialEvents = RUN_EVENTS.slice(0, 3);
    armRun('Which roles fit me?');
    render(<App />);
    const live = await screen.findByTestId('live-trace');
    await waitFor(() => expect(within(live).getByText('List jobs')).toBeTruthy());
    expect(screen.getByText('Which roles fit me?')).toBeTruthy();
    expect(fetches).toContain('GET /api/chat/runs/active');
    await act(async () => { finishRun(); });
    expect(await screen.findByText('Two match. Acme has the stronger fit.')).toBeTruthy();
  });

  it('unmounting the tab does not cancel the backend run', async () => {
    autoFinish = false;
    render(<App />);
    await ask('Which roles fit me?');
    await screen.findByTestId('live-trace');
    cleanup();
    expect(fetches).not.toContain('POST /api/chat/cancel');
    expect(fetches).toContain(`POST /api/chat/chats/${CHAT_ID}/messages`);
  });

  it('shows a refused send_message call as a coral chip', async () => {
    render(<App />);
    await ask('Send Sam a message');
    await screen.findByText('Two match. Acme has the stronger fit.');
    const refused = screen.getAllByText(/Send message/).map((n) => n.closest('[data-tone]')).find((n) => n !== null) as HTMLElement;
    expect(refused.getAttribute('data-tone')).toBe('coral');
    expect(within(refused).getByText('Send message, refused').className).toContain('text-coral-ink');
    const done = screen.getAllByText('List jobs').map((n) => n.closest('[data-tone]')).find((n) => n !== null) as HTMLElement;
    expect(done.getAttribute('data-tone')).toBe('mint');
  });

  it('shows the saved draft inline in the chat tab with the original card layout', async () => {
    render(<App />);
    await ask('Draft a follow-up for Sam');
    await screen.findByText('Two match. Acme has the stronger fit.');
    const card = (await screen.findByText('Draft · not sent')).closest('[data-draft-card]') as HTMLElement;
    expect(card).toBeTruthy();
    expect(within(card).getByText('Message to')).toBeTruthy();
    expect(within(card).getByText('Sam Rivera')).toBeTruthy();
    expect(within(card).getByText('Hi Sam, checking back on the platform role.')).toBeTruthy();
    expect(within(card).getByRole('button', { name: 'Review and send' })).toBeTruthy();
    expect(within(card).getByText('Nothing sends until you confirm Sam Rivera in the review.')).toBeTruthy();
  });

  it('reviews and sends a chat draft without leaving the chat tab', async () => {
    render(<App />);
    await ask('Draft a follow-up for Sam');
    await screen.findByText('Two match. Acme has the stronger fit.');
    const card = (await screen.findByText('Draft · not sent')).closest('[data-draft-card]') as HTMLElement;
    fireEvent.click(within(card).getByRole('button', { name: 'Review and send' }));

    const dialog = await screen.findByRole('dialog', { name: 'Review before sending' });
    expect(within(dialog).getByText('Hi Sam, checking back on the platform role.')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Yes, send to Sam Rivera' }));

    const busy = await screen.findByRole('button', { name: 'Sending…' });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    expect(await screen.findByText('Sending to Sam Rivera…')).toBeTruthy();
    expect(await screen.findByText('Sent to Sam Rivera')).toBeTruthy();
    expect(fetches).toContain('POST /api/person/per_1/review');
    expect(fetches).toContain('POST /api/approval/ap_2/send');
    expect(fetches.filter((entry) => entry === 'GET /api/summary').length).toBeGreaterThan(1);
    expect(window.location.hash).toBe('#/chat');
  });

  it('with no key, shows the connect prompt that links to Settings and disables the composer', async () => {
    connection = { connected: false, last4: null, model: null, maxSteps: 20, maxSpendUsd: 0.5 };
    render(<App />);
    expect(await screen.findByText(/Add your OpenRouter key in Settings/)).toBeTruthy();
    expect(composer().disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Open Settings' }));
    await waitFor(() => expect(window.location.hash).toBe('#/settings'));
  });

  it('Stop calls the cancel route and the stopped run is kept', async () => {
    autoFinish = false;
    initialEvents = RUN_EVENTS.slice(0, 2);
    const stopped: ChatAgentEvent[] = [RUN_EVENTS[0]!, RUN_EVENTS[1]!, { type: 'finish', summary: { runId: 'r_1', stop: 'cancelled', steps: 1, spendUsd: 0.01, spendEstimated: false, promptTokens: 100, completionTokens: 0 } }];
    completion = { events: stopped, text: '' };
    render(<App />);
    await ask('Which roles fit me?');
    fireEvent.click(await screen.findByRole('button', { name: 'Stop this run' }));
    await waitFor(() => expect(fetches).toContain('POST /api/chat/cancel'));
    expect(await screen.findByText(/You stopped this run/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop this run' })).toBeNull());
  });

  it('Stop before the 202 cancels the run after the POST resolves', async () => {
    autoFinish = false;
    initialEvents = RUN_EVENTS.slice(0, 2);
    completion = {
      events: [RUN_EVENTS[0]!, { type: 'finish', summary: { runId: 'r_1', stop: 'cancelled', steps: 1, spendUsd: 0.01, spendEstimated: false, promptTokens: 100, completionTokens: 0 } }],
      text: '',
    };
    let releaseMessage!: () => void;
    messageGate = new Promise<void>((resolve) => { releaseMessage = resolve; });
    render(<App />);
    await ask('Which roles fit me?');
    await waitFor(() => expect(fetches).toContain(`POST /api/chat/chats/${CHAT_ID}/messages`));
    fireEvent.click(await screen.findByRole('button', { name: 'Stop this run' }));
    // The cancel route must not race ahead of the server claiming the run.
    expect(fetches).not.toContain('POST /api/chat/cancel');
    await act(async () => { releaseMessage(); });
    await waitFor(() => expect(fetches).toContain('POST /api/chat/cancel'));
    await waitFor(() => expect(activeRun).toBeNull());
    expect(await screen.findByText(/You stopped this run/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop this run' })).toBeNull());
  });

  it('Stop pressed while the chat is being created never posts the message', async () => {
    let open!: () => void;
    createGate = new Promise<void>((resolve) => { open = resolve; });
    render(<App />);
    await ask('Which roles fit me?');
    fireEvent.click(await screen.findByRole('button', { name: 'Stop this run' }));
    open();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop this run' })).toBeNull());
    expect(fetches).toContain('POST /api/chat/chats');
    expect(fetches).not.toContain(`POST /api/chat/chats/${CHAT_ID}/messages`);
    // No run on the server, so there is nothing to cancel there, and the reader is not shown an error.
    expect(fetches).not.toContain('POST /api/chat/cancel');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(composer().disabled).toBe(false);
  });

  it('an interrupted run shows the server error and clears the live trace', async () => {
    completion = {
      events: RUN_EVENTS.slice(0, 3), text: '', status: 'interrupted',
      error: 'The MCP restarted while this run was going.',
    };
    render(<App />);
    await ask('Which roles fit me?');
    expect((await screen.findByRole('alert')).textContent).toContain('The MCP restarted while this run was going.');
    await waitFor(() => expect(screen.queryByTestId('live-trace')).toBeNull());
    expect(screen.getByRole('log', { name: 'Conversation' }).getAttribute('aria-busy')).toBe('false');
  });

  it('a refused send shows the server message (409: a run is already going)', async () => {
    messageStatus = 409;
    messageError = 'A chat run is already going. Wait for it to finish or stop it.';
    render(<App />);
    await ask('Hello');
    expect((await screen.findByRole('alert')).textContent).toContain('A chat run is already going');
    expect(composer().disabled).toBe(false);
  });

  it('groups the history by recency: Today, Yesterday, Previous 7 days, Older', async () => {
    const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString(); };
    chats = [
      { id: 'c_00000000000000b1', title: 'Quiet connections', updatedAt: daysAgo(0), preview: 'Three people have not answered.' },
      { id: 'c_00000000000000b4', title: 'Best fit this week', updatedAt: daysAgo(1), preview: 'Acme leads.' },
      { id: 'c_00000000000000b2', title: 'Compare my variants', updatedAt: daysAgo(4), preview: 'M2 got the most replies.' },
      { id: 'c_00000000000000b3', title: 'Who replied at Acme?', updatedAt: '2026-01-04T10:00:00.000Z', preview: 'Priya answered.' },
    ];
    render(<App />);
    const history = await screen.findByRole('complementary', { name: 'Chats' });
    const today = await within(history).findByRole('group', { name: 'Today' });
    expect(within(today).getByText('Quiet connections')).toBeTruthy();
    expect(within(within(history).getByRole('group', { name: 'Yesterday' })).getByText('Best fit this week')).toBeTruthy();
    expect(within(within(history).getByRole('group', { name: 'Previous 7 days' })).getByText('Compare my variants')).toBeTruthy();
    expect(within(within(history).getByRole('group', { name: 'Older' })).getByText('Who replied at Acme?')).toBeTruthy();
    expect(within(today).queryByText('Compare my variants')).toBeNull();
    // The search narrows the list by title or preview.
    fireEvent.change(within(history).getByRole('searchbox', { name: 'Search chats' }), { target: { value: 'priya' } });
    expect(within(history).getByText('Who replied at Acme?')).toBeTruthy();
    expect(within(history).queryByText('Quiet connections')).toBeNull();
  });

  it('renames a chat from its row (PATCH) and deletes one after a confirm (DELETE)', async () => {
    chats = [
      { id: 'c_00000000000000d1', title: 'Old name', updatedAt: new Date().toISOString(), preview: 'Hi.' },
      { id: 'c_00000000000000d2', title: 'Throwaway', updatedAt: new Date().toISOString(), preview: 'Bye.' },
    ];
    render(<App />);
    const history = await screen.findByRole('complementary', { name: 'Chats' });
    fireEvent.click(await within(history).findByRole('button', { name: 'Rename Old name' }));
    const field = within(history).getByRole('textbox', { name: 'Chat name' });
    fireEvent.change(field, { target: { value: 'Calgary roles' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(await within(history).findByText('Calgary roles')).toBeTruthy();
    expect(fetches).toContain('PATCH /api/chat/chats/c_00000000000000d1');

    fireEvent.click(within(history).getByRole('button', { name: 'Delete Throwaway' }));
    expect(fetches).not.toContain('DELETE /api/chat/chats/c_00000000000000d2');
    fireEvent.click(within(history).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(within(history).queryByText('Throwaway')).toBeNull());
    expect(fetches).toContain('DELETE /api/chat/chats/c_00000000000000d2');
  });

  it('a starter prompt sends through the usual send path', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'List my best-fit jobs' }));
    await waitFor(() => expect(fetches).toContain(`POST /api/chat/chats/${CHAT_ID}/messages`));
  });

  it('Enter sends, Shift+Enter does not', async () => {
    render(<App />);
    await waitFor(() => expect(composer().disabled).toBe(false));
    fireEvent.change(composer(), { target: { value: 'line one' } });
    fireEvent.keyDown(composer(), { key: 'Enter', shiftKey: true });
    expect(fetches).not.toContain('POST /api/chat/chats');
    fireEvent.keyDown(composer(), { key: 'Enter' });
    await waitFor(() => expect(fetches).toContain(`POST /api/chat/chats/${CHAT_ID}/messages`));
    expect(composer().value).toBe('');
  });

  it('the Chats button opens the list as a drawer and Esc closes it', async () => {
    render(<App />);
    const toggle = await screen.findByRole('button', { name: 'Chats' });
    const side = screen.getByRole('complementary', { name: 'Chats' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(side.getAttribute('data-open')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(side.getAttribute('data-open')).toBe('true');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(side.getAttribute('data-open')).toBe('false');
    expect(document.activeElement).toBe(toggle);
  });

  it('keeps keyboard focus inside the open chat drawer and returns it to the toggle on close', async () => {
    render(<App />);
    const toggle = await screen.findByRole('button', { name: 'Chats' });
    fireEvent.click(toggle);
    const dialog = screen.getByRole('dialog', { name: 'Chats' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const focusables = await within(dialog).findAllByRole('button');
    expect(document.activeElement).toBe(focusables[0]);
    const last = focusables[focusables.length - 1]!;
    last.focus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(focusables[0]);
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(document.activeElement).toBe(toggle);
  });

  it('copies an answer as its raw Markdown, renders it formatted, and folds the tool work into one toggle', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const md = 'Two match. **Acme** leads.\n\n- one\n- two';
    completion = { events: [...RUN_EVENTS.slice(0, -2), { type: 'text', text: md }, RUN_EVENTS[RUN_EVENTS.length - 1]!], text: md };
    render(<App />);
    await ask('Which roles fit me?');
    expect((await screen.findByText('Acme', { selector: 'strong' })).tagName).toBe('STRONG');
    fireEvent.click(screen.getByRole('button', { name: 'Copy answer' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(md));
    const trace = screen.getByRole('button', { name: /Used 3 tools/ });
    expect(trace.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(trace);
    expect(trace.getAttribute('aria-expanded')).toBe('true');
  });

  it('has no run details panel; the (i) popover holds the run, its changes and the trace download', async () => {
    render(<App />);
    await ask('Which roles fit me?');
    await screen.findByText('Two match. Acme has the stronger fit.');
    expect(screen.queryByRole('complementary', { name: 'Run details' })).toBeNull();
    const info = screen.getByRole('button', { name: 'Run details' });
    expect(info.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(info);
    const pop = await screen.findByRole('dialog', { name: 'Run details' });
    expect(within(pop).getByText('Last run')).toBeTruthy();
    expect(within(pop).getByText('2 of 20')).toBeTruthy();
    expect(within(pop).getByText('This run changed nothing.')).toBeTruthy();
    expect(within(pop).getByRole('button', { name: 'Download trace' })).toBeTruthy();
    fireEvent.keyDown(pop, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Run details' })).toBeNull();
    expect(document.activeElement).toBe(info);
  });

  it('lists an unreadable chat as unreadable and still lists the rest', async () => {
    chats = [
      { id: 'c_00000000000000c1', title: 'Unreadable chat', updatedAt: new Date().toISOString(), preview: '', unreadable: true },
      { id: 'c_00000000000000c2', title: 'Best fit in Calgary', updatedAt: new Date().toISOString(), preview: 'Acme scores highest.' },
    ];
    render(<App />);
    const history = await screen.findByRole('complementary', { name: 'Chats' });
    const bad = (await within(history).findByText('Unreadable chat')).closest('button') as HTMLButtonElement;
    expect(bad.disabled).toBe(true);
    expect(within(history).getByText(/could not be read/)).toBeTruthy();
    expect(within(history).getByText('Best fit in Calgary')).toBeTruthy();
  });

  it('heads the conversation with the open chat, and marks an unsaved new chat in the history', async () => {
    const now = new Date().toISOString();
    chats = [{ id: CHAT_ID, title: 'Which roles fit me?', updatedAt: now, preview: 'Two match.' }];
    stored = { ...stored, title: 'Which roles fit me?', turns: savedTurns(RUN_EVENTS, 'Two match. Acme has the stronger fit.') };
    render(<App />);
    const history = await screen.findByRole('complementary', { name: 'Chats' });
    const panels = () => [...document.querySelectorAll('[data-chat-panel]')].map((node) => node.getAttribute('data-chat-panel'));
    const fresh = within(history).getByRole('button', { name: /Not saved yet/ });
    expect(document.querySelector('[data-chat-transition]')).toBeTruthy();
    expect(panels()).toContain('new');
    expect(fresh.getAttribute('aria-current')).toBe('true');
    expect(screen.getByRole('heading', { name: 'New chat' })).toBeTruthy();

    fireEvent.click(await within(history).findByRole('button', { name: /^Which roles fit me\?/ }));
    expect(await screen.findByRole('heading', { name: 'Which roles fit me?' })).toBeTruthy();
    await waitFor(() => expect(panels()).toContain(CHAT_ID));
    expect(within(history).queryByRole('button', { name: /Not saved yet/ })).toBeNull();
    const activeRow = within(history).getByRole('button', { name: /^Which roles fit me\?/ });
    expect(activeRow.getAttribute('aria-current')).toBe('true');
    expect(activeRow.querySelector('[data-chat-selection]')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect(await screen.findByRole('heading', { name: 'New chat' })).toBeTruthy();
    await waitFor(() => expect(panels()).toContain('new'));
    expect(within(history).getByRole('button', { name: /Not saved yet/ }).getAttribute('aria-current')).toBe('true');
  });
});
