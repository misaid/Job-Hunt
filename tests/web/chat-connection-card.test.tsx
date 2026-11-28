// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ChatConnectionCard from '@/views/ChatConnectionCard';
import type { ChatConnectionPayload, ChatConnectionTestPayload, ChatModelOption } from '../../src/shared/api-contract';

const KEY = 'sk-or-v1-0123456789abcdefsecretvalue7f3a';

const MODELS: ChatModelOption[] = [
  { id: 'anthropic/claude-sonnet-5.5', name: 'Anthropic: Claude Sonnet 5.5', contextLength: 200_000, promptPerMillion: 3, completionPerMillion: 15, suggested: true },
  { id: 'openai/gpt-6-luna', name: 'OpenAI: GPT-6 Luna', contextLength: 1_000_000, promptPerMillion: 0.4, completionPerMillion: 1.6, suggested: true },
  { id: 'deepseek/deepseek-v4.1-flash', name: 'DeepSeek: V4.1 Flash', contextLength: 128_000, promptPerMillion: 0.27, completionPerMillion: 1.1, suggested: true },
  { id: 'qwen/qwen-4-coder', name: 'Qwen: Qwen 4 Coder', contextLength: 262_144, promptPerMillion: 0.2, completionPerMillion: 0.8, suggested: false },
  { id: 'mistralai/mistral-large-3', name: 'Mistral: Large 3', contextLength: 131_072, promptPerMillion: 2, completionPerMillion: 6, suggested: false },
];

let connection: ChatConnectionPayload;
let testResult: ChatConnectionTestPayload;
let configError: string | null;
let puts: Array<Record<string, unknown>>;
let urls: string[];

