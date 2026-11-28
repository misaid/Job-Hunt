import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { prepareMessage, sendMessage } from '../../src/tools/actions.js';
import { checkReplies, inboundMessageKey } from '../../src/tools/discovery.js';
import { sendGuardedDeps } from '../../src/scheduler/runner.js';
import type { Campaign, Interaction, Person, ThreadMessage } from '../../src/types.js';

interface Read { messages: ThreadMessage[]; reachedTop: boolean }

let dir: string;
let deps: Deps;
let clock: Date;
let scrape: Read;
let readOpts: Array<unknown>;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  clock = new Date('2026-11-24T12:00:00Z');
  scrape = { messages: [], reachedTop: true };
  readOpts = [];
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
  deps = {
    store,
    browser: {
      readThreadFull: async (_slug: string, _name: string, opts?: unknown) => {
        readOpts.push(opts);
        return { messages: scrape.messages.map((m) => ({ ...m })), reachedTop: scrape.reachedTop };
      },
      sendMessage: async () => ({ status: 'sent' }),
    } as never,
    config: { dataDir: dir, requireHumanizer: false } as never,
    now: () => clock,
    sleep: async () => undefined,
    random: () => 0.5,
  };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function seed() {
  const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
  const person = deps.store.upsertPerson({
    profileSlug: 'dana', name: 'Dana Reed', headline: 'Engineer', company: 'Acme',
    profileUrl: 'https://www.linkedin.com/in/dana/', degree: 1,
  });
  deps.store.setPersonRelationship(person.id, 'connected', 1);
  deps.store.upsertTarget(campaign.id, person.id, 70, {
    functionRelevance: 40, persona: 18, personaKind: 'peer', degreeBonus: 8, mutualBonus: 4, unknownTitlePenalty: 0, total: 70,
  });
  return { campaign, person };
}

const TEXT = 'Hi Dana, I saw the platform work at Acme and would love to hear how the team approaches reliability.';
const sends = (person: Person): Interaction[] => deps.store.listInteractions({ personId: person.id, type: 'message_sent' });
const externals = (person: Person): Interaction[] => deps.store.listInteractions({ personId: person.id, type: 'message_external' });
const replies = (person: Person): Interaction[] => deps.store.listInteractions({ personId: person.id, type: 'reply_logged' });
const syncOf = (result: Awaited<ReturnType<typeof checkReplies>>) => (result.threads[0] as { sync?: Record<string, unknown> }).sync;

