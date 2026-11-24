import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import {
  cancelApproval, listApprovals, prepareConnectionRequests, prepareFollowUp, prepareMessage, sendMessage,
} from '../../src/tools/actions.js';
import { checkInbox, checkReplies, checkRepliesSchema } from '../../src/tools/discovery.js';
import type { InboxRow } from '../../src/browser/parsers.js';
import { getMyProfile, saveMyProfile } from '../../src/tools/profile.js';
import { AppError } from '../../src/errors.js';
import { sendGuardedDeps } from '../../src/scheduler/runner.js';
import type { Campaign, Person, ThreadMessage } from '../../src/types.js';
import { messageId } from '../../src/domain/conversation.js';
import { withFullThreadRead } from '../helpers/thread-fakes.js';

let dir: string;
let deps: Deps;
let clock: Date;
let reads: string[];
let inboxRows: InboxRow[];
let inboxReads: number;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  clock = new Date('2026-10-19T12:00:00Z');
  reads = [];
  inboxRows = [];
  inboxReads = 0;
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
  deps = {
    store,
    browser: withFullThreadRead({
      readThread: async (slug: string) => {
        reads.push(slug);
        return [
          { direction: 'out', text: 'Hi Dana' },
          { direction: 'in', text: 'Interested — tell me more' },
        ] as ThreadMessage[];
      },
      readInboxList: async () => { inboxReads += 1; return inboxRows; },
      sendMessage: async () => ({ status: 'sent' }),
    }) as never,
    config: { dataDir: dir, requireHumanizer: false } as never,
    now: () => clock,
    sleep: async () => undefined,
    random: () => 0.5,
  };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function seed(opts: { connected?: boolean; slug?: string } = {}) {
  const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
  const person = deps.store.upsertPerson({
    profileSlug: opts.slug ?? 'dana', name: 'Dana Reed', headline: 'Engineer', company: 'Acme',
    profileUrl: `https://www.linkedin.com/in/${opts.slug ?? 'dana'}/`, degree: opts.connected ? 1 : 2,
  });
  if (opts.connected) deps.store.setPersonRelationship(person.id, 'connected', 1);
  deps.store.upsertTarget(campaign.id, person.id, 70, {
    functionRelevance: 40, persona: 18, personaKind: 'peer', degreeBonus: 8, mutualBonus: 4, unknownTitlePenalty: 0, total: 70,
  });
  return { campaign, person };
}

describe('candidate profile tools', () => {
  it('saves and reads a trimmed profile', async () => {
    expect(await getMyProfile(deps, {})).toEqual({ profile: null });
    const saved = await saveMyProfile(deps, {
      headline: ' Staff Engineer ', summary: ' Builds platforms. ',
      skills: ['TypeScript', 'TypeScript', ' Go '], targetRoles: ['Staff Engineer'],
      proofPoints: ['Cut p95 by 40%'], location: 'Vancouver',
    });
    expect(saved.profile.headline).toBe('Staff Engineer');
    expect(saved.profile.skills).toEqual(['TypeScript', 'Go']);
    expect((await getMyProfile(deps, {})).profile?.location).toBe('Vancouver');
  });
});