beforeEach(() => {
  connection = { connected: false, last4: null, model: null, maxSteps: 20, maxSpendUsd: 0.5 };
  testResult = { ok: true };
  configError = null;
  puts = [];
  urls = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    urls.push(url);
    const method = init?.method ?? 'GET';
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (url === '/api/chat/connection' && method === 'GET') return ok(connection);
    if (url === '/api/chat/connection' && method === 'PUT') {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      puts.push(body);
      if (configError !== null && 'maxSteps' in body) return new Response(JSON.stringify({ error: configError, code: 'INVALID_INPUT' }), { status: 400 });
      if (typeof body.key === 'string') connection = { ...connection, connected: true, last4: body.key.slice(-4) };
      if ('model' in body) connection = { ...connection, model: body.model as string | null };
      if (typeof body.maxSteps === 'number') connection = { ...connection, maxSteps: body.maxSteps };
      if (typeof body.maxSpendUsd === 'number') connection = { ...connection, maxSpendUsd: body.maxSpendUsd };
      return ok(connection);
    }
    if (url === '/api/chat/connection/test') return ok(testResult);
    if (url === '/api/chat/models') {
      if (!connection.connected) return new Response(JSON.stringify({ error: 'No OpenRouter key is saved.' }), { status: 400 });
      return ok({ models: MODELS });
    }
    return new Response('{}', { status: 404 });
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const keyInput = (): HTMLInputElement => screen.getByLabelText('OpenRouter key') as HTMLInputElement;

describe('Chat connection card', () => {
  it('never leaves the key in the DOM after saving: only the last four show, with Connected', async () => {
    render(<ChatConnectionCard hostname="127.0.0.1" />);
    const input = await waitFor(keyInput);
    expect(input.type).toBe('password');
    expect(input.getAttribute('autocomplete')).toBe('off');
    fireEvent.change(input, { target: { value: KEY } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await screen.findByText('Connected');
    expect(screen.getByText('••••7f3a')).toBeTruthy();
    expect(document.body.innerHTML).not.toContain(KEY);
    for (const el of Array.from(document.querySelectorAll('input'))) expect(el.value).not.toContain(KEY);
    // The key goes out alone, first; the model and limits follow in their own PUT, then the saved key is tested.
    expect(puts[0]).toEqual({ key: KEY });
    expect(puts.slice(1).some((body) => 'key' in body)).toBe(false);
    expect(urls).toContain('/api/chat/connection/test');
    expect(urls.some((u) => u.includes(KEY))).toBe(false);
  });

  it('a failed key test shows the reason, never claims Connected, and keeps the card editable', async () => {
    testResult = { ok: false, reason: 'OpenRouter rejected the key (401). Check it at openrouter.ai/keys.' };
    render(<ChatConnectionCard hostname="localhost" />);
    fireEvent.change(await waitFor(keyInput), { target: { value: KEY } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText(/OpenRouter rejected the key \(401\)/)).toBeTruthy();
    expect(screen.queryByText('Connected')).toBeNull();
    expect(document.body.innerHTML).not.toContain(KEY);
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    expect(keyInput().disabled).toBe(false);
  });

  it('picking a model and saving sends the right PUT', async () => {
    connection = { connected: true, last4: 'a91f', model: null, maxSteps: 20, maxSpendUsd: 0.5 };
    render(<ChatConnectionCard hostname="127.0.0.1" />);
    const radio = await screen.findByRole('radio', { name: /GPT-6 Luna/ });
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    fireEvent.click(radio);
    // The same save bar as the settings form below says there is something to save.
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toEqual({ model: 'openai/gpt-6-luna', maxSteps: 20, maxSpendUsd: 0.5 });
    expect(await screen.findByText('Saved.')).toBeTruthy();
  });

  it('shows the three suggested models first and searches the live list with context and price', async () => {
    connection = { connected: true, last4: 'a91f', model: 'anthropic/claude-sonnet-5.5', maxSteps: 20, maxSpendUsd: 0.5 };
    render(<ChatConnectionCard hostname="127.0.0.1" />);
    await screen.findByRole('radio', { name: /Claude Sonnet 5.5/ });
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    expect((screen.getByRole('radio', { name: /Claude Sonnet 5.5/ }) as HTMLInputElement).checked).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Search all OpenRouter models' }));
    fireEvent.change(screen.getByLabelText('Search models'), { target: { value: 'qwen' } });
    const hit = await screen.findByRole('radio', { name: /Qwen 4 Coder/ });
    expect(hit.closest('label')?.textContent).toMatch(/262k context/);
    expect(hit.closest('label')?.textContent).toMatch(/\$0\.20 \/ \$0\.80 per million/);
    expect(screen.queryByRole('radio', { name: /Mistral/ })).toBeNull();
  });

  it('a picked search result keeps its row and focus, with the mouse and with the keyboard', async () => {
    connection = { connected: true, last4: 'a91f', model: 'anthropic/claude-sonnet-5.5', maxSteps: 20, maxSpendUsd: 0.5 };
    render(<ChatConnectionCard hostname="127.0.0.1" />);
    await screen.findByRole('radio', { name: /Claude Sonnet 5.5/ });
    fireEvent.click(screen.getByRole('button', { name: 'Search all OpenRouter models' }));
    fireEvent.change(screen.getByLabelText('Search models'), { target: { value: 'e' } });
    const group = await screen.findByRole('radiogroup', { name: 'Search results' });
    const qwen = within(group).getByRole('radio', { name: /Qwen 4 Coder/ }) as HTMLInputElement;
    const mistral = within(group).getByRole('radio', { name: /Mistral/ }) as HTMLInputElement;

    // Mouse: the clicked row stays where it was, as the same node.
    fireEvent.click(qwen);
    expect(qwen.checked).toBe(true);
    expect(qwen.isConnected).toBe(true);
    expect(within(group).getByRole('radio', { name: /Qwen 4 Coder/ })).toBe(qwen);

    // Keyboard: an arrow key moves focus to the next radio and checks it (jsdom has no native arrow handling, so the
    // browser's two effects are applied by hand). Both rows stay in the results and focus stays on the checked radio.
    qwen.focus();
    mistral.focus();
    fireEvent.click(mistral);
    expect(mistral.checked).toBe(true);
    expect(document.activeElement).toBe(mistral);
    expect(within(group).getByRole('radio', { name: /Mistral/ })).toBe(mistral);
    expect(within(group).getByRole('radio', { name: /Qwen 4 Coder/ })).toBe(qwen);
    expect(screen.getAllByRole('radiogroup')[0]?.querySelectorAll('input[type=radio]')).toHaveLength(3);
  });

  it('after Save, a saved model that is not suggested is listed with the suggested ones', async () => {
    connection = { connected: true, last4: 'a91f', model: 'anthropic/claude-sonnet-5.5', maxSteps: 20, maxSpendUsd: 0.5 };
    render(<ChatConnectionCard hostname="127.0.0.1" />);
    await screen.findByRole('radio', { name: /Claude Sonnet 5.5/ });
    fireEvent.click(screen.getByRole('button', { name: 'Search all OpenRouter models' }));
    fireEvent.change(screen.getByLabelText('Search models'), { target: { value: 'qwen' } });
    fireEvent.click(await screen.findByRole('radio', { name: /Qwen 4 Coder/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await screen.findByText('Saved.');
    expect(puts[0]).toMatchObject({ model: 'qwen/qwen-4-coder' });
    const top = screen.getAllByRole('radiogroup')[0] as HTMLElement;
    const saved = within(top).getByRole('radio', { name: /Qwen 4 Coder/ }) as HTMLInputElement;
    expect(saved.checked).toBe(true);
    expect(within(top).getAllByRole('radio')).toHaveLength(4);
  });

  it('invalid limits show the server message', async () => {
    connection = { connected: true, last4: 'a91f', model: 'anthropic/claude-sonnet-5.5', maxSteps: 20, maxSpendUsd: 0.5 };
    configError = 'maxSteps must be a whole number from 1 to 50.';
    render(<ChatConnectionCard hostname="127.0.0.1" />);
    const steps = await screen.findByLabelText('Most steps per message') as HTMLInputElement;
    expect(steps.min).toBe('1');
    expect(steps.max).toBe('50');
    fireEvent.change(steps, { target: { value: '99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText(/maxSteps must be a whole number from 1 to 50/)).toBeTruthy();
    expect(puts[0]).toMatchObject({ maxSteps: 99 });
  });

  it('disables the key field on a non-loopback host, with the reason', async () => {
    render(<ChatConnectionCard hostname="192.168.1.20" />);
    const input = await waitFor(keyInput);
    expect(input.disabled).toBe(true);
    expect(screen.getByText(/only from this computer/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Test connection' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows a server 403 message instead of failing silently', async () => {
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === '/api/chat/connection' && init?.method === 'PUT') {
        return new Response(JSON.stringify({ error: 'The OpenRouter key can be saved or tested only from this computer.', code: 'LOOPBACK_ONLY' }), { status: 403 });
      }
      if (url === '/api/chat/connection') return new Response(JSON.stringify(connection), { status: 200 });
      return new Response('{}', { status: 404 });
    });
    render(<ChatConnectionCard hostname="localhost" />);
    fireEvent.change(await waitFor(keyInput), { target: { value: KEY } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/can be saved or tested only from this computer/)).toBeTruthy();
    expect(screen.queryByText('Connected')).toBeNull();
  });
});
