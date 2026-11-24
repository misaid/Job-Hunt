import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { BrowserMutex } from '../../src/runtime/browser-mutex.js';
import { createDashboardActions, textHash } from '../../src/dashboard/actions-impl.js';
import { startDashboardServer, type DashboardServer } from '../../src/dashboard/server.js';
import { loadConfig } from '../../src/config.js';
import type { ClaudeRunner } from '../../src/agent/claude-draft.js';
import { withFullThreadRead } from '../helpers/thread-fakes.js';
import type { ThreadMessage } from '../../src/types.js';

// No live LinkedIn, no real Claude: a recording browser and a canned runner behind the real HTTP server.
const TOKEN = 'e2e-token';
let dir: string;
let deps: Deps;
let clock: Date;
let personId: string;
let sends: Array<{ slug: string; text: string; name: string }>;
let reads: string[];
let server: DashboardServer;

const thread: ThreadMessage[] = [{ direction: 'out', text: 'Hi Dana' }, { direction: 'in', text: 'Interested, tell me more' }];
const runner: ClaudeRunner = async () => JSON.stringify({ draft: 'Thanks Dana, happy to share more.', sentiment: 'neutral' });

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-e2e-'));
  clock = new Date('2026-10-19T12:00:00Z');
  sends = [];
  reads = [];
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
  const browser = withFullThreadRead({
    readThread: async (slug: string) => { reads.push(slug); return thread; },
    sendMessage: async (slug: string, text: string, name: string) => { sends.push({ slug, text, name }); return { status: 'sent' as const }; },
  });
  deps = { store, browser: browser as never, config: { dataDir: dir, jobhuntDir: dir, requireHumanizer: false } as never, now: () => clock, sleep: async () => undefined, random: () => 0.5 };
  const campaign = store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
  const person = store.upsertPerson({
    profileSlug: 'dana', name: 'Dana Reed', headline: 'Engineer', company: 'Acme',
    profileUrl: 'https://www.linkedin.com/in/dana/', degree: 1,
  });
  personId = person.id;
  store.setPersonRelationship(person.id, 'connected', 1);
  store.upsertTarget(campaign.id, person.id, 70, {
    functionRelevance: 40, persona: 18, personaKind: 'peer', degreeBonus: 8, mutualBonus: 4, unknownTitlePenalty: 0, total: 70,
  });
  store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, text: 'Hi Dana' });
  const actions = createDashboardActions(deps, { runClaude: (p, o) => runner(p, o), mutex: new BrowserMutex() });
  server = await startDashboardServer({
    config: { ...loadConfig({}), dataDir: dir, jobhuntDir: dir, requireHumanizer: false, statePath: path.join(dir, 'state.json'), dbPath: path.join(dir, 'state.db') },
    token: TOKEN, port: 0, now: () => clock, actions,
  });
});
afterEach(async () => {
  await server?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const post = (p: string, body: unknown, opts: { token?: string | null; origin?: string } = {}) => {
  const token = opts.token === undefined ? TOKEN : opts.token;
  const origin = opts.origin ?? `http://127.0.0.1:${server.port}`;
  return fetch(`http://127.0.0.1:${server.port}${p}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, ...(token ? { cookie: `lmcp_dashboard=${token}`, 'x-dashboard-token': token } : {}) },
    body: JSON.stringify(body),
  });
};
const postT = (p: string, body: unknown, opts: { origin?: string } = {}) => post(p, body, opts);

describe('dashboard send flow end to end', () => {
  it('read-and-draft, edit, check, review, send: one send of the reviewed text', async () => {
    const drafted = await (await postT(`/api/person/${personId}/read-and-draft`, {})).json();
    expect(drafted.draft).toBe('Thanks Dana, happy to share more.');
    expect(drafted.check).toMatchObject({ ok: true, problems: [] });
    expect(drafted.messages.some((m: { direction: string }) => m.direction === 'in')).toBe(true);
    expect(drafted).not.toHaveProperty('approvalId');
    expect(drafted).not.toHaveProperty('textHash');
    expect(deps.store.listApprovals()).toEqual([]); // reading and drafting never creates an approval
    expect(reads).toEqual(['dana']);

    const edited = 'Thanks Dana, glad you replied. Happy to share more on Thursday.';
    const check = await postT(`/api/person/${personId}/draft-check`, { text: edited });
    expect(check.status).toBe(200);
    expect((await check.json()).problems).toEqual([]);

    const review = await (await postT(`/api/person/${personId}/review`, { text: edited })).json();
    expect(review.textHash).toBe(textHash(edited));
    expect(deps.store.listApprovals().map((a) => a.id)).toEqual([review.approvalId]);
    expect(sends).toEqual([]);

    const sent = await postT(`/api/approval/${review.approvalId}/send`, { personId, textHash: review.textHash });
    const sentBody = await sent.json();
    expect(sent.status, JSON.stringify(sentBody)).toBe(200);
    expect(sentBody.status).toBe('sent');
    expect(sends).toEqual([{ slug: 'dana', text: edited, name: 'Dana Reed' }]);
  });

  it('text with [x] is flagged by draft-check, refused by review, and never reaches the browser', async () => {
    const text = 'Thanks Dana, see [x] for details';
    const check = await (await postT(`/api/person/${personId}/draft-check`, { text })).json();
    expect(check.problems.map((p: { code: string }) => p.code)).toContain('FORBIDDEN_CHARACTERS');
    const review = await postT(`/api/person/${personId}/review`, { text });
    expect(review.status).toBeGreaterThanOrEqual(400);
    expect((await review.json()).code).toBe('FORBIDDEN_CHARACTERS');
    expect(deps.store.listApprovals().filter((a) => a.payload.text === text)).toEqual([]);
    expect(sends).toEqual([]);
  });

  it('a stale hash is refused with REVIEW_STALE and the browser is never called', async () => {
    const review = await (await postT(`/api/person/${personId}/review`, { text: 'Hello Dana' })).json();
    const res = await postT(`/api/approval/${review.approvalId}/send`, { personId, textHash: textHash('Hello Dana!') });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('REVIEW_STALE');
    expect(sends).toEqual([]);
  });

  it('a foreign Origin gets 403 and a missing token gets 401 on the send route', async () => {
    const review = await (await postT(`/api/person/${personId}/review`, { text: 'Hello Dana' })).json();
    const body = { personId, textHash: review.textHash };
    const route = `/api/approval/${review.approvalId}/send`;
    expect((await postT(route, body, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await post(route, body, { token: null })).status).toBe(401);
    expect(sends).toEqual([]);
  });
});