describe('checkReplies', () => {
  it('reads one person and returns inbound messages after the last outbound one', async () => {
    const { campaign, person } = seed({ connected: true });
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, text: 'Hi Dana' });
    const before = deps.store.raw().interactions.length;

    const result = await checkReplies(deps, { personId: person.id });
    expect(result.checked).toBe(1);
    expect(result.threads[0]).toMatchObject({
      personId: person.id,
      campaignId: campaign.id,
      needsReply: true,
      newReplies: [{ direction: 'in', text: 'Interested — tell me more' }],
    });
    expect(reads).toEqual(['dana']);
    // The only new interaction is the reply it logged.
    expect(deps.store.raw().interactions.slice(before).map((i) => i.type)).toEqual(['reply_logged']);
  });

  it('logs the reply once, however often the same thread is read, and logs a newer message again', async () => {
    const { campaign, person } = seed({ connected: true });
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, text: 'Hi Dana' });
    const first = await checkReplies(deps, { personId: person.id });
    const again = await checkReplies(deps, { personId: person.id });
    expect((first.threads[0] as { replyLogged: boolean }).replyLogged).toBe(true);
    expect((again.threads[0] as { replyLogged: boolean }).replyLogged).toBe(false);
    const logged = () => deps.store.listInteractions({ personId: person.id, type: 'reply_logged' });
    expect(logged()).toHaveLength(1);
    expect(logged()[0]).toMatchObject({ campaignId: campaign.id, outcome: 'ok' });
    expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('replied');

    (deps.browser as unknown as { readThread: () => Promise<unknown> }).readThread = async () => [
      { direction: 'out', text: 'Hi Dana' }, { direction: 'in', text: 'Interested — tell me more' },
      { direction: 'out', text: 'Sure' }, { direction: 'in', text: 'Thanks, Friday works' },
    ];
    await checkReplies(deps, { personId: person.id });
    await checkReplies(deps, { personId: person.id });
    expect(logged()).toHaveLength(2);
  });

  it('logs nothing when there is no inbound message after the last outbound one', async () => {
    const { campaign, person } = seed({ connected: true });
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id });
    (deps.browser as unknown as { readThread: () => Promise<unknown> }).readThread = async () => [{ direction: 'out', text: 'Hi Dana' }];
    const result = await checkReplies(deps, { personId: person.id });
    expect((result.threads[0] as { replyLogged: boolean }).replyLogged).toBe(false);
    expect(deps.store.listInteractions({ type: 'reply_logged' })).toHaveLength(0);
  });

  it('saves the whole thread for that one person so the dashboard can show it', async () => {
    const { campaign, person } = seed({ connected: true });
    const other = seed({ connected: true, slug: 'bo' });
    const sent = deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, text: 'Hi Dana' });
    await checkReplies(deps, { personId: person.id });
    // The saved thread is the merged conversation mirror: the same messages, now with ids, and the app's send linked to its message.
    expect(deps.store.getPerson(person.id).thread).toEqual({
      readAt: '2026-10-19T12:00:00.000Z',
      messages: [
        { direction: 'out', text: 'Hi Dana', id: messageId('out', 'Hi Dana', 0), source: 'app', interactionId: sent.id },
        { direction: 'in', text: 'Interested — tell me more', id: messageId('in', 'Interested — tell me more', 0) },
      ],
    });
    expect(deps.store.getPerson(other.person.id).thread).toBeUndefined();
  });

  it('saves nothing when the thread could not be read', async () => {
    const { campaign, person } = seed({ connected: true });
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id });
    (deps.browser as unknown as { readThread: () => Promise<unknown> }).readThread = async () => { throw new AppError('SELECTOR_FAILED', 'unreadable', 'x'); };
    await checkReplies(deps, { personId: person.id });
    expect(deps.store.getPerson(person.id).thread).toBeUndefined();
  });

  it('opens only the requested thread even when other connected people were messaged', async () => {
    const first = seed({ connected: true });
    const second = seed({ connected: true, slug: 'bo' });
    deps.store.appendInteraction({ type: 'message_sent', personId: first.person.id, campaignId: first.campaign.id });
    deps.store.appendInteraction({ type: 'message_sent', personId: second.person.id, campaignId: second.campaign.id });
    await checkReplies(deps, { personId: second.person.id });
    expect(reads).toEqual(['bo']);
  });

  it('refuses to run without a person, so it can never read threads in bulk', async () => {
    seed({ connected: true });
    await expect(checkReplies(deps, {} as never)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(reads).toEqual([]);
    expect(checkRepliesSchema.safeParse({}).success).toBe(false);
    expect(checkRepliesSchema.safeParse({ personId: 'per_1' }).success).toBe(true);
  });

  it('refuses a person who is not a connection, without opening anything', async () => {
    const { person } = seed({ connected: false });
    await expect(checkReplies(deps, { personId: person.id })).rejects.toMatchObject({ code: 'NOT_CONNECTED' });
    expect(reads).toEqual([]);
  });

  it('reports an unreadable thread as a failure for that person', async () => {
    const { campaign, person } = seed({ connected: true });
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id });
    (deps.browser as unknown as { readThread: (slug: string) => Promise<unknown> }).readThread = async () => {
      throw new AppError('SELECTOR_FAILED', 'thread unreadable', 'Open it manually.');
    };
    const result = await checkReplies(deps, { personId: person.id });
    expect(result.threads).toHaveLength(0);
    expect(result.failed).toEqual([expect.objectContaining({ personId: person.id, code: 'SELECTOR_FAILED' })]);
  });
});

