import { describe, expect, it } from 'vitest';
import { mergeConversation } from '../../src/domain/conversation.js';
import { SqliteStateStore } from '../../src/store/sqlite-state.js';
import { Store } from '../../src/store/repository.js';
import { sanitizeImport } from '../../src/store/import.js';
import { todayRungs } from '../../src/domain/analytics.js';
import { isDatedContact } from '../../src/domain/contact.js';
import { followUpStatus } from '../../src/domain/followup.js';
import type { Interaction, ThreadMessage } from '../../src/types.js';
import { saveThread } from '../helpers/thread-fakes.js';
import { useTempStore } from '../helpers/temp.js';

const tmp = useTempStore(() => new Date('2026-11-24T15:00:00Z'));

const person = () => tmp.store.upsertPerson({ profileSlug: 'dana', name: 'Dana Reed', headline: '', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/dana/', degree: 1 });
const sendsOf = (personId: string): Interaction[] => tmp.store.raw().interactions.filter((i) => i.personId === personId && i.type === 'message_sent');
const externalsOf = (personId: string): Interaction[] => tmp.store.raw().interactions.filter((i) => i.personId === personId && i.type === 'message_external');
const sync = (personId: string, scraped: ThreadMessage[], reachedTop = true) => {
  const p = tmp.store.getPerson(personId);
  return tmp.store.applyConversationSync(personId, mergeConversation(p.thread?.messages ?? [], scraped, sendsOf(personId), { reachedTop }));
};

describe('applyConversationSync', () => {
  it('replaces the mirror with the merge and stamps readAt from the store clock', () => {
    const p = person();
    saveThread(tmp.store, p.id, [{ direction: 'in', text: 'old' }]);
    const result = sync(p.id, [{ direction: 'in', text: 'Hello' }, { direction: 'out', text: 'Hi Dana' }]);
    expect(result).toEqual({ recorded: 1 });
    const thread = tmp.store.getPerson(p.id).thread!;
    expect(thread.readAt).toBe('2026-11-24T15:00:00.000Z');
    expect(thread.messages.map((m) => m.text)).toEqual(['Hello', 'Hi Dana']);
    expect(thread.messages.every((m) => m.id !== undefined)).toBe(true);
  });

  it('records each outside message once when synced twice', () => {
    const p = person();
    const scraped: ThreadMessage[] = [{ direction: 'in', text: 'Hello' }, { direction: 'out', text: 'Sent from my phone' }];
    expect(sync(p.id, scraped)).toEqual({ recorded: 1 });
    expect(sync(p.id, scraped)).toEqual({ recorded: 0 });
    const externals = externalsOf(p.id);
    expect(externals).toHaveLength(1);
    expect(externals[0]).toMatchObject({ type: 'message_external', outcome: 'ok', text: 'Sent from my phone', personId: p.id });
    expect(externals[0]!.threadKey).toBe(tmp.store.getPerson(p.id).thread!.messages[1]!.id);
    expect(externals[0]!.campaignId).toBeUndefined();
    expect(externals[0]!.approvalId).toBeUndefined();
  });

  it('records an attachment-only outside message as [Attachment: name]', () => {
    const p = person();
    sync(p.id, [{ direction: 'in', text: 'Please send your resume' }, { direction: 'out', text: '', attachments: [{ name: 'resume.pdf' }, { name: 'cover.pdf' }] }]);
    expect(externalsOf(p.id).map((i) => i.text)).toEqual(['[Attachment: resume.pdf, cover.pdf]']);
  });

  it('uses the text of a message that has both text and attachments', () => {
    const p = person();
    sync(p.id, [{ direction: 'out', text: 'Here is my resume', attachments: [{ name: 'resume.pdf' }] }]);
    expect(externalsOf(p.id).map((i) => i.text)).toEqual(['Here is my resume']);
  });

  it('dates the record from the message when it has a valid date, else the store clock', () => {
    const p = person();
    sync(p.id, [
      { direction: 'out', text: 'dated', at: '2026-11-20T10:00:00.000Z' },
      { direction: 'out', text: 'bad date', at: 'not a date' },
      { direction: 'out', text: 'undated' },
    ]);
    const byText = Object.fromEntries(externalsOf(p.id).map((i) => [i.text, i.at]));
    expect(byText).toEqual({ dated: '2026-11-20T10:00:00.000Z', 'bad date': '2026-11-24T15:00:00.000Z', undated: '2026-11-24T15:00:00.000Z' });
  });

  it('never creates or edits a message_sent, and links app sends without touching them', () => {
    const p = person();
    const sent = tmp.store.appendInteraction({ type: 'message_sent', personId: p.id, text: 'Hi Dana', outcome: 'ok' });
    const before = JSON.stringify(sendsOf(p.id));
    sync(p.id, [{ direction: 'out', text: 'Hi Dana' }, { direction: 'out', text: 'Outside note' }]);
    expect(JSON.stringify(sendsOf(p.id))).toBe(before);
    expect(sendsOf(p.id)).toHaveLength(1);
    const linked = tmp.store.getPerson(p.id).thread!.messages[0]!;
    expect(linked).toMatchObject({ source: 'app', interactionId: sent.id });
    expect(externalsOf(p.id).map((i) => i.text)).toEqual(['Outside note']);
  });

  it('skips a message whose id is already recorded as an external threadKey', () => {
    const p = person();
    sync(p.id, [{ direction: 'out', text: 'Sent from my phone' }]);
    const id = tmp.store.getPerson(p.id).thread!.messages[0]!.id!;
    // A fresh mirror (as after a manual wipe) still must not re-record the same message.
    saveThread(tmp.store, p.id, []);
    expect(sync(p.id, [{ direction: 'out', text: 'Sent from my phone' }])).toEqual({ recorded: 0 });
    expect(externalsOf(p.id).map((i) => i.threadKey)).toEqual([id]);
  });

  it('skips a message with the same text as a recorded outside send when its id was already in the mirror (ids shifted)', () => {
    const p = person();
    tmp.store.appendInteraction({ type: 'message_external', personId: p.id, text: 'Resume attached', threadKey: 'msg_shifted_away', outcome: 'ok' });
    const scraped: ThreadMessage[] = [{ direction: 'in', text: 'Hi' }, { direction: 'out', text: 'Resume attached' }];
    // The mirror already holds this message under its current id, but the recorded send carries an older key.
    saveThread(tmp.store, p.id, mergeConversation([], scraped, [], { reachedTop: true }).messages);
    const merge = mergeConversation(tmp.store.getPerson(p.id).thread!.messages, scraped, [], { reachedTop: true });
    expect(merge.external).toHaveLength(1);
    expect(tmp.store.applyConversationSync(p.id, merge)).toEqual({ recorded: 0 });
    expect(externalsOf(p.id)).toHaveLength(1);
  });

  it('still records same-text outside messages when the id was not in the mirror (a real repeat)', () => {
    const p = person();
    tmp.store.appendInteraction({ type: 'message_external', personId: p.id, text: 'Thanks!', threadKey: 'msg_old', outcome: 'ok' });
    expect(sync(p.id, [{ direction: 'out', text: 'Thanks!' }])).toEqual({ recorded: 1 });
    expect(externalsOf(p.id)).toHaveLength(2);
  });

  it('keeps the sentiment only while the last message is unchanged', () => {
    const p = person();
    const scraped: ThreadMessage[] = [{ direction: 'in', text: 'Hello' }, { direction: 'out', text: 'Hi' }];
    sync(p.id, scraped);
    tmp.store.setThreadSentiment(p.id, 'positive');
    sync(p.id, scraped);
    expect(tmp.store.getPerson(p.id).thread!.sentiment).toBe('positive');
    sync(p.id, [...scraped, { direction: 'in', text: 'New reply' }]);
    expect(tmp.store.getPerson(p.id).thread!.sentiment).toBeUndefined();
  });

  it('does not invent a sentiment, and drops it when the stored last message has no id', () => {
    const p = person();
    sync(p.id, [{ direction: 'in', text: 'Hello' }]);
    expect(tmp.store.getPerson(p.id).thread!.sentiment).toBeUndefined();
    saveThread(tmp.store, p.id, [{ direction: 'in', text: 'Hello' }]);
    tmp.store.setThreadSentiment(p.id, 'positive');
    sync(p.id, [{ direction: 'in', text: 'Hello' }]);
    expect(tmp.store.getPerson(p.id).thread!.sentiment).toBeUndefined();
  });

  it('records nothing for a message with no text and no attachments', () => {
    const p = person();
    expect(sync(p.id, [{ direction: 'out', text: '' }, { direction: 'out', text: '   ' }])).toEqual({ recorded: 0 });
    expect(externalsOf(p.id)).toHaveLength(0);
  });

  it('refuses an unknown person without changing anything', () => {
    const p = person();
    const merge = mergeConversation([], [{ direction: 'out', text: 'x' }], [], { reachedTop: true });
    expect(() => tmp.store.applyConversationSync('per_missing', merge)).toThrowError(/per_missing/);
    expect(tmp.store.raw().interactions).toHaveLength(0);
    expect(tmp.store.getPerson(p.id).thread).toBeUndefined();
  });

  it('loads and merges an old snapshot that has none of the new fields', () => {
    const p = person();
    saveThread(tmp.store, p.id, [{ direction: 'in', text: 'Hello', atText: '1:47 PM' }, { direction: 'out', text: 'Hi Dana', atText: '1:50 PM' }]);
    const reopened = new Store({ stateFile: new SqliteStateStore(tmp.statePath), now: () => new Date('2026-11-24T16:00:00Z') });
    const old = reopened.getPerson(p.id).thread!.messages;
    expect(old.every((m) => m.id === undefined && m.source === undefined)).toBe(true);
    const sent = tmp.store.appendInteraction({ type: 'message_sent', personId: p.id, text: 'Hi Dana', outcome: 'ok' });
    const merge = mergeConversation(old, [{ direction: 'in', text: 'Hello' }, { direction: 'out', text: 'Hi Dana' }, { direction: 'in', text: 'Thanks' }], [sent], { reachedTop: false });
    expect(reopened.applyConversationSync(p.id, merge)).toEqual({ recorded: 0 });
    expect(reopened.getPerson(p.id).thread!.messages.map((m) => m.text)).toEqual(['Hello', 'Hi Dana', 'Thanks']);
  });
});

describe('target status after an outside message', () => {
  const breakdown = { functionRelevance: 50, persona: 0, personaKind: 'other' as const, degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 50 };
  // Dated after the connection was accepted (below), so it counts as contact made since then.
  const outsideMessage: ThreadMessage[] = [{ direction: 'in', text: 'Hello' }, { direction: 'out', text: 'Sent from my phone', at: '2026-11-23T10:05:00.000Z' }];
  const accepted = (personId: string, at = '2026-11-20T09:00:00.000Z') => tmp.store.appendInteraction({ type: 'accept_detected', personId, at: new Date(at) });
  const statusIn = (campaignId: string, personId: string) => tmp.store.getTarget(campaignId, personId)!.status;
  const targetFor = (personId: string, company: string, status: Parameters<Store['updateTargetStatus']>[2]) => {
    const campaign = tmp.store.createCampaign({ company, roleTitle: 'SWE', jobDescription: 'a' });
    tmp.store.upsertTarget(campaign.id, personId, 50, breakdown);
    if (status !== 'new') tmp.store.updateTargetStatus(campaign.id, personId, status);
    return campaign.id;
  };

  it('moves a connected or unknown target on to messaged, in every campaign the person is in', () => {
    const p = person();
    accepted(p.id);
    const a = targetFor(p.id, 'Acme', 'connected');
    const b = targetFor(p.id, 'Globex', 'unknown');
    sync(p.id, outsideMessage);
    expect(statusIn(a, p.id)).toBe('messaged');
    expect(statusIn(b, p.id)).toBe('messaged');
    expect(tmp.store.getTarget(a, p.id)!.updatedAt).toBe('2026-11-24T15:00:00.000Z');
  });

  it('leaves an unknown target alone while its own message send is still unconfirmed', () => {
    const p = person();
    accepted(p.id);
    const pending = targetFor(p.id, 'Acme', 'unknown');
    const other = targetFor(p.id, 'Globex', 'unknown');
    tmp.store.appendInteraction({ type: 'message_sent', personId: p.id, campaignId: pending, text: 'A different note', outcome: 'error', error: 'ambiguous' });
    sync(p.id, outsideMessage);
    expect(statusIn(pending, p.id)).toBe('unknown');
    expect(statusIn(other, p.id)).toBe('messaged');
  });

  it('does not move a target for a message from before the connection was accepted, and the person stays in the first-message queue', () => {
    const p = person();
    tmp.store.setPersonRelationship(p.id, 'connected', 1);
    accepted(p.id);
    const a = targetFor(p.id, 'Acme', 'connected');
    sync(p.id, [{ direction: 'out', text: 'An old chat from 2024', at: '2024-03-01T10:00:00.000Z' }]);
    expect(externalsOf(p.id)).toHaveLength(1);
    expect(statusIn(a, p.id)).toBe('connected');
    const rungs = todayRungs({ ...tmp.store.raw(), media: [] } as never, new Date('2026-11-24T16:00:00Z'));
    expect(rungs.groups.find((g) => g.rung === 'accepted_not_messaged')?.entries.map((e) => e.personId)).toEqual([p.id]);
  });

  it('moves the target for a message dated at or after the accept, falling back to the target\'s own time when no accept was seen', () => {
    const p = person();
    const a = targetFor(p.id, 'Acme', 'connected');
    const updatedAt = tmp.store.getTarget(a, p.id)!.updatedAt;
    sync(p.id, [{ direction: 'out', text: 'Before the target existed', at: '2026-11-24T14:00:00.000Z' }]);
    expect(updatedAt).toBe('2026-11-24T15:00:00.000Z');
    expect(statusIn(a, p.id)).toBe('connected');
    sync(p.id, [{ direction: 'out', text: 'Before the target existed', at: '2026-11-24T14:00:00.000Z' }, { direction: 'out', text: 'After it', at: '2026-11-24T15:00:00.000Z' }]);
    expect(statusIn(a, p.id)).toBe('messaged');
  });

  it('does not move a target for a message with no date, because it may be old', () => {
    const p = person();
    accepted(p.id);
    const a = targetFor(p.id, 'Acme', 'connected');
    sync(p.id, [{ direction: 'out', text: 'No date on this one' }]);
    expect(externalsOf(p.id)).toHaveLength(1);
    expect(statusIn(a, p.id)).toBe('connected');
  });

  it('never moves a target backwards or sideways', () => {
    const p = person();
    const kept = (['new', 'requested', 'not_reached_out', 'messaged', 'replied', 'skipped'] as const)
      .map((status, i) => ({ status, campaignId: targetFor(p.id, `Co${i}`, status) }));
    sync(p.id, outsideMessage);
    for (const { status, campaignId } of kept) expect(statusIn(campaignId, p.id)).toBe(status);
  });

  it('leaves targets alone when the sync recorded no outside message', () => {
    const p = person();
    const a = targetFor(p.id, 'Acme', 'connected');
    sync(p.id, [{ direction: 'in', text: 'Hello' }]);
    expect(statusIn(a, p.id)).toBe('connected');
  });

  it('does not touch another person\'s targets, and writes no app send', () => {
    const p = person();
    const other = tmp.store.upsertPerson({ profileSlug: 'sam', name: 'Sam Lee', headline: '', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/sam/', degree: 1 });
    accepted(p.id);
    const a = targetFor(p.id, 'Acme', 'connected');
    tmp.store.upsertTarget(a, other.id, 40, breakdown);
    tmp.store.updateTargetStatus(a, other.id, 'connected');
    sync(p.id, outsideMessage);
    expect(statusIn(a, other.id)).toBe('connected');
    expect(sendsOf(p.id)).toEqual([]);
  });

  it('keeps a recorded outside message from moving the target twice, so a later manual status sticks', () => {
    const p = person();
    accepted(p.id);
    const a = targetFor(p.id, 'Acme', 'connected');
    sync(p.id, outsideMessage);
    tmp.store.updateTargetStatus(a, p.id, 'not_reached_out');
    expect(sync(p.id, outsideMessage)).toEqual({ recorded: 0 });
    expect(statusIn(a, p.id)).toBe('not_reached_out');
  });
});

describe('when an outside message counts as contact', () => {
  const NOW = '2026-11-24T15:00:00.000Z';
  const breakdown = { functionRelevance: 50, persona: 0, personaKind: 'other' as const, degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 50 };
  const setup = () => {
    const p = person();
    tmp.store.setPersonRelationship(p.id, 'connected', 1);
    tmp.store.appendInteraction({ type: 'accept_detected', personId: p.id, at: new Date('2026-11-20T09:00:00.000Z') });
    tmp.store.appendInteraction({ type: 'reply_logged', personId: p.id, at: new Date('2026-11-21T09:00:00.000Z'), text: 'Hi' });
    const campaign = tmp.store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'a' });
    tmp.store.upsertTarget(campaign.id, p.id, 50, breakdown);
    tmp.store.updateTargetStatus(campaign.id, p.id, 'connected');
    return { p, campaign };
  };
  const rung = (key: string) => todayRungs({ ...tmp.store.raw(), media: [] } as never, new Date('2026-11-24T16:00:00Z')).groups.find((g) => g.rung === key)?.entries ?? [];

  it('treats a first sync of old history as recorded but undated: no contact, no follow-up clock, no target move, no cleared reply', () => {
    const { p, campaign } = setup();
    sync(p.id, [{ direction: 'out', text: 'Hello from 2024' }, { direction: 'in', text: 'Hi back' }, { direction: 'out', text: 'See you' }]);
    const recorded = externalsOf(p.id);
    expect(recorded).toHaveLength(2);
    expect(recorded.every((i) => i.dateKnown === false && i.at === NOW)).toBe(true);
    expect(tmp.store.getTarget(campaign.id, p.id)!.status).toBe('connected');
    expect(rung('accepted_not_messaged').map((e) => e.personId)).toEqual([p.id]);
    expect(rung('replied_awaiting').map((e) => e.personId)).toEqual([p.id]);
    expect(followUpStatus({ person: tmp.store.getPerson(p.id), interactions: tmp.store.raw().interactions, settings: tmp.store.getSettings(), now: new Date('2026-12-30T00:00:00Z') }).reason).toBe('no_message');
  });

  it('dates a message that is new relative to a mirror read before, so it is contact and moves the target', () => {
    const { p, campaign } = setup();
    sync(p.id, [{ direction: 'in', text: 'Hello' }, { direction: 'out', text: 'Hello from 2024' }]);
    expect(tmp.store.getTarget(campaign.id, p.id)!.status).toBe('connected');
    sync(p.id, [{ direction: 'in', text: 'Hello' }, { direction: 'out', text: 'Hello from 2024' }, { direction: 'out', text: 'Just now, from my phone' }]);
    const fresh = externalsOf(p.id).find((i) => i.text === 'Just now, from my phone')!;
    expect(fresh).toMatchObject({ dateKnown: true, at: NOW });
    expect(externalsOf(p.id).find((i) => i.text === 'Hello from 2024')!.dateKnown).toBe(false);
    expect(tmp.store.getTarget(campaign.id, p.id)!.status).toBe('messaged');
    expect(rung('accepted_not_messaged')).toEqual([]);
  });

  describe('the time given to a message that is new since the last read', () => {
    const at = (iso: string) => new Store({ stateFile: new SqliteStateStore(tmp.statePath), now: () => new Date(iso) });
    const syncAt = (s: Store, personId: string, scraped: ThreadMessage[]) => {
      const mirror = s.getPerson(personId).thread?.messages ?? [];
      const sends = s.raw().interactions.filter((i) => i.personId === personId && i.type === 'message_sent');
      return s.applyConversationSync(personId, mergeConversation(mirror, scraped, sends, { reachedTop: true }));
    };
    const first: ThreadMessage[] = [{ direction: 'in', text: 'Hello' }, { direction: 'out', text: 'Old one' }];
    const start = (acceptedAt = '2026-11-18T09:00:00.000Z') => {
      const s1 = at('2026-11-20T10:00:00.000Z');
      const p = s1.upsertPerson({ profileSlug: 'dana', name: 'Dana Reed', headline: '', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/dana/', degree: 1 });
      s1.setPersonRelationship(p.id, 'connected', 1);
      s1.appendInteraction({ type: 'accept_detected', personId: p.id, at: new Date(acceptedAt) });
      syncAt(s1, p.id, first);
      return p;
    };
    const waiting = (s: Store, key: string) => todayRungs({ ...s.raw(), media: [] } as never, new Date('2026-11-26T00:00:00Z')).groups.find((g) => g.rung === key)?.entries ?? [];

    it('does not let a message that a later reply followed answer that reply, even when a routine logged the reply first', () => {
      const p = start();
      const routine = at('2026-11-23T10:00:00.000Z');
      routine.appendInteraction({ type: 'reply_logged', personId: p.id, text: 'Sure' });
      const owner = at('2026-11-25T10:00:00.000Z');
      syncAt(owner, p.id, [...first, { direction: 'out', text: 'Following up' }, { direction: 'in', text: 'Sure' }]);
      const fresh = owner.raw().interactions.find((i) => i.type === 'message_external' && i.text === 'Following up')!;
      expect(fresh).toMatchObject({ dateKnown: true, at: '2026-11-20T10:00:00.000Z' });
      expect(waiting(owner, 'replied_awaiting').map((e) => e.personId)).toEqual([p.id]);
    });

    it('stamps the sync time when nothing from them follows the message, so it counts as contact', () => {
      const p = start();
      const owner = at('2026-11-25T10:00:00.000Z');
      syncAt(owner, p.id, [...first, { direction: 'out', text: 'Latest word' }]);
      const fresh = owner.raw().interactions.find((i) => i.type === 'message_external' && i.text === 'Latest word')!;
      expect(fresh).toMatchObject({ dateKnown: true, at: '2026-11-25T10:00:00.000Z' });
    });

    it('leaves the message undated when the earlier read is older than the accept, since it might predate it', () => {
      const p = start('2026-11-22T09:00:00.000Z');
      const owner = at('2026-11-25T10:00:00.000Z');
      syncAt(owner, p.id, [...first, { direction: 'out', text: 'Maybe old' }, { direction: 'in', text: 'Yes' }]);
      const fresh = owner.raw().interactions.find((i) => i.type === 'message_external' && i.text === 'Maybe old')!;
      expect(fresh).toMatchObject({ dateKnown: false, at: '2026-11-25T10:00:00.000Z' });
    });
  });

  it('is idempotent: running the same sync again records nothing and keeps each flag', () => {
    const { p } = setup();
    const scraped: ThreadMessage[] = [{ direction: 'in', text: 'Hello' }, { direction: 'out', text: 'Old one' }];
    sync(p.id, scraped);
    const more = [...scraped, { direction: 'out' as const, text: 'New one' }];
    sync(p.id, more);
    const before = JSON.stringify(externalsOf(p.id));
    expect(sync(p.id, more)).toEqual({ recorded: 0 });
    expect(JSON.stringify(externalsOf(p.id))).toBe(before);
  });

  it('marks a message with a real date as known whatever the mirror was', () => {
    const { p } = setup();
    sync(p.id, [{ direction: 'out', text: 'Dated', at: '2026-11-23T10:00:00.000Z' }]);
    expect(externalsOf(p.id)[0]).toMatchObject({ dateKnown: true, at: '2026-11-23T10:00:00.000Z' });
  });

  it('leaves a message undated when there was no anchor to the stored mirror: a gap, or a whole replacement', () => {
    const { p } = setup();
    saveThread(tmp.store, p.id, [{ direction: 'in', text: 'Stored A' }, { direction: 'out', text: 'Stored B' }]);
    sync(p.id, [{ direction: 'out', text: 'Window only' }], false);
    expect(externalsOf(p.id).map((i) => [i.text, i.dateKnown])).toEqual([['Window only', false]]);

    const other = tmp.store.upsertPerson({ profileSlug: 'sam', name: 'Sam Lee', headline: '', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/sam/', degree: 1 });
    saveThread(tmp.store, other.id, [{ direction: 'in', text: 'Stored X' }]);
    sync(other.id, [{ direction: 'in', text: 'Different' }, { direction: 'out', text: 'Replacement' }], true);
    expect(externalsOf(other.id).map((i) => [i.text, i.dateKnown])).toEqual([['Replacement', false]]);
  });

  it('dates a new message against an older mirror saved before messages had ids', () => {
    const { p } = setup();
    saveThread(tmp.store, p.id, [{ direction: 'in', text: 'Hello' }, { direction: 'out', text: 'Old outside one' }]);
    sync(p.id, [{ direction: 'in', text: 'Hello' }, { direction: 'out', text: 'Old outside one' }, { direction: 'out', text: 'Brand new' }], false);
    const byText = Object.fromEntries(externalsOf(p.id).map((i) => [i.text, i.dateKnown]));
    expect(byText['Brand new']).toBe(true);
    expect(byText['Old outside one']).toBeFalsy();
  });

  it('round-trips dateKnown through export and import, and an old export without it stays undated', () => {
    const { p } = setup();
    sync(p.id, [{ direction: 'out', text: 'Old' }]);
    sync(p.id, [{ direction: 'out', text: 'Old' }, { direction: 'out', text: 'New' }]);
    const exported = JSON.parse(JSON.stringify(tmp.store.raw()));
    const imported = sanitizeImport(exported, new Date(NOW)).state.interactions.filter((i) => i.type === 'message_external');
    expect(imported.map((i) => [i.text, i.dateKnown])).toEqual([['Old', false], ['New', true]]);
    for (const i of exported.interactions) delete i.dateKnown;
    const old = sanitizeImport(exported, new Date(NOW)).state.interactions.filter((i) => i.type === 'message_external');
    expect(old.every((i) => i.dateKnown === undefined)).toBe(true);
    expect(old.some((i) => isDatedContact(i))).toBe(false);
  });
});

describe('export and import round trip', () => {
  const NOW = new Date('2026-11-24T15:00:00Z');

  it('keeps a message_external and the mirror fields', () => {
    const p = person();
    sync(p.id, [
      { direction: 'in', text: 'Please send your resume', dayLabel: 'Mon', at: '2026-11-23T10:00:00.000Z' },
      { direction: 'out', text: '', attachments: [{ name: 'resume.pdf' }], dayLabel: 'Mon', at: '2026-11-23T10:05:00.000Z' },
    ]);
    const exported = JSON.parse(JSON.stringify(tmp.store.raw()));
    const { state, dropped } = sanitizeImport(exported, NOW);
    expect(dropped.interactions ?? 0).toBe(0);
    expect(state.interactions.filter((i) => i.type === 'message_external')).toEqual(externalsOf(p.id));
    expect(state.people.find((x) => x.id === p.id)?.thread?.messages).toEqual(tmp.store.getPerson(p.id).thread!.messages);
  });

  it('keeps source, interactionId and gapBefore on an imported thread', () => {
    const p = person();
    const sent = tmp.store.appendInteraction({ type: 'message_sent', personId: p.id, text: 'Hi', outcome: 'ok' });
    saveThread(tmp.store, p.id, [
      { direction: 'in', text: 'older', id: 'msg_a' },
      { direction: 'out', text: 'Hi', id: 'msg_b', source: 'app', interactionId: sent.id, gapBefore: true },
      { direction: 'out', text: 'phone', id: 'msg_c', source: 'linkedin' },
    ]);
    const { state } = sanitizeImport(JSON.parse(JSON.stringify(tmp.store.raw())), NOW);
    expect(state.people.find((x) => x.id === p.id)?.thread?.messages).toEqual(tmp.store.getPerson(p.id).thread!.messages);
  });

  it('still imports an old export that has none of the new values', () => {
    const p = person();
    saveThread(tmp.store, p.id, [{ direction: 'in', text: 'Hello', atText: '1:47 PM' }]);
    tmp.store.appendInteraction({ type: 'message_sent', personId: p.id, text: 'Hi', outcome: 'ok' });
    const { state, dropped } = sanitizeImport(JSON.parse(JSON.stringify(tmp.store.raw())), NOW);
    expect(dropped.interactions ?? 0).toBe(0);
    expect(state.interactions).toHaveLength(1);
    expect(state.people.find((x) => x.id === p.id)?.thread?.messages).toEqual([{ direction: 'in', text: 'Hello', atText: '1:47 PM' }]);
  });
});
