import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startDashboardServer, type DashboardServer } from '../../src/dashboard/server.js';
import { loadConfig } from '../../src/config.js';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { DashboardActions } from '../../src/dashboard/actions.js';

let dir: string;
const running: DashboardServer[] = [];
const TOKEN = 'tok';
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'note-route-')); });
afterEach(async () => {
  await Promise.all(running.splice(0).map((s) => s.close()));
  fs.rmSync(dir, { recursive: true, force: true });
});

const seedStore = (): Store => new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date() });
const seedPerson = (): string => seedStore().upsertPerson({
  profileSlug: 'dana', name: 'Dana', headline: 'Engineer', company: 'Acme',
  profileUrl: 'https://www.linkedin.com/in/dana', degree: 1,
}).id;

const start = async (actions?: DashboardActions): Promise<DashboardServer> => {
  const s = await startDashboardServer({
    config: { ...loadConfig({}), dataDir: dir, jobhuntDir: dir, requireHumanizer: false, statePath: path.join(dir, 'state.json'), dbPath: path.join(dir, 'state.db') },
    token: TOKEN, port: 0, actions,
  });
  running.push(s);
  return s;
};
const post = (s: DashboardServer, p: string, body: unknown = {}, headers: Record<string, string> = {}) =>
  fetch(`http://127.0.0.1:${s.port}${p}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${s.port}`, 'x-dashboard-token': TOKEN, ...headers },
    body: JSON.stringify(body),
  });
const savedNote = (id: string): string | undefined => seedStore().raw().people.find((p) => p.id === id)?.notes;

describe('POST /api/person/:id/note', () => {
  it('saves the note and returns it', async () => {
    const id = seedPerson();
    const s = await start();
    const r = await post(s, `/api/person/${id}/note`, { note: 'Met at the Edmonton meetup' });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ personId: id, notes: 'Met at the Edmonton meetup' });
    expect(savedNote(id)).toBe('Met at the Edmonton meetup');
  });

  it('404 for an unknown person', async () => {
    const s = await start();
    const r = await post(s, '/api/person/nobody/note', { note: 'hi' });
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ error: 'no such person' });
  });

  it('400 for a non-string or a 2001-character note', async () => {
    const id = seedPerson();
    const s = await start();
    for (const note of [42, null, ['a'], { a: 1 }, undefined, 'x'.repeat(2001)]) {
      const r = await post(s, `/api/person/${id}/note`, { note });
      expect([typeof note, r.status]).toEqual([typeof note, 400]);
      expect((await r.json()).code).toBe('INVALID_INPUT');
    }
    expect((await post(s, `/api/person/${id}/note`, 'text')).status).toBe(400);
    expect(savedNote(id)).toBeFalsy();
    expect((await post(s, `/api/person/${id}/note`, { note: 'x'.repeat(2000) })).status).toBe(200);
  });

  it('works without actions', async () => {
    const id = seedPerson();
    const s = await start(undefined);
    const r = await post(s, `/api/person/${id}/note`, { note: 'standalone' });
    expect(r.status).toBe(200);
    expect(savedNote(id)).toBe('standalone');
  });

  it('empty string clears the note', async () => {
    const id = seedPerson();
    const s = await start();
    await post(s, `/api/person/${id}/note`, { note: 'something' });
    const r = await post(s, `/api/person/${id}/note`, { note: '' });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ personId: id, notes: '' });
    expect(savedNote(id)).toBe('');
  });

  it('keeps the token and same-origin rules, and refuses GET', async () => {
    const id = seedPerson();
    const s = await start();
    const route = `/api/person/${id}/note`;
    expect((await post(s, route, { note: 'a' }, { 'x-dashboard-token': 'wrong' })).status).toBe(401);
    expect((await post(s, route, { note: 'a' }, { origin: 'http://evil.example' })).status).toBe(403);
    const get = await fetch(`http://127.0.0.1:${s.port}${route}`, { headers: { 'x-dashboard-token': TOKEN } });
    expect(get.status).toBe(405);
    expect(savedNote(id)).toBeFalsy();
  });

  it('does not touch the action routes when actions are present', async () => {
    const id = seedPerson();
    const checkReplies = vi.fn(async () => ({ newReply: false, messageCount: 0 }));
    const actions = { readAndDraft: vi.fn(), checkDraft: vi.fn(), review: vi.fn(), send: vi.fn(), checkReplies, checkAccepted: vi.fn(), checkInbox: vi.fn(), variantDraft: vi.fn() } as unknown as DashboardActions;
    const s = await start(actions);
    expect((await post(s, `/api/person/${id}/note`, { note: 'ok' })).status).toBe(200);
    expect(checkReplies).not.toHaveBeenCalled();
    expect((await post(s, `/api/person/${id}/check-replies`)).status).toBe(200);
    expect(checkReplies).toHaveBeenCalledWith(id);
  });
});
