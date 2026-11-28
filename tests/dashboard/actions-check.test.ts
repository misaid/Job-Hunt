import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { BrowserMutex } from '../../src/runtime/browser-mutex.js';
import { createDashboardActions } from '../../src/dashboard/actions-impl.js';
import { AppError } from '../../src/errors.js';
import type { ThreadMessage } from '../../src/types.js';
import type { InboxRow } from '../../src/browser/parsers.js';
import { prepareMessage, sendMessage } from '../../src/tools/actions.js';
import { withFullThreadRead } from '../helpers/thread-fakes.js';
import { summarizeSync } from '../../src/web/lib/checks.js';
import { sendGuardedDeps } from '../../src/scheduler/runner.js';

let dir: string;
let deps: Deps;
let mutex: BrowserMutex;
let reads: string[];
let thread: ThreadMessage[];
let readError: Error | null;
let hold: Promise<void> | null;
let relationshipCalls: string[][];
let inboxRows: InboxRow[];
let labelsSeen: Array<string | null>;
let personId: string;
let campaignId: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  const clock = new Date('2026-10-19T12:00:00Z');
  reads = [];
  readError = null;
  hold = null;
  relationshipCalls = [];
  inboxRows = [];
  labelsSeen = [];
  thread = [{ direction: 'out', text: 'Hi Dana' }, { direction: 'in', text: 'Interested, tell me more' }];
  mutex = new BrowserMutex();
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
  deps = {
    store,
    browser: withFullThreadRead({
      readThread: async (slug: string) => {
        labelsSeen.push(mutex.current());
        reads.push(slug);
        if (hold) await hold;
        if (readError) throw readError;
        return thread;
      },
      checkRelationship: async (slugs: string[]) => {
        labelsSeen.push(mutex.current());
        relationshipCalls.push(slugs);
        return slugs.map((slug) => ({ slug, relationship: 'pending', degree: 2 }));
      },
      readInboxList: async () => {
        labelsSeen.push(mutex.current());
        return inboxRows;
      },
    }) as never,
    config: { dataDir: dir, jobhuntDir: dir, requireHumanizer: false } as never,
    now: () => clock,
    sleep: async () => undefined,
    random: () => 0.5,
  };
  const campaign = store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
  campaignId = campaign.id;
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
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const make = () => createDashboardActions(deps, { mutex });

/** `n` people with a requested invite, each a target of the campaign. */
function addPending(n: number): string[] {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const p = deps.store.upsertPerson({
      profileSlug: `pending-${i}`, name: `Pending ${i}`, headline: '', company: 'Acme',
      profileUrl: `https://www.linkedin.com/in/pending-${i}/`, degree: 2,
    });
    deps.store.upsertTarget(campaignId, p.id, 50, {
      functionRelevance: 30, persona: 10, personaKind: 'peer', degreeBonus: 6, mutualBonus: 4, unknownTitlePenalty: 0, total: 50,
    });
    deps.store.updateTargetStatus(campaignId, p.id, 'requested');
    ids.push(p.id);
  }
  return ids;
}