/** Runs the real send path with a browser that cannot confirm the message landed, so the send ends unconfirmed. */
async function unconfirmedSend(campaign: Campaign, person: Person, text: string, opts: { priorMirror?: boolean } = {}): Promise<string> {
  // A send can only be confirmed against a mirror that was read before it, so by default the conversation was synced just before sending.
  if (opts.priorMirror !== false && deps.store.getPerson(person.id).thread === undefined) deps.store.saveThread(person.id, [{ direction: 'in', text: 'Earlier hello' }]);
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

describe('check_replies syncs the conversation', () => {
  it('links the app send and records an outside text and an attachment-only message as message_external', async () => {
    const { campaign, person } = seed();
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, text: 'Hi Dana' });
    scrape = {
      reachedTop: true,
      messages: [
        { direction: 'out', text: 'Hi Dana' },
        { direction: 'in', text: 'Send me your resume' },
        { direction: 'out', text: 'Here it is, from my phone' },
        { direction: 'out', text: '', attachments: [{ name: 'resume.pdf' }] },
      ],
    };
    const sendsBefore = JSON.stringify(sends(person));

    const result = await checkReplies(deps, { personId: person.id });

    const mirror = deps.store.getPerson(person.id).thread!.messages;
    expect(mirror.map((m) => m.source)).toEqual(['app', undefined, 'linkedin', 'linkedin']);
    expect(mirror[0]!.interactionId).toBe(sends(person)[0]!.id);
    expect(externals(person).map((i) => i.text)).toEqual(['Here it is, from my phone', '[Attachment: resume.pdf]']);
    expect(externals(person).every((i) => i.outcome === 'ok')).toBe(true);
    expect(JSON.stringify(sends(person))).toBe(sendsBefore);
    expect(syncOf(result)).toEqual({ anchored: false, gap: false, newMessages: 4, externalSends: 2, confirmedSends: 0, removed: 0 });
    // The existing fields are unchanged, and the result carries the merged messages.
    expect((result.threads[0] as { messages: ThreadMessage[] }).messages.map((m) => m.text)).toEqual(['Hi Dana', 'Send me your resume', 'Here it is, from my phone', '']);
    expect(result.threads[0]).toMatchObject({ personId: person.id, needsReply: false, newReplies: [], replyLogged: false });
  });

  it('keeps an outside message that sits before the stored anchor', async () => {
    const { campaign, person } = seed();
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, text: 'Hi Dana' });
    deps.store.saveThread(person.id, [
      { direction: 'in', text: 'Earlier hello' },
      { direction: 'out', text: 'Hi Dana' },
      { direction: 'in', text: 'Thanks' },
    ]);
    scrape = {
      reachedTop: true,
      messages: [
        { direction: 'out', text: 'Sent from my phone' },
        { direction: 'in', text: 'Earlier hello' },
        { direction: 'out', text: 'Hi Dana' },
        { direction: 'in', text: 'Thanks' },
        { direction: 'in', text: 'Any update?' },
      ],
    };

    const result = await checkReplies(deps, { personId: person.id });

    const mirror = deps.store.getPerson(person.id).thread!.messages;
    expect(mirror.map((m) => m.text)).toEqual(['Sent from my phone', 'Earlier hello', 'Hi Dana', 'Thanks', 'Any update?']);
    expect(mirror[0]).toMatchObject({ direction: 'out', source: 'linkedin' });
    expect(externals(person).map((i) => i.text)).toEqual(['Sent from my phone']);
    // A full replacement is not an anchor merge: the pre-anchor message is a front insertion, not a tail-new message.
    expect(syncOf(result)).toMatchObject({ anchored: false, externalSends: 1 });
  });

  it('records nothing new on a second sync of the same conversation', async () => {
    const { campaign, person } = seed();
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, text: 'Hi Dana' });
    scrape = { reachedTop: true, messages: [{ direction: 'out', text: 'Hi Dana' }, { direction: 'out', text: 'Sent outside' }] };
    await checkReplies(deps, { personId: person.id });
    const after = JSON.stringify(deps.store.raw().interactions);

    const second = await checkReplies(deps, { personId: person.id });

    expect(JSON.stringify(deps.store.raw().interactions)).toBe(after);
    expect(externals(person)).toHaveLength(1);
    expect(syncOf(second)).toEqual({ anchored: true, gap: false, newMessages: 0, externalSends: 0, confirmedSends: 0, removed: 0 });
  });

  it('reads past the stored history instead of stopping at the anchor', async () => {
    const { person } = seed();
    scrape = { reachedTop: true, messages: [{ direction: 'in', text: 'a' }, { direction: 'in', text: 'b' }, { direction: 'in', text: 'c' }] };
    await checkReplies(deps, { personId: person.id });
    await checkReplies(deps, { personId: person.id });
    expect(readOpts).toHaveLength(2);
    expect(readOpts.every((opts) => typeof opts === 'object' && opts !== null && !('stopWhen' in opts))).toBe(true);
  });

  it('leaves the app send alone when the message was deleted on LinkedIn', async () => {
    const { campaign, person } = seed();
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, text: 'Hi Dana' });
    scrape = { reachedTop: true, messages: [{ direction: 'in', text: 'Earlier hello' }, { direction: 'out', text: 'Hi Dana' }, { direction: 'in', text: 'Thanks' }, { direction: 'in', text: 'Talk soon' }] };
    await checkReplies(deps, { personId: person.id });
    const sendBefore = JSON.stringify(sends(person));
    // A complete read (as long as the mirror, the top reached) that no longer has the app message.
    scrape = { reachedTop: true, messages: [{ direction: 'in', text: 'Earlier hello' }, { direction: 'in', text: 'Thanks' }, { direction: 'in', text: 'Talk soon' }, { direction: 'in', text: 'Bye' }] };

    const result = await checkReplies(deps, { personId: person.id });

    expect(deps.store.getPerson(person.id).thread!.messages.map((m) => m.text)).toEqual(['Earlier hello', 'Thanks', 'Talk soon', 'Bye']);
    expect(syncOf(result)).toMatchObject({ removed: 1 });
    expect(JSON.stringify(sends(person))).toBe(sendBefore);
    expect(sends(person)).toHaveLength(1);
    expect(externals(person)).toHaveLength(0);
  });

  it('a read shorter than the mirror is not proof of the whole conversation: nothing saved is removed, even at the top', async () => {
    const { campaign, person } = seed();
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, text: 'Hi Dana' });
    scrape = { reachedTop: true, messages: [{ direction: 'in', text: 'Earlier hello' }, { direction: 'out', text: 'Hi Dana' }, { direction: 'in', text: 'Thanks' }, { direction: 'in', text: 'Talk soon' }] };
    await checkReplies(deps, { personId: person.id });
    scrape = { reachedTop: true, messages: [{ direction: 'in', text: 'Thanks' }, { direction: 'in', text: 'Talk soon!' }] };

    const result = await checkReplies(deps, { personId: person.id });

    expect(deps.store.getPerson(person.id).thread!.messages.map((m) => m.text).slice(0, 4)).toEqual(['Earlier hello', 'Hi Dana', 'Thanks', 'Talk soon']);
    // 'Thanks' is already in the kept history, so only the edited message counts as new.
    expect(syncOf(result)).toMatchObject({ anchored: false, gap: true, removed: 0, newMessages: 1, externalSends: 0 });
    expect(sends(person)).toHaveLength(1);
  });

  it('an empty read keeps the saved mirror and its read time, so the next sync still knows when it was last read', async () => {
    const { person } = seed();
    deps.store.saveThread(person.id, [{ direction: 'in', text: 'Earlier hello' }]);
    const readAt = deps.store.getPerson(person.id).thread!.readAt;
    clock = new Date(clock.getTime() + 60 * 60_000);
    scrape = { reachedTop: true, messages: [] };

    await checkReplies(deps, { personId: person.id });

    expect(deps.store.getPerson(person.id).thread).toMatchObject({ readAt, messages: [{ text: 'Earlier hello' }] });
  });

  it('a normal read scrolls the conversation back', async () => {
    const { person } = seed();
    scrape = { reachedTop: true, messages: [{ direction: 'in', text: 'a' }] };
    await checkReplies(deps, { personId: person.id });
    expect(readOpts).toEqual([{}]);
  });

  it('keeps the mirror and reports the gap when the cap was hit before the stored history', async () => {
    const { person } = seed();
    deps.store.saveThread(person.id, [{ direction: 'in', text: 'old 1' }, { direction: 'out', text: 'old 2' }]);
    scrape = { reachedTop: false, messages: [{ direction: 'in', text: 'new 1' }, { direction: 'in', text: 'new 2' }] };
    const result = await checkReplies(deps, { personId: person.id });
    expect(deps.store.getPerson(person.id).thread!.messages.map((m) => m.text)).toEqual(['old 1', 'old 2', 'new 1', 'new 2']);
    expect(syncOf(result)).toMatchObject({ anchored: false, gap: true, newMessages: 2, removed: 0 });
  });

  describe('confirming an unconfirmed send', () => {
    it('confirms it on exactly one outgoing match, and moves an unknown target to messaged', async () => {
      const { campaign, person } = seed();
      const approvalId = await unconfirmedSend(campaign, person, TEXT);
      expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('unknown');
      scrape = { reachedTop: true, messages: [{ direction: 'out', text: TEXT }] };

      const result = await checkReplies(deps, { personId: person.id });

      expect(sends(person)).toHaveLength(1);
      expect(sends(person)[0]).toMatchObject({ outcome: 'ok', text: TEXT, approvalId });
      expect(sends(person)[0]!.error).toBeUndefined();
      expect(deps.store.getApproval(approvalId).settledAs).toBe('sent');
      expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('messaged');
      expect(syncOf(result)).toMatchObject({ confirmedSends: 1, externalSends: 0 });
      expect(deps.store.getPerson(person.id).thread!.messages[0]).toMatchObject({ source: 'app', interactionId: sends(person)[0]!.id });
      expect(externals(person)).toHaveLength(0);
      expect(fs.readFileSync(path.join(dir, 'logs', 'actions.jsonl'), 'utf8')).toContain('confirmed unconfirmed send from the conversation');
      const notes = deps.store.listInteractions({ personId: person.id, type: 'note' });
      expect(notes.map((n) => n.text)).toEqual(['Confirmed from the conversation sync: the message is in the conversation.']);
    });

    it('leaves a target that is not unknown, and a missing target, alone without an error', async () => {
      const { campaign, person } = seed();
      await unconfirmedSend(campaign, person, TEXT);
      deps.store.updateTargetStatus(campaign.id, person.id, 'replied');
      scrape = { reachedTop: true, messages: [{ direction: 'out', text: TEXT }] };
      const first = await checkReplies(deps, { personId: person.id });
      expect(syncOf(first)).toMatchObject({ confirmedSends: 1 });
      expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('replied');

      const eli = deps.store.upsertPerson({ profileSlug: 'eli', name: 'Eli Ford', headline: 'Engineer', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/eli/', degree: 1 });
      deps.store.setPersonRelationship(eli.id, 'connected', 1);
      deps.store.upsertTarget(campaign.id, eli.id, 60, {
        functionRelevance: 40, persona: 18, personaKind: 'peer', degreeBonus: 8, mutualBonus: 4, unknownTitlePenalty: 0, total: 70,
      });
      await unconfirmedSend(campaign, eli, 'Hi Eli, I saw the data work at Acme and would love to hear how the team approaches testing it.');
      deps.store.update((doc) => { doc.targets = doc.targets.filter((t) => t.personId !== eli.id); });
      scrape = { reachedTop: true, messages: [{ direction: 'out', text: 'Hi Eli, I saw the data work at Acme and would love to hear how the team approaches testing it.' }] };
      const second = await checkReplies(deps, { personId: eli.id });
      expect(syncOf(second)).toMatchObject({ confirmedSends: 1 });
      expect(sends(eli)[0]).toMatchObject({ outcome: 'ok' });
    });

    it('stays unconfirmed when two outgoing messages carry the same text', async () => {
      const { campaign, person } = seed();
      const approvalId = await unconfirmedSend(campaign, person, TEXT);
      scrape = { reachedTop: true, messages: [{ direction: 'out', text: TEXT }, { direction: 'out', text: TEXT }] };

      const result = await checkReplies(deps, { personId: person.id });

      expect(sends(person)[0]).toMatchObject({ outcome: 'error' });
      expect(deps.store.getApproval(approvalId).settledAs).toBe('unconfirmed');
      expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('unknown');
      expect(syncOf(result)).toMatchObject({ confirmedSends: 0 });
    });

    it('stays unconfirmed when the person has an earlier OK send of that text', async () => {
      const { campaign, person } = seed();
      const approvalId = await unconfirmedSend(campaign, person, TEXT);
      deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, text: TEXT, at: new Date('2026-11-01T12:00:00Z') });
      scrape = { reachedTop: true, messages: [{ direction: 'out', text: TEXT }] };

      const result = await checkReplies(deps, { personId: person.id });

      expect(sends(person).map((s) => s.outcome).sort()).toEqual(['error', 'ok']);
      expect(deps.store.getApproval(approvalId).settledAs).toBe('unconfirmed');
      expect(syncOf(result)).toMatchObject({ confirmedSends: 0 });
    });

    it('stays unconfirmed when it is not the most recent send', async () => {
      const { campaign, person } = seed();
      const approvalId = await unconfirmedSend(campaign, person, TEXT);
      deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, text: 'A later message', at: new Date(clock.getTime() + 1000) });
      scrape = { reachedTop: true, messages: [{ direction: 'out', text: TEXT }, { direction: 'out', text: 'A later message' }] };

      const result = await checkReplies(deps, { personId: person.id });

      expect(sends(person).map((s) => s.outcome)).toEqual(['error', 'ok']);
      expect(deps.store.getApproval(approvalId).settledAs).toBe('unconfirmed');
      expect(syncOf(result)).toMatchObject({ confirmedSends: 0 });
    });

    it('does not confirm on a first-ever sync: with no earlier mirror nothing proves the message is newer than the send', async () => {
      const { campaign, person } = seed();
      const approvalId = await unconfirmedSend(campaign, person, TEXT, { priorMirror: false });
      scrape = { reachedTop: true, messages: [{ direction: 'in', text: 'Hey' }, { direction: 'out', text: TEXT }] };

      const result = await checkReplies(deps, { personId: person.id });

      expect(syncOf(result)).toMatchObject({ confirmedSends: 0 });
      expect(sends(person)[0]).toMatchObject({ outcome: 'error' });
      expect(deps.store.getApproval(approvalId).settledAs).toBe('unconfirmed');
      expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('unknown');
    });

    it('does not confirm, and keeps the outside message as an outside message, when the stored mirror already held it', async () => {
      const { campaign, person } = seed();
      // The old message, sent outside the app, was synced before the app send was prepared.
      scrape = { reachedTop: true, messages: [{ direction: 'in', text: 'Hey' }, { direction: 'out', text: TEXT }] };
      await checkReplies(deps, { personId: person.id });
      expect(deps.store.getPerson(person.id).thread!.messages[1]).toMatchObject({ source: 'linkedin' });
      expect(externals(person)).toHaveLength(1);
      const approvalId = await unconfirmedSend(campaign, person, TEXT);

      const result = await checkReplies(deps, { personId: person.id });

      const mirror = deps.store.getPerson(person.id).thread!.messages;
      expect(mirror[1]!.source).toBe('linkedin');
      expect(mirror[1]!.interactionId).toBeUndefined();
      expect(syncOf(result)).toMatchObject({ confirmedSends: 0 });
      expect(sends(person)[0]).toMatchObject({ outcome: 'error' });
      expect(deps.store.getApproval(approvalId).settledAs).toBe('unconfirmed');
      expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('unknown');
      expect(externals(person)).toHaveLength(1);
    });

    it('does not confirm when the stored mirror was read after the send', async () => {
      const { campaign, person } = seed();
      const approvalId = await unconfirmedSend(campaign, person, TEXT, { priorMirror: false });
      deps.store.saveThread(person.id, [{ direction: 'in', text: 'Earlier hello' }]);
      scrape = { reachedTop: true, messages: [{ direction: 'in', text: 'Earlier hello' }, { direction: 'out', text: TEXT }] };
      const result = await checkReplies(deps, { personId: person.id });
      expect(syncOf(result)).toMatchObject({ confirmedSends: 0 });
      expect(deps.store.getApproval(approvalId).settledAs).toBe('unconfirmed');
    });

    it('does not confirm when an outside message with the same text was already recorded', async () => {
      const { campaign, person } = seed();
      const approvalId = await unconfirmedSend(campaign, person, TEXT);
      deps.store.appendInteraction({ type: 'message_external', personId: person.id, text: TEXT, outcome: 'ok' });
      scrape = { reachedTop: true, messages: [{ direction: 'in', text: 'Earlier hello' }, { direction: 'out', text: TEXT }] };
      const result = await checkReplies(deps, { personId: person.id });
      expect(syncOf(result)).toMatchObject({ confirmedSends: 0 });
      expect(deps.store.getApproval(approvalId).settledAs).toBe('unconfirmed');
    });

    it('does not confirm when an identical message is already in the stored mirror', async () => {
      const { campaign, person } = seed();
      deps.store.saveThread(person.id, [{ direction: 'in', text: 'Earlier hello' }, { direction: 'out', text: TEXT }]);
      const approvalId = await unconfirmedSend(campaign, person, TEXT);
      scrape = { reachedTop: true, messages: [{ direction: 'in', text: 'Earlier hello' }, { direction: 'out', text: TEXT }] };
      const result = await checkReplies(deps, { personId: person.id });
      expect(syncOf(result)).toMatchObject({ confirmedSends: 0 });
      expect(deps.store.getApproval(approvalId).settledAs).toBe('unconfirmed');
    });

    it('never confirms from an old identical message sent outside the app, with replies after it (the send was never delivered)', async () => {
      const { campaign, person } = seed();
      const approvalId = await unconfirmedSend(campaign, person, TEXT);
      scrape = { reachedTop: true, messages: [{ direction: 'out', text: TEXT }, { direction: 'in', text: 'Who is this?' }, { direction: 'in', text: 'Hello?' }] };

      const result = await checkReplies(deps, { personId: person.id });

      expect(sends(person)[0]).toMatchObject({ outcome: 'error' });
      expect(deps.store.getApproval(approvalId).settledAs).toBe('unconfirmed');
      expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('unknown');
      expect(syncOf(result)).toMatchObject({ confirmedSends: 0 });
    });

    it('without a day label, confirms only when the matching message is the last of the whole conversation', async () => {
      const { campaign, person } = seed();
      await unconfirmedSend(campaign, person, TEXT);
      scrape = { reachedTop: true, messages: [{ direction: 'in', text: 'Earlier hello' }, { direction: 'out', text: TEXT }] };
      const result = await checkReplies(deps, { personId: person.id });
      expect(syncOf(result)).toMatchObject({ confirmedSends: 1 });
      expect(sends(person)[0]).toMatchObject({ outcome: 'ok' });
    });

    it('with a day label of today and a send today, confirms even though a reply follows', async () => {
      const { campaign, person } = seed();
      await unconfirmedSend(campaign, person, TEXT);
      scrape = { reachedTop: true, messages: [{ direction: 'out', text: TEXT, dayLabel: 'Today' }, { direction: 'in', text: 'Got it, thanks' }] };
      const result = await checkReplies(deps, { personId: person.id });
      expect(syncOf(result)).toMatchObject({ confirmedSends: 1 });
      expect(sends(person)[0]).toMatchObject({ outcome: 'ok' });
      expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('replied');
    });

    it('with a day label older than the send, does not confirm even when it is the last message', async () => {
      const { campaign, person } = seed();
      const approvalId = await unconfirmedSend(campaign, person, TEXT);
      scrape = { reachedTop: true, messages: [{ direction: 'out', text: TEXT, dayLabel: 'Nov 1' }] };
      const result = await checkReplies(deps, { personId: person.id });
      expect(syncOf(result)).toMatchObject({ confirmedSends: 0 });
      expect(sends(person)[0]).toMatchObject({ outcome: 'error' });
      expect(deps.store.getApproval(approvalId).settledAs).toBe('unconfirmed');
    });

    it('does not confirm when a later outgoing message exists, whatever the labels say', async () => {
      const { campaign, person } = seed();
      await unconfirmedSend(campaign, person, TEXT);
      scrape = { reachedTop: true, messages: [{ direction: 'out', text: TEXT, dayLabel: 'Today' }, { direction: 'out', text: 'And my resume', dayLabel: 'Today' }] };
      const result = await checkReplies(deps, { personId: person.id });
      expect(syncOf(result)).toMatchObject({ confirmedSends: 0 });
      expect(sends(person)[0]).toMatchObject({ outcome: 'error' });
    });

    it('stays unconfirmed when LinkedIn does not show the message, and says nothing about it being unsent', async () => {
      const { campaign, person } = seed();
      const approvalId = await unconfirmedSend(campaign, person, TEXT);
      scrape = { reachedTop: true, messages: [{ direction: 'out', text: 'Something else entirely' }] };

      await checkReplies(deps, { personId: person.id });

      expect(sends(person)[0]).toMatchObject({ outcome: 'error' });
      expect(deps.store.getApproval(approvalId).settledAs).toBe('unconfirmed');
    });

    it('does not fail the read when the confirmation itself fails', async () => {
      const { campaign, person } = seed();
      const approvalId = await unconfirmedSend(campaign, person, TEXT);
      scrape = { reachedTop: true, messages: [{ direction: 'out', text: TEXT, dayLabel: 'Today' }, { direction: 'in', text: 'Thanks!' }] };
      (deps.store as unknown as { confirmUnconfirmedMessage: () => never }).confirmUnconfirmedMessage = () => { throw new Error('disk full'); };

      const result = await checkReplies(deps, { personId: person.id });

      expect(result.failed).toEqual([]);
      expect(result.threads).toHaveLength(1);
      expect(sends(person)[0]).toMatchObject({ outcome: 'error' });
      expect(deps.store.getApproval(approvalId).settledAs).toBe('unconfirmed');
      expect(syncOf(result)).toMatchObject({ confirmedSends: 0 });
    });
  });

  describe('a scheduled routine (guarded store)', () => {
    it('refuses to record or confirm anything, and still returns the messages and logs the reply', async () => {
      const { campaign, person } = seed();
      const approvalId = await unconfirmedSend(campaign, person, TEXT, { priorMirror: false });
      scrape = {
        reachedTop: true,
        messages: [{ direction: 'out', text: TEXT }, { direction: 'out', text: 'Sent outside' }, { direction: 'in', text: 'Got both, thanks' }],
      };

      const result = await checkReplies(sendGuardedDeps(deps), { personId: person.id });

      expect(result.failed).toEqual([]);
      const found = result.threads[0] as { messages: ThreadMessage[]; needsReply: boolean; replyLogged: boolean };
      expect(found.messages.map((m) => m.text)).toEqual([TEXT, 'Sent outside', 'Got both, thanks']);
      expect(found.needsReply).toBe(true);
      expect(found.replyLogged).toBe(true);
      expect(replies(person)).toHaveLength(1);
      // No mirror, no outside record, no confirmation, and the caller can tell the sync was refused.
      expect(deps.store.getPerson(person.id).thread).toBeUndefined();
      expect(externals(person)).toHaveLength(0);
      expect(sends(person)[0]).toMatchObject({ outcome: 'error' });
      expect(deps.store.getApproval(approvalId).settledAs).toBe('unconfirmed');
      expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('unknown');
      expect(syncOf(result)).toMatchObject({ refused: true, externalSends: 0, confirmedSends: 0 });
    });

    it('leaves the stored thread untouched, so the reply the routine flagged stays visible, and notes that it checked', async () => {
      const { campaign, person } = seed();
      deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, text: 'Hi Dana' });
      deps.store.saveThread(person.id, [{ direction: 'out', text: 'Hi Dana' }]);
      deps.store.setThreadSentiment(person.id, 'positive');
      clock = new Date(clock.getTime() + 60 * 60_000);
      deps.store.appendInteraction({ type: 'reply_detected', personId: person.id, campaignId: campaign.id, text: 'Happy to chat', dateLabel: 'Nov 24' });
      const threadBefore = JSON.stringify(deps.store.getPerson(person.id).thread);
      clock = new Date(clock.getTime() + 60 * 60_000);
      scrape = { reachedTop: true, messages: [{ direction: 'out', text: 'Hi Dana' }, { direction: 'in', text: 'Happy to chat' }] };

      await checkReplies(sendGuardedDeps(deps), { personId: person.id });

      const after = deps.store.getPerson(person.id);
      expect(JSON.stringify(after.thread)).toBe(threadBefore);
      expect(after.thread?.sentiment).toBe('positive');
      expect(after.threadCheckedAt).toBe(clock.toISOString());
    });

    it('reads only the visible window: a store that cannot keep the sync never scrolls the conversation', async () => {
      const { person } = seed();
      // No saved thread, so no anchor could ever stop a scroll: a scrolling read would run to the caps and be thrown away.
      scrape = { reachedTop: false, messages: [{ direction: 'in', text: 'Hello' }] };
      const guarded = sendGuardedDeps(deps);
      expect(guarded.store.canSyncThread).toBe(false);
      expect(deps.store.canSyncThread).toBe(true);
      await checkReplies(guarded, { personId: person.id });
      expect(readOpts).toEqual([undefined]);
    });

    it('keeps nothing when the guarded read finds a plain conversation either: only the check is noted', async () => {
      const { campaign, person } = seed();
      deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, text: 'Hi Dana' });
      scrape = { reachedTop: true, messages: [{ direction: 'out', text: 'Hi Dana' }, { direction: 'in', text: 'Hello' }] };
      await checkReplies(sendGuardedDeps(deps), { personId: person.id });
      expect(deps.store.getPerson(person.id).thread).toBeUndefined();
      expect(deps.store.getPerson(person.id).threadCheckedAt).toBe(clock.toISOString());
    });
  });
});

