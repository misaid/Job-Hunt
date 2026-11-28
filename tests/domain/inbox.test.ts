import { describe, expect, it } from 'vitest';
import { matchConfirmedSends, matchInboxReplies } from '../../src/domain/inbox.js';
import type { InboxRow } from '../../src/browser/parsers.js';
import type { Approval, Interaction, Person, Target } from '../../src/types.js';

const person = (id: string, name: string, over: Partial<Person> = {}): Person => ({
  id, profileSlug: id, name, headline: '', company: 'Acme', profileUrl: '', degree: 1, relationship: 'connected',
  discoveredAt: '2026-10-01T00:00:00.000Z', lastSeenAt: '2026-10-01T00:00:00.000Z', ...over,
});
const sent = (personId: string, at = '2026-10-10T00:00:00.000Z', campaignId = 'cmp_1'): Interaction => ({ id: `s_${personId}`, type: 'message_sent', personId, campaignId, at, outcome: 'ok' });
const row = (name: string, snippet: string, over: Partial<InboxRow> = {}): InboxRow => ({ name, snippet, direction: 'in', dateLabel: 'Oct 20', group: false, ...over });

describe('matchInboxReplies', () => {
  it('detects an incoming last message from a connected person you have messaged', () => {
    const result = matchInboxReplies([row('Yousuf J.', 'Bing chiling')], [person('p1', 'Yousuf Jamal')], [sent('p1')]);
    expect(result.detections).toEqual([{ personId: 'p1', campaignId: 'cmp_1', name: 'Yousuf J.', snippet: 'Bing chiling', dateLabel: 'Oct 20' }]);
  });

  it('ignores your own last message, unknown senders, and groups', () => {
    const people = [person('p1', 'Dana Reed'), person('p2', 'Bo Low'), person('p3', 'Cy Park')];
    const result = matchInboxReplies([
      row('Dana R.', 'ok', { direction: 'out' }),
      row('Bo L.', 'deleted', { direction: 'unknown' }),
      row('Cy P.', 'hi', { group: true }),
    ], people, [sent('p1'), sent('p2'), sent('p3')]);
    expect(result.detections).toEqual([]);
  });

  it('only looks at people you are connected to and have messaged, and never keeps anyone else', () => {
    const people = [person('p1', 'Dana Reed', { relationship: 'none' }), person('p2', 'Bo Low')];
    const result = matchInboxReplies([row('Dana R.', 'hi'), row('Bo L.', 'hi'), row('Stranger S.', 'hi')], people, [sent('p1')]);
    expect(result.detections).toEqual([]);
    expect(JSON.stringify(result)).not.toContain('Stranger');
  });

  it('skips an ambiguous name instead of guessing', () => {
    const people = [person('p1', 'Dana Reed'), person('p2', 'Dana Rios')];
    const result = matchInboxReplies([row('Dana R.', 'hi')], people, [sent('p1'), sent('p2')]);
    expect(result.detections).toEqual([]);
    expect(result.ambiguous).toBe(1);
  });

  it('matches on first name and last initial, ignoring case and accents', () => {
    const result = matchInboxReplies([row('JOSÉ m.', 'hola')], [person('p1', 'Jose Martinez')], [sent('p1')]);
    expect(result.detections.map((d) => d.personId)).toEqual(['p1']);
  });

  it('does not report the same reply twice', () => {
    const earlier: Interaction = { id: 'd1', type: 'reply_detected', personId: 'p1', text: 'Bing chiling', dateLabel: 'Oct 20', at: '2026-10-21T00:00:00.000Z', outcome: 'ok' };
    const result = matchInboxReplies([row('Yousuf J.', 'Bing chiling')], [person('p1', 'Yousuf Jamal')], [sent('p1'), earlier]);
    expect(result.detections).toEqual([]);
  });

  it('reports a new reply with different text or a different date', () => {
    const earlier: Interaction = { id: 'd1', type: 'reply_detected', personId: 'p1', text: 'Bing chiling', dateLabel: 'Oct 20', at: '2026-10-21T00:00:00.000Z', outcome: 'ok' };
    const people = [person('p1', 'Yousuf Jamal')];
    expect(matchInboxReplies([row('Yousuf J.', 'Another one')], people, [sent('p1'), earlier]).detections).toHaveLength(1);
    expect(matchInboxReplies([row('Yousuf J.', 'Bing chiling', { dateLabel: 'Oct 27' })], people, [sent('p1'), earlier]).detections).toHaveLength(1);
  });

  it('does not report the same reply again when LinkedIn relabels its time as a date', () => {
    // A reply first seen as "9:21 PM" is listed as "Nov 24" a day later. It is the same message.
    const earlier: Interaction = { id: 'd1', type: 'reply_detected', personId: 'p1', text: 'Bing chiling', dateLabel: '9:21 PM', at: '2026-11-25T03:26:56.013Z', outcome: 'ok' };
    const people = [person('p1', 'Yousuf Jamal')];
    expect(matchInboxReplies([row('Yousuf J.', 'Bing chiling', { dateLabel: 'Nov 24' })], people, [sent('p1'), earlier]).detections).toEqual([]);
    const weekday: Interaction = { ...earlier, dateLabel: 'Mon' };
    expect(matchInboxReplies([row('Yousuf J.', 'Bing chiling', { dateLabel: 'Nov 24' })], people, [sent('p1'), weekday]).detections).toEqual([]);
  });

  it('reports the same text again once you have messaged them since, even if the label looks relabelled', () => {
    const earlier: Interaction = { id: 'd1', type: 'reply_detected', personId: 'p1', text: 'Thanks!', dateLabel: '9:21 PM', at: '2026-11-25T03:26:56.013Z', outcome: 'ok' };
    const answered = sent('p1', '2026-11-25T04:00:00.000Z');
    const people = [person('p1', 'Yousuf Jamal')];
    expect(matchInboxReplies([row('Yousuf J.', 'Thanks!', { dateLabel: 'Nov 26' })], people, [answered, earlier]).detections).toHaveLength(1);
  });

  it('reports a second identical reply that carries another time of day', () => {
    const earlier: Interaction = { id: 'd1', type: 'reply_detected', personId: 'p1', text: 'Thanks!', dateLabel: '9:21 PM', at: '2026-11-25T03:26:56.013Z', outcome: 'ok' };
    const people = [person('p1', 'Yousuf Jamal')];
    expect(matchInboxReplies([row('Yousuf J.', 'Thanks!', { dateLabel: '10:40 PM' })], people, [sent('p1'), earlier]).detections).toHaveLength(1);
  });

  it('uses the campaign of your most recent message to that person', () => {
    const result = matchInboxReplies([row('Dana R.', 'hi')], [person('p1', 'Dana Reed')], [sent('p1', '2026-10-01T00:00:00.000Z', 'old'), sent('p1', '2026-10-09T00:00:00.000Z', 'new')]);
    expect(result.detections[0]?.campaignId).toBe('new');
  });

  it('works with a one-word display name by requiring a unique first name', () => {
    expect(matchInboxReplies([row('Dana', 'hi')], [person('p1', 'Dana Reed')], [sent('p1')]).detections).toHaveLength(1);
    expect(matchInboxReplies([row('Dana', 'hi')], [person('p1', 'Dana Reed'), person('p2', 'Dana Rios')], [sent('p1'), sent('p2')]).ambiguous).toBe(1);
  });

  it('compares the whole last name when LinkedIn shows a full name, so Dana Reed is not Dana Rios', () => {
    const people = [person('p1', 'Dana Reed'), person('p2', 'Dana Rios')];
    const result = matchInboxReplies([row('Dana Reed', 'hi')], people, [sent('p1'), sent('p2')]);
    expect(result.detections.map((d) => d.personId)).toEqual(['p1']);
    expect(result.ambiguous).toBe(0);
  });

  it('still treats a shown initial as just an initial', () => {
    const people = [person('p1', 'Dana Reed')];
    expect(matchInboxReplies([row('Dana R', 'hi')], people, [sent('p1')]).detections).toHaveLength(1);
    expect(matchInboxReplies([row('Dana Q.', 'hi')], people, [sent('p1')]).detections).toHaveLength(0);
  });

  const target = (personId: string, campaignId: string, score = 40): Target => ({
    campaignId, personId, score, status: 'connected', updatedAt: '2026-10-01T00:00:00.000Z',
    scoreBreakdown: { functionRelevance: 0, persona: 0, personaKind: 'other', degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: score },
  });

  it('also watches a connected campaign target you have not messaged yet, since they may write first', () => {
    const result = matchInboxReplies([row('Dana R.', 'hi')], [person('p1', 'Dana Reed')], [], [target('p1', 'cmp_t')]);
    expect(result.detections).toEqual([expect.objectContaining({ personId: 'p1', campaignId: 'cmp_t' })]);
  });

  it('does not watch a connected person who is in no campaign and was never messaged', () => {
    expect(matchInboxReplies([row('Dana R.', 'hi')], [person('p1', 'Dana Reed')], [], []).detections).toEqual([]);
  });

  it('uses the best-scoring campaign for a target who has not been messaged', () => {
    const result = matchInboxReplies([row('Dana R.', 'hi')], [person('p1', 'Dana Reed')], [], [target('p1', 'low', 10), target('p1', 'high', 90)]);
    expect(result.detections[0]?.campaignId).toBe('high');
  });
});

