import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startDashboardServer, type DashboardServer } from '../../src/dashboard/server.js';
import { loadConfig } from '../../src/config.js';
import { MAX_PROMPT_CHARS, PROMPT_IDS, PROMPTS } from '../../src/prompts/defaults.js';
import { loadPrompts } from '../../src/prompts/store.js';
import type { PromptsPayload, PromptInfo } from '../../src/shared/api-contract.js';

let dir: string;
const running: DashboardServer[] = [];
const TOKEN = 'tok';
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prompts-route-')); });
afterEach(async () => {
  await Promise.all(running.splice(0).map((s) => s.close()));
  fs.rmSync(dir, { recursive: true, force: true });
});

const start = async (): Promise<DashboardServer> => {
  const s = await startDashboardServer({
    config: { ...loadConfig({}), dataDir: dir, jobhuntDir: dir, requireHumanizer: false, statePath: path.join(dir, 'state.json'), dbPath: path.join(dir, 'state.db') },
    token: TOKEN, port: 0, actions: undefined,
  });
  running.push(s);
  return s;
};
const call = (s: DashboardServer, method: string, p: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(`http://127.0.0.1:${s.port}${p}`, {
    method,
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${s.port}`, 'x-dashboard-token': TOKEN, ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const list = async (s: DashboardServer): Promise<PromptsPayload> => (await call(s, 'GET', '/api/prompts')).json() as Promise<PromptsPayload>;
const one = async (s: DashboardServer, id: string): Promise<PromptInfo> => (await list(s)).prompts.find((p) => p.id === id) as PromptInfo;

describe('prompts API', () => {
  it('lists the six prompts in order, all at their defaults, with the locked description and the limit', async () => {
    const s = await start();
    const payload = await list(s);
    expect(payload.prompts.map((p) => p.id)).toEqual([...PROMPT_IDS]);
    expect(payload.maxChars).toBe(MAX_PROMPT_CHARS);
    for (const p of payload.prompts) {
      expect(p.customized).toBe(false);
      expect(p.text).toBe(PROMPTS[p.id as keyof typeof PROMPTS].defaultText);
      expect(p.defaultText).toBe(p.text);
      expect(p.locked.length).toBeGreaterThan(0);
      expect(p.title.length).toBeGreaterThan(0);
    }
  });

  it('PUT saves an edit that the next read and the next draft see', async () => {
    const s = await start();
    const r = await call(s, 'PUT', '/api/prompts/style', { text: '  Under 300 characters.  ' });
    expect(r.status).toBe(200);
    const body = (await r.json()) as { prompt: PromptInfo };
    expect(body.prompt).toMatchObject({ id: 'style', text: 'Under 300 characters.', customized: true });
    expect(await one(s, 'style')).toMatchObject({ text: 'Under 300 characters.', customized: true, defaultText: PROMPTS.style.defaultText });
    expect(fs.existsSync(path.join(dir, 'prompts.json'))).toBe(true);
    expect(loadPrompts(dir).style).toBe('Under 300 characters.');
  });

  it('PUT rejects blank, over-long and non-string text with 400 and saves nothing', async () => {
    const s = await start();
    for (const text of ['   ', '', 'x'.repeat(MAX_PROMPT_CHARS + 1), 5, null, undefined]) {
      const r = await call(s, 'PUT', '/api/prompts/reply', { text });
      expect([String(text).slice(0, 8), r.status]).toEqual([String(text).slice(0, 8), 400]);
      expect(((await r.json()) as { code: string }).code).toBe('INVALID_INPUT');
    }
    expect((await call(s, 'PUT', '/api/prompts/reply', 'plain')).status).toBe(400);
    expect(fs.existsSync(path.join(dir, 'prompts.json'))).toBe(false);
  });

  it('PUT of the default text is a reset: not customized, nothing stored', async () => {
    const s = await start();
    await call(s, 'PUT', '/api/prompts/follow_up', { text: 'Custom.' });
    const r = await call(s, 'PUT', '/api/prompts/follow_up', { text: PROMPTS.follow_up.defaultText });
    expect(((await r.json()) as { prompt: PromptInfo }).prompt.customized).toBe(false);
    expect((await one(s, 'follow_up')).customized).toBe(false);
  });

  it('DELETE resets one prompt, leaves the others, and is fine to repeat', async () => {
    const s = await start();
    await call(s, 'PUT', '/api/prompts/style', { text: 'A.' });
    await call(s, 'PUT', '/api/prompts/reply', { text: 'B.' });
    const r = await call(s, 'DELETE', '/api/prompts/style');
    expect(r.status).toBe(200);
    expect(((await r.json()) as { prompt: PromptInfo }).prompt).toMatchObject({ id: 'style', customized: false, text: PROMPTS.style.defaultText });
    expect((await one(s, 'reply')).text).toBe('B.');
    expect((await call(s, 'DELETE', '/api/prompts/style')).status).toBe(200);
  });

  it('404 for an unknown id on PUT and DELETE, including prototype-looking ids', async () => {
    const s = await start();
    for (const id of ['nope', '__proto__', 'constructor']) {
      const put = await call(s, 'PUT', `/api/prompts/${id}`, { text: 'x' });
      expect([id, put.status]).toEqual([id, 404]);
      expect(((await put.json()) as { code: string }).code).toBe('NOT_FOUND');
      expect([id, (await call(s, 'DELETE', `/api/prompts/${id}`)).status]).toEqual([id, 404]);
    }
  });

  it('keeps the token and same-origin rules, and refuses other methods', async () => {
    const s = await start();
    expect((await call(s, 'PUT', '/api/prompts/style', { text: 'a' }, { 'x-dashboard-token': 'wrong' })).status).toBe(401);
    expect((await call(s, 'PUT', '/api/prompts/style', { text: 'a' }, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await call(s, 'DELETE', '/api/prompts/style', undefined, { 'x-dashboard-token': 'wrong' })).status).toBe(401);
    expect((await call(s, 'POST', '/api/prompts/style', { text: 'a' })).status).toBe(405);
    expect((await call(s, 'PUT', '/api/prompts', { text: 'a' })).status).toBe(405);
    expect(fs.existsSync(path.join(dir, 'prompts.json'))).toBe(false);
  });
});