describe('preparing a text already sent outside the app', () => {
  it('prepares it (an app send is never blocked by an outside message) and warns that it was already sent on LinkedIn', async () => {
    const { campaign, person } = seed();
    scrape = { reachedTop: true, messages: [{ direction: 'out', text: 'Coffee next week?' }, { direction: 'in', text: 'Maybe' }] };
    await checkReplies(deps, { personId: person.id });
    expect(externals(person)).toHaveLength(1);

    const same = await prepareMessage(deps, { personId: person.id, campaignId: campaign.id, text: '  Coffee  next week? ' });
    expect(same.approvalId).toBeDefined();
    expect(same.warnings).toEqual([expect.stringContaining('already sent this text on LinkedIn')]);
    deps.store.cancelApproval(same.approvalId);

    const other = await prepareMessage(deps, { personId: person.id, campaignId: campaign.id, text: 'Something new' });
    expect(other.warnings).toBeUndefined();
  });
});

describe('check_replies reply logging on a synced read', () => {
  it('does not log again a reply already logged under the legacy key, once the read goes further back', async () => {
    const { campaign, person } = seed();
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, text: 'Hi Dana' });
    const legacyRead: ThreadMessage[] = [{ direction: 'out', text: 'Hi Dana' }, { direction: 'in', text: 'Interested', atText: '1:47 PM' }];
    deps.store.appendInteraction({ type: 'reply_logged', personId: person.id, campaignId: campaign.id, threadKey: inboundMessageKey(legacyRead, 1) });
    // A longer synced read: an older inbound message now sits before it, so its ordinal would be 1, not 0.
    scrape = { reachedTop: true, messages: [{ direction: 'in', text: 'Earlier hello' }, ...legacyRead] };

    const result = await checkReplies(deps, { personId: person.id });

    expect(replies(person)).toHaveLength(1);
    expect((result.threads[0] as { replyLogged: boolean; needsReply: boolean }).replyLogged).toBe(false);
    expect((result.threads[0] as { needsReply: boolean }).needsReply).toBe(true);
  });

  it('logs a genuinely new reply once, however often the thread is read', async () => {
    const { campaign, person } = seed();
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, text: 'Hi Dana' });
    const legacyRead: ThreadMessage[] = [{ direction: 'out', text: 'Hi Dana' }, { direction: 'in', text: 'Interested' }];
    deps.store.appendInteraction({ type: 'reply_logged', personId: person.id, campaignId: campaign.id, threadKey: inboundMessageKey(legacyRead, 1) });
    scrape = { reachedTop: true, messages: [...legacyRead, { direction: 'out', text: 'Great, Friday?' }, { direction: 'in', text: 'Friday works' }] };

    const first = await checkReplies(deps, { personId: person.id });
    const again = await checkReplies(deps, { personId: person.id });
    const third = await checkReplies(deps, { personId: person.id });

    expect((first.threads[0] as { replyLogged: boolean }).replyLogged).toBe(true);
    expect((again.threads[0] as { replyLogged: boolean }).replyLogged).toBe(false);
    expect((third.threads[0] as { replyLogged: boolean }).replyLogged).toBe(false);
    expect(replies(person)).toHaveLength(2);
  });

  it('logs a first reply once when the same conversation is read twice', async () => {
    const { campaign, person } = seed();
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, text: 'Hi Dana' });
    scrape = { reachedTop: true, messages: [{ direction: 'out', text: 'Hi Dana' }, { direction: 'in', text: 'Interested', atText: '1:47 PM' }] };
    await checkReplies(deps, { personId: person.id });
    await checkReplies(deps, { personId: person.id });
    expect(replies(person)).toHaveLength(1);
  });

  it('does not log an already logged reply again when a whole replacement shifts its id, because the text hash still matches', async () => {
    const { campaign, person } = seed();
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, text: 'Hi Dana' });
    scrape = { reachedTop: false, messages: [{ direction: 'out', text: 'Hi Dana' }, { direction: 'in', text: 'Thanks!' }] };
    await checkReplies(deps, { personId: person.id });
    expect(replies(person)).toHaveLength(1);
    const firstId = deps.store.getPerson(person.id).thread!.messages.at(-1)!.id;
    // No stored anchor survives (the first message is gone), the top is reached, so the mirror is replaced whole. An older identical
    // "Thanks!" now sits before the latest one, which therefore becomes the second occurrence and gets a different id.
    scrape = { reachedTop: true, messages: [{ direction: 'in', text: 'Thanks!' }, { direction: 'out', text: 'Intro' }, { direction: 'in', text: 'Thanks!' }] };
    const result = await checkReplies(deps, { personId: person.id });
    expect(deps.store.getPerson(person.id).thread!.messages.at(-1)!.id).not.toBe(firstId);
    expect((result.threads[0] as { replyLogged: boolean }).replyLogged).toBe(false);
    expect(replies(person)).toHaveLength(1);
  });
});