describe('matchConfirmedSends', () => {
  const TEXT = 'Hi Dana, I saw your post about the platform migration and would love to hear how the team approached the rollout.';
  const unconfirmed = (personId: string, text: string, over: Partial<Interaction> = {}): Interaction => ({
    id: `u_${personId}`, type: 'message_sent', personId, campaignId: 'cmp_1', text, approvalId: `apr_${personId}`,
    at: '2026-10-10T00:00:00.000Z', outcome: 'error', error: 'ambiguous', ...over,
  });
  const approval = (personId: string, settledAs: Approval['settledAs'] = 'unconfirmed'): Approval => ({
    id: `apr_${personId}`, kind: 'message', payload: { personId, profileSlug: personId, text: TEXT }, preview: TEXT,
    createdAt: '2026-10-10T00:00:00.000Z', settledAs,
  });
  const out = (name: string, snippet: string, over: Partial<InboxRow> = {}): InboxRow => row(name, snippet, { direction: 'out', ...over });
  const dana = person('p1', 'Dana Reed');
  const stillP1 = [{ personId: 'p1', name: 'Dana Reed' }];

  it('confirms when the latest outgoing preview equals the attempted text', () => {
    const result = matchConfirmedSends([out('Dana R.', TEXT)], [dana], [unconfirmed('p1', TEXT)], [approval('p1')]);
    expect(result.confirmed).toEqual([{ interactionId: 'u_p1', approvalId: 'apr_p1', personId: 'p1', campaignId: 'cmp_1', name: 'Dana Reed' }]);
    expect(result.stillUnconfirmed).toEqual([]);
  });

  it('accepts the unconfirmed error value as well as ambiguous', () => {
    const result = matchConfirmedSends([out('Dana R.', TEXT)], [dana], [unconfirmed('p1', TEXT, { error: 'unconfirmed' })], [approval('p1')]);
    expect(result.confirmed).toHaveLength(1);
  });

  it('tolerates whitespace and curly quote differences', () => {
    const text = 'Hi Dana, it\'s "great" to see the migration work, and I\'d love to hear how it went for the team.';
    const snippet = 'Hi  Dana, it\u2019s \u201Cgreat\u201D to see the migration work,\n and I\u2019d love to hear how it went for the team. ';
    const result = matchConfirmedSends([out('Dana R.', snippet)], [dana], [unconfirmed('p1', text)], [approval('p1')]);
    expect(result.confirmed).toHaveLength(1);
  });

  it('confirms a truncated preview that is a long enough prefix', () => {
    for (const ellipsis of ['\u2026', '...']) {
      const result = matchConfirmedSends([out('Dana R.', TEXT.slice(0, 60) + ellipsis)], [dana], [unconfirmed('p1', TEXT)], [approval('p1')]);
      expect(result.confirmed).toHaveLength(1);
      expect(result.stillUnconfirmed).toEqual([]);
    }
  });

  it('confirms a truncated preview of exactly 40 characters', () => {
    const result = matchConfirmedSends([out('Dana R.', TEXT.slice(0, 40) + '\u2026')], [dana], [unconfirmed('p1', TEXT)], [approval('p1')]);
    expect(result.confirmed).toHaveLength(1);
  });

  it('does not confirm a truncated prefix under 40 characters', () => {
    const result = matchConfirmedSends([out('Dana R.', TEXT.slice(0, 39) + '\u2026')], [dana], [unconfirmed('p1', TEXT)], [approval('p1')]);
    expect(result.confirmed).toEqual([]);
    expect(result.stillUnconfirmed).toEqual(stillP1);
  });

  it('does not confirm a non-truncated prefix', () => {
    const result = matchConfirmedSends([out('Dana R.', TEXT.slice(0, 60))], [dana], [unconfirmed('p1', TEXT)], [approval('p1')]);
    expect(result.confirmed).toEqual([]);
    expect(result.stillUnconfirmed).toEqual(stillP1);
  });

  it('does not confirm different text', () => {
    const result = matchConfirmedSends([out('Dana R.', 'Thanks for connecting, talk soon about the migration project.')], [dana], [unconfirmed('p1', TEXT)], [approval('p1')]);
    expect(result.confirmed).toEqual([]);
    expect(result.stillUnconfirmed).toEqual(stillP1);
  });

  it('does not confirm a truncated preview that differs from the text', () => {
    const result = matchConfirmedSends([out('Dana R.', TEXT.slice(0, 59) + 'X\u2026')], [dana], [unconfirmed('p1', TEXT)], [approval('p1')]);
    expect(result.confirmed).toEqual([]);
    expect(result.stillUnconfirmed).toEqual(stillP1);
  });

  it('does not confirm an incoming latest message, even if it equals the text', () => {
    const result = matchConfirmedSends([row('Dana R.', TEXT, { direction: 'in' })], [dana], [unconfirmed('p1', TEXT)], [approval('p1')]);
    expect(result.confirmed).toEqual([]);
    expect(result.stillUnconfirmed).toEqual(stillP1);
  });

  it('ignores group conversations', () => {
    const result = matchConfirmedSends([out('Dana R.', TEXT, { group: true })], [dana], [unconfirmed('p1', TEXT)], [approval('p1')]);
    expect(result.confirmed).toEqual([]);
    expect(result.stillUnconfirmed).toEqual(stillP1);
  });

  it('does not confirm when the person also has an OK send of the same text', () => {
    const earlier: Interaction = { id: 'ok1', type: 'message_sent', personId: 'p1', campaignId: 'cmp_1', text: `  ${TEXT}`, at: '2026-10-01T00:00:00.000Z', outcome: 'ok' };
    const result = matchConfirmedSends([out('Dana R.', TEXT)], [dana], [earlier, unconfirmed('p1', TEXT)], [approval('p1')]);
    expect(result.confirmed).toEqual([]);
    expect(result.stillUnconfirmed).toEqual(stillP1);
  });

  it('does not confirm when the person has a message sent outside the app with the same text, dated or not', () => {
    for (const dateKnown of [true, false]) {
      const outside: Interaction = { id: 'ext1', type: 'message_external', personId: 'p1', text: `${TEXT} `, at: '2026-10-11T00:00:00.000Z', outcome: 'ok', threadKey: 'msg_x', dateKnown };
      const result = matchConfirmedSends([out('Dana R.', TEXT)], [dana], [unconfirmed('p1', TEXT), outside], [approval('p1')]);
      expect(result.confirmed).toEqual([]);
      expect(result.stillUnconfirmed).toEqual(stillP1);
    }
  });

  it('still confirms when the outside message says something else', () => {
    const outside: Interaction = { id: 'ext1', type: 'message_external', personId: 'p1', text: 'Something else', at: '2026-10-11T00:00:00.000Z', outcome: 'ok' };
    const result = matchConfirmedSends([out('Dana R.', TEXT)], [dana], [unconfirmed('p1', TEXT), outside], [approval('p1')]);
    expect(result.confirmed).toHaveLength(1);
  });

  it('does not confirm when a later message_sent exists', () => {
    const later: Interaction = { id: 'ok2', type: 'message_sent', personId: 'p1', campaignId: 'cmp_1', text: 'Another message entirely.', at: '2026-10-11T00:00:00.000Z', outcome: 'ok' };
    const result = matchConfirmedSends([out('Dana R.', TEXT)], [dana], [unconfirmed('p1', TEXT), later], [approval('p1')]);
    expect(result.confirmed).toEqual([]);
  });

  it('does not confirm when the approval is not unconfirmed', () => {
    for (const approvals of [[approval('p1', 'sent')], [approval('p1', 'not_sent')], [{ ...approval('p1'), settledAs: undefined }], []]) {
      const result = matchConfirmedSends([out('Dana R.', TEXT)], [dana], [unconfirmed('p1', TEXT)], approvals);
      expect(result.confirmed).toEqual([]);
    }
  });

  it('does not confirm when the name also matches a person who is not tracked', () => {
    const other = person('p2', 'Dana Rios', { relationship: 'none' });
    const result = matchConfirmedSends([out('Dana R.', TEXT)], [dana, other], [unconfirmed('p1', TEXT)], [approval('p1')]);
    expect(result.confirmed).toEqual([]);
    expect(result.stillUnconfirmed).toEqual(stillP1);
  });

  it('does not confirm when two rows match the person', () => {
    const result = matchConfirmedSends([out('Dana R.', TEXT), out('Dana Reed', TEXT)], [dana], [unconfirmed('p1', TEXT)], [approval('p1')]);
    expect(result.confirmed).toEqual([]);
    expect(result.stillUnconfirmed).toEqual(stillP1);
  });

  it('does not confirm an error row whose error is something else', () => {
    const result = matchConfirmedSends([out('Dana R.', TEXT)], [dana], [unconfirmed('p1', TEXT, { error: 'timeout' })], [approval('p1')]);
    expect(result.confirmed).toEqual([]);
  });

  it('does not confirm an error row without text', () => {
    const { text: _text, ...bare } = unconfirmed('p1', TEXT);
    const result = matchConfirmedSends([out('Dana R.', TEXT)], [dana], [bare], [approval('p1')]);
    expect(result.confirmed).toEqual([]);
  });

  it('confirms several people independently', () => {
    const bo = person('p2', 'Bo Low');
    const result = matchConfirmedSends(
      [out('Dana R.', TEXT), out('Bo L.', 'something else')], [dana, bo],
      [unconfirmed('p1', TEXT), unconfirmed('p2', TEXT)], [approval('p1'), approval('p2')],
    );
    expect(result.confirmed.map((c) => c.personId)).toEqual(['p1']);
    expect(result.stillUnconfirmed).toEqual([{ personId: 'p2', name: 'Bo Low' }]);
  });
});