describe('checkReplies', () => {
  it('saves the thread and reports a new reply', async () => {
    const result = await make().checkReplies(personId);
    expect(result).toEqual({
      newReply: true, messageCount: 2,
      sync: { anchored: false, gap: false, newMessages: 2, externalSends: 0, confirmedSends: 0, removed: 0 },
    });
    expect(deps.store.getPerson(personId).thread).toMatchObject({ messages: thread });
    expect(deps.store.listInteractions({ personId, type: 'reply_logged' })).toHaveLength(1);
  });

  it('a second read of the same thread reports newReply false', async () => {
    const actions = make();
    expect(await actions.checkReplies(personId)).toMatchObject({ newReply: true, messageCount: 2 });
    expect(await actions.checkReplies(personId)).toMatchObject({ newReply: false, messageCount: 2, sync: { anchored: true, newMessages: 0 } });
    expect(deps.store.listInteractions({ personId, type: 'reply_logged' })).toHaveLength(1);
  });

  it('the real action result reads as a sync, not a failure, in the Sync with LinkedIn toast', async () => {
    const actions = make();
    expect(summarizeSync(await actions.checkReplies(personId))).toBe('Synced: 2 new messages');
    expect(summarizeSync(await actions.checkReplies(personId))).toBe('Already up to date');
  });

  it('passes a refused sync through, so the toast says it could not sync', async () => {
    deps = { ...deps, store: sendGuardedDeps(deps).store };
    const result = await make().checkReplies(personId);
    expect(result.sync).toMatchObject({ refused: true, externalSends: 0, confirmedSends: 0 });
    expect(summarizeSync(result)).toBe('Could not sync with LinkedIn');
  });

  it('refuses a person who is not connected before opening the browser', async () => {
    const p = deps.store.upsertPerson({ profileSlug: 'cy', name: 'Cy', headline: '', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/cy/', degree: 2 });
    await expect(make().checkReplies(p.id)).rejects.toMatchObject({ code: 'NOT_CONNECTED' });
    expect(reads).toEqual([]);
  });

  it("surfaces a read failure as an AppError with the failure's code", async () => {
    readError = new AppError('WRONG_RECIPIENT', 'wrong thread', 'x');
    const err = await make().checkReplies(personId).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ code: 'WRONG_RECIPIENT', message: 'wrong thread' });
  });

  it('a second checkReplies for the same person while one runs fails with IN_FLIGHT', async () => {
    let release!: () => void;
    hold = new Promise<void>((r) => { release = r; });
    const actions = make();
    const first = actions.checkReplies(personId);
    await expect(actions.checkReplies(personId)).rejects.toMatchObject({ code: 'IN_FLIGHT' });
    release();
    await first;
    expect(reads).toEqual(['dana']);
  });
});

describe('checkAccepted', () => {
  it('checks every pending target in one call and scopes a personId check', async () => {
    addPending(12);
    const all = await make().checkAccepted({});
    expect(relationshipCalls).toHaveLength(1);
    expect(relationshipCalls[0]).toHaveLength(12);
    expect(all).toEqual({ newlyConnected: 0, stillPending: 12, notChecked: 0 });

    relationshipCalls = [];
    const [one] = addPending(1);
    const single = await make().checkAccepted({ personId: one as string });
    expect(relationshipCalls).toEqual([['pending-0']]);
    expect(single).toEqual({ newlyConnected: 0, stillPending: 1, notChecked: 0 });
  });
});

describe('checkInbox', () => {
  it('returns the people with new replies', async () => {
    inboxRows = [
      { name: 'Dana R.', snippet: 'Happy to chat', direction: 'in', dateLabel: 'Oct 19', group: false },
      { name: 'Stranger S.', snippet: 'private words', direction: 'in', dateLabel: 'Oct 19', group: false },
    ];
    const result = await make().checkInbox();
    expect(result).toEqual({ checked: 2, newReplies: [{ personId, name: 'Dana Reed' }], ambiguous: 0, confirmedSends: [], stillUnconfirmed: [] });
  });
});

describe('checkInbox with an unconfirmed send', () => {
  it('passes the confirmed send through to the dashboard result', async () => {
    const text = 'Hi Dana, I saw the platform work at Acme and would love to hear how the team approaches reliability.';
    const prepared = await prepareMessage(deps, { personId, campaignId, text });
    const browser = deps.browser as unknown as { sendMessage: () => Promise<{ status: string }> };
    browser.sendMessage = async () => ({ status: 'ambiguous' });
    await expect(sendMessage(deps, { approvalId: prepared.approvalId })).rejects.toMatchObject({ code: 'AMBIGUOUS_WRITE' });
    inboxRows = [{ name: 'Dana R.', snippet: text, direction: 'out', dateLabel: 'Oct 19', group: false }];
    const result = await make().checkInbox();
    expect(result).toMatchObject({ newReplies: [], confirmedSends: [{ personId, name: 'Dana Reed' }], stillUnconfirmed: [] });
  });
});

describe('browser mutex', () => {
  it('all three run inside the browser mutex', async () => {
    addPending(1);
    inboxRows = [{ name: 'Dana R.', snippet: 'Hi', direction: 'in', dateLabel: 'Oct 19', group: false }];
    const actions = make();
    await actions.checkReplies(personId);
    await actions.checkAccepted({});
    await actions.checkInbox();
    expect(labelsSeen).toEqual(['checkReplies', 'checkAccepted', 'checkInbox']);
  });
});
