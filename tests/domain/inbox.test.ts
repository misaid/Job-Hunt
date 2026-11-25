import { describe, expect, it } from 'vitest';
import { matchInboxReplies } from '../../src/domain/inbox.js';
import type { InboxRow } from '../../src/browser/parsers.js';
import type { Interaction, Person, Target } from '../../src/types.js';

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