describe('checkInbox', () => {
  it('fails loudly when the list comes back empty instead of reporting nothing new', async () => {
    seed({ connected: true });
    inboxRows = [];
    await expect(checkInbox(deps, {})).rejects.toMatchObject({ code: 'SELECTOR_FAILED' });
    expect(deps.store.raw().interactions.some((i) => i.type === 'reply_detected')).toBe(false);
  });

  const row = (name: string, snippet: string, over: Partial<InboxRow> = {}): InboxRow => ({ name, snippet, direction: 'in', dateLabel: 'Oct 20', group: false, ...over });

  it('records a reply for the matching person without opening any thread', async () => {
    const { campaign, person } = seed({ connected: true });
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, text: 'Hi Dana' });
    inboxRows = [row('Dana R.', 'Happy to chat'), row('Stranger S.', 'private words')];

    const result = await checkInbox(deps, {});
    expect(result.newReplies).toEqual([{ personId: person.id, name: 'Dana Reed', snippet: 'Happy to chat', dateLabel: 'Oct 20' }]);
    expect(reads).toEqual([]);
    expect(deps.store.lastInteractionFor(person.id, ['reply_detected'])).toMatchObject({ text: 'Happy to chat', dateLabel: 'Oct 20', campaignId: campaign.id });
  });

  it('never returns or stores anyone it did not match', async () => {
    const { campaign, person } = seed({ connected: true });
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id });
    inboxRows = [row('Dana R.', 'hi'), row('Stranger S.', 'private words'), row('Other O.', 'more private words')];
    const result = await checkInbox(deps, {});
    const everything = JSON.stringify([result, deps.store.raw()]);
    expect(everything).not.toContain('private words');
    expect(everything).not.toContain('Stranger');
    expect(result.checked).toBe(3);
  });

  it('does not record the same reply on a second run', async () => {
    const { campaign, person } = seed({ connected: true });
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id });
    inboxRows = [row('Dana R.', 'Happy to chat')];
    await checkInbox(deps, {});
    const second = await checkInbox(deps, {});
    expect(second.newReplies).toEqual([]);
    expect(deps.store.raw().interactions.filter((i) => i.type === 'reply_detected')).toHaveLength(1);
  });

  it('reports ambiguous names without recording anything', async () => {
    const first = seed({ connected: true });
    deps.store.appendInteraction({ type: 'message_sent', personId: first.person.id, campaignId: first.campaign.id });
    const rios = deps.store.upsertPerson({ profileSlug: 'rios', name: 'Dana Rios', headline: '', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/rios/', degree: 1 });
    deps.store.setPersonRelationship(rios.id, 'connected', 1);
    deps.store.appendInteraction({ type: 'message_sent', personId: rios.id, campaignId: first.campaign.id });
    inboxRows = [row('Dana R.', 'hi')];
    const result = await checkInbox(deps, {});
    expect(result).toMatchObject({ newReplies: [], ambiguous: 1 });
    expect(deps.store.raw().interactions.some((i) => i.type === 'reply_detected')).toBe(false);
  });
  describe('confirming unconfirmed sends', () => {
    const TEXT = 'Hi Dana, I saw the platform work at Acme and would love to hear how the team approaches reliability.';
    const TEXT_2 = 'Hi Eli, I saw the data work at Acme and would love to hear how the team approaches testing it.';

    /** Runs the real send path with a browser that cannot confirm the message landed. */
    async function unconfirmedSend(campaign: Campaign, person: Person, text: string) {
      const prepared = await prepareMessage(deps, { personId: person.id, campaignId: campaign.id, text });
      const browser = deps.browser as unknown as { sendMessage: () => Promise<{ status: string }> };
      const original = browser.sendMessage;
      browser.sendMessage = async () => ({ status: 'ambiguous' });
      try {
        await expect(sendMessage(deps, { approvalId: prepared.approvalId })).rejects.toMatchObject({ code: 'AMBIGUOUS_WRITE' });
      } finally {
        browser.sendMessage = original;
      }
      clock = new Date(clock.getTime() + 60 * 60_000);
      return prepared.approvalId;
    }
    const sendRows = (person: Person) => deps.store.listInteractions({ personId: person.id, type: 'message_sent' });

    it('confirms an unconfirmed send that the inbox shows, and fixes the target', async () => {
      const { campaign, person } = seed({ connected: true });
      const approvalId = await unconfirmedSend(campaign, person, TEXT);
      expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('unknown');
      inboxRows = [row('Dana R.', TEXT, { direction: 'out' })];

      const result = await checkInbox(deps, {});

      expect(result.confirmedSends).toEqual([{ personId: person.id, name: 'Dana Reed' }]);
      expect(result.stillUnconfirmed).toEqual([]);
      const sends = sendRows(person);
      expect(sends).toHaveLength(1);
      expect(sends[0]).toMatchObject({ outcome: 'ok', text: TEXT, approvalId });
      expect(sends[0]?.error).toBeUndefined();
      expect(deps.store.getApproval(approvalId).settledAs).toBe('sent');
      expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('messaged');
      expect(reads).toEqual([]);
      const log = fs.readFileSync(path.join(dir, 'logs', 'actions.jsonl'), 'utf8');
      expect(log).toContain('confirmed unconfirmed send from the inbox');
    });

    it('leaves an unconfirmed send alone when the inbox does not show it', async () => {
      const { campaign, person } = seed({ connected: true });
      const approvalId = await unconfirmedSend(campaign, person, TEXT);
      inboxRows = [row('Dana R.', 'Something else entirely', { direction: 'out' })];

      const result = await checkInbox(deps, {});

      expect(result.confirmedSends).toEqual([]);
      expect(result.stillUnconfirmed).toEqual([{ personId: person.id, name: 'Dana Reed' }]);
      expect(sendRows(person)[0]).toMatchObject({ outcome: 'error' });
      expect(deps.store.getApproval(approvalId).settledAs).toBe('unconfirmed');
      expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('unknown');
    });

    it('confirms once: a second run changes nothing', async () => {
      const { campaign, person } = seed({ connected: true });
      await unconfirmedSend(campaign, person, TEXT);
      inboxRows = [row('Dana R.', TEXT, { direction: 'out' })];
      await checkInbox(deps, {});
      const after = JSON.stringify(deps.store.raw());

      const second = await checkInbox(deps, {});

      expect(second.confirmedSends).toEqual([]);
      expect(second.stillUnconfirmed).toEqual([]);
      expect(JSON.stringify(deps.store.raw())).toBe(after);
      expect(deps.store.raw().interactions.filter((i) => i.type === 'note' && i.text?.startsWith('Confirmed from the inbox'))).toHaveLength(1);
    });

    it('leaves a target that is not unknown, and a missing target, alone without an error', async () => {
      const { campaign, person } = seed({ connected: true });
      await unconfirmedSend(campaign, person, TEXT);
      deps.store.updateTargetStatus(campaign.id, person.id, 'replied');
      inboxRows = [row('Dana R.', TEXT, { direction: 'out' })];
      const first = await checkInbox(deps, {});
      expect(first.confirmedSends).toEqual([{ personId: person.id, name: 'Dana Reed' }]);
      expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('replied');

      const eli = deps.store.upsertPerson({ profileSlug: 'eli', name: 'Eli Ford', headline: 'Engineer', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/eli/', degree: 1 });
      deps.store.setPersonRelationship(eli.id, 'connected', 1);
      deps.store.upsertTarget(campaign.id, eli.id, 60, {
        functionRelevance: 40, persona: 18, personaKind: 'peer', degreeBonus: 8, mutualBonus: 4, unknownTitlePenalty: 0, total: 70,
      });
      await unconfirmedSend(campaign, eli, TEXT_2);
      deps.store.update((doc) => { doc.targets = doc.targets.filter((t) => t.personId !== eli.id); });
      inboxRows = [row('Eli F.', TEXT_2, { direction: 'out' })];
      const second = await checkInbox(deps, {});
      expect(second.confirmedSends).toEqual([{ personId: eli.id, name: 'Eli Ford' }]);
      expect(deps.store.getTarget(campaign.id, eli.id)).toBeUndefined();
      expect(sendRows(eli)[0]).toMatchObject({ outcome: 'ok' });
    });

    it('still records replies in the same run', async () => {
      const { campaign, person } = seed({ connected: true });
      await unconfirmedSend(campaign, person, TEXT);
      const eli = deps.store.upsertPerson({ profileSlug: 'eli', name: 'Eli Ford', headline: 'Engineer', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/eli/', degree: 1 });
      deps.store.setPersonRelationship(eli.id, 'connected', 1);
      deps.store.appendInteraction({ type: 'message_sent', personId: eli.id, campaignId: campaign.id, text: 'Hi Eli' });
      inboxRows = [row('Dana R.', TEXT, { direction: 'out' }), row('Eli F.', 'Sounds good')];

      const result = await checkInbox(deps, {});

      expect(result.confirmedSends).toEqual([{ personId: person.id, name: 'Dana Reed' }]);
      expect(result.newReplies).toEqual([{ personId: eli.id, name: 'Eli Ford', snippet: 'Sounds good', dateLabel: 'Oct 20' }]);
    });

    it('does not open any thread', async () => {
      const { campaign, person } = seed({ connected: true });
      await unconfirmedSend(campaign, person, TEXT);
      inboxRows = [row('Dana R.', TEXT, { direction: 'out' })];
      await checkInbox(deps, {});
      expect(reads).toEqual([]);
    });

    it('leaves a person unconfirmed when confirming fails, and carries on with the rest', async () => {
      const { campaign, person } = seed({ connected: true });
      await unconfirmedSend(campaign, person, TEXT);
      const eli = deps.store.upsertPerson({ profileSlug: 'eli', name: 'Eli Ford', headline: 'Engineer', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/eli/', degree: 1 });
      deps.store.setPersonRelationship(eli.id, 'connected', 1);
      deps.store.upsertTarget(campaign.id, eli.id, 60, {
        functionRelevance: 40, persona: 18, personaKind: 'peer', degreeBonus: 8, mutualBonus: 4, unknownTitlePenalty: 0, total: 70,
      });
      await unconfirmedSend(campaign, eli, TEXT_2);
      const danaSend = sendRows(person)[0]!;
      const real = deps.store.confirmUnconfirmedMessage.bind(deps.store);
      vi.spyOn(deps.store, 'confirmUnconfirmedMessage').mockImplementation((id: string) => {
        if (id === danaSend.id) throw new Error('disk full');
        return real(id);
      });
      inboxRows = [row('Dana R.', TEXT, { direction: 'out' }), row('Eli F.', TEXT_2, { direction: 'out' })];

      const result = await checkInbox(deps, {});

      expect(result.confirmedSends).toEqual([{ personId: eli.id, name: 'Eli Ford' }]);
      expect(result.stillUnconfirmed).toEqual([{ personId: person.id, name: 'Dana Reed' }]);
      expect(sendRows(person)[0]).toMatchObject({ outcome: 'error' });
      expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('unknown');
      expect(sendRows(eli)[0]).toMatchObject({ outcome: 'ok' });
      expect(deps.store.getTarget(campaign.id, eli.id)?.status).toBe('messaged');
    });

    it('a scheduled run leaves the send unconfirmed (the guarded store refuses) and still detects replies', async () => {
      const { campaign, person } = seed({ connected: true });
      await unconfirmedSend(campaign, person, TEXT);
      const eli = deps.store.upsertPerson({ profileSlug: 'eli', name: 'Eli Ford', headline: 'Engineer', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/eli/', degree: 1 });
      deps.store.setPersonRelationship(eli.id, 'connected', 1);
      deps.store.appendInteraction({ type: 'message_sent', personId: eli.id, campaignId: campaign.id, text: 'Hi Eli' });
      inboxRows = [row('Dana R.', TEXT, { direction: 'out' }), row('Eli F.', 'Sounds good')];

      const result = await checkInbox(sendGuardedDeps(deps), {});

      expect(result.confirmedSends).toEqual([]);
      expect(result.stillUnconfirmed).toEqual([{ personId: person.id, name: 'Dana Reed' }]);
      expect(result.newReplies).toHaveLength(1);
      expect(sendRows(person)[0]).toMatchObject({ outcome: 'error' });
      expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('unknown');
    });
  });
});

describe('follow-ups', () => {
  it('refuses when not due and prepares a marked follow-up when due', async () => {
    const { campaign, person } = seed({ connected: true });
    await expect(prepareFollowUp(deps, { personId: person.id, campaignId: campaign.id, text: 'Following up' }))
      .rejects.toMatchObject({ code: 'NOT_DUE' });

    deps.store.appendInteraction({
      type: 'message_sent', personId: person.id, campaignId: campaign.id,
      text: 'Hi', at: new Date('2026-10-01T12:00:00Z'),
    });
    const prepared = await prepareFollowUp(deps, { personId: person.id, campaignId: campaign.id, text: 'Following up' });
    expect(prepared.followUp.dueAt).toBe('2026-10-08T12:00:00.000Z');
    expect(deps.store.getApproval(prepared.approvalId).payload.stage).toBe('follow_up');

    await sendMessage(deps, { approvalId: prepared.approvalId });
    expect(deps.store.lastInteractionFor(person.id, ['message_sent'])?.stage).toBe('follow_up');
  });
});

describe('approval management', () => {
  it('lists derived statuses and cancels a pending approval', async () => {
    const { campaign, person } = seed({ connected: true });

    const approval = deps.store.createApproval({ kind: 'message', payload: { personId: person.id, profileSlug: person.profileSlug, campaignId: campaign.id, text: 'Hi' }, preview: 'Hi' });
    expect((await listApprovals(deps, {})).approvals[0]).toMatchObject({ id: approval.id, status: 'pending' });
    await cancelApproval(deps, { approvalId: approval.id });
    expect((await listApprovals(deps, { status: 'canceled' })).approvals[0]).toMatchObject({ id: approval.id });
    await expect(sendMessage(deps, { approvalId: approval.id })).rejects.toMatchObject({ code: 'APPROVAL_CANCELED' });
  });
});

describe('batch prepare', () => {
  it('returns one approval per success and a partial failure for a connected person', async () => {
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
    const people = ['a', 'b'].map((slug) => deps.store.upsertPerson({
      profileSlug: slug, name: slug, headline: '', company: 'Acme',
      profileUrl: `https://www.linkedin.com/in/${slug}/`, degree: 2,
    }));
    deps.store.setPersonRelationship(people[1]!.id, 'connected', 1);
    for (const person of people) {
      deps.store.upsertTarget(campaign.id, person.id, 10, {
        functionRelevance: 5, persona: 5, personaKind: 'peer', degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 10,
      });
    }
    const result = await prepareConnectionRequests(deps, {
      requests: [
        { personId: people[0]!.id, campaignId: campaign.id, note: 'Hi A' },
        { personId: people[1]!.id, campaignId: campaign.id, note: 'Hi B' },
      ],
    });
    expect(result.prepared).toHaveLength(1);
    expect(result.failed).toEqual([expect.objectContaining({ personId: people[1]!.id, code: 'ALREADY_CONNECTED' })]);
    expect(deps.store.listApprovals()).toHaveLength(1);
  });

  it('rejects an empty batch', async () => {
    await expect(prepareConnectionRequests(deps, { requests: [] })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });
});
