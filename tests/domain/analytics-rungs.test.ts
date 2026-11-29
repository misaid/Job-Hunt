import { describe, expect, it } from 'vitest';
import { attentionCounts, peopleNeedingAttention, todayRungs, type AnalyticsInput } from '../../src/domain/analytics.js';
import { DEFAULT_SETTINGS } from '../../src/config.js';
import type { Approval, Interaction, Job, Person, Target } from '../../src/types.js';

const NOW = new Date('2026-10-20T12:00:00.000Z');

const person = (n: number): Person => ({
  id: `per_${n}`, profileSlug: `p${n}`, name: `P${n}`, headline: 'Staff Engineer', company: 'Acme',
  profileUrl: `https://www.linkedin.com/in/p${n}`, degree: 2, relationship: 'none',
  discoveredAt: '2026-10-01T00:00:00.000Z', lastSeenAt: '2026-10-01T00:00:00.000Z',
});

const target = (personId: string, score: number, status: Target['status']): Target => ({
  campaignId: 'cmp_1', personId, score,
  scoreBreakdown: { functionRelevance: score, persona: 0, personaKind: 'other', degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: score },
  status, updatedAt: '2026-10-01T00:00:00.000Z',
});

const event = (type: Interaction['type'], personId: string, at: string, extra: Partial<Interaction> = {}): Interaction => ({
  id: `int_${type}_${personId}_${at}`, type, personId, campaignId: 'cmp_1', at, outcome: 'ok', ...extra,
});

const job = (n: number, postedAt: string | null = null): Job => ({
  id: `job_${n}`, postingId: `${n}`, title: `Engineer ${n}`, company: 'Acme', location: 'Edmonton',
  workplaceType: 'hybrid', url: `https://www.linkedin.com/jobs/view/${n}/`, postedText: '1 day ago',
  postedAt, status: 'new', firstSeenAt: '2026-10-01T00:00:00.000Z', lastSeenAt: '2026-10-01T00:00:00.000Z',
});

const state = (overrides: Partial<AnalyticsInput>): AnalyticsInput => ({
  campaigns: [{ id: 'cmp_1', company: 'Acme', roleTitle: 'SWE', jobDescription: '', status: 'active', createdAt: '2026-10-01T00:00:00.000Z' }],
  media: [
    ...[1, 2, 3, 4, 5].map((n) => ({ id: `med_p${n}`, kind: 'person' as const, key: `p${n}`, file: `media/people/p${n}.png`, capturedAt: '2026-10-01T00:00:00.000Z', source: 'search' as const })),
    { id: 'med_acme', kind: 'company' as const, key: 'acme', file: 'media/companies/acme.png', capturedAt: '2026-10-01T00:00:00.000Z', source: 'search' as const },
  ],
  jobs: [], people: [], targets: [], interactions: [], approvals: [], variants: [],
  settings: { ...DEFAULT_SETTINGS },
  ...overrides,
});

describe('todayRungs', () => {
  it('lists a connected target that has never been messaged', () => {
    const input = state({
      people: [person(1)],
      targets: [target('per_1', 60, 'connected')],
      interactions: [event('accept_detected', 'per_1', '2026-10-18T09:00:00.000Z')],
    });
    const [group] = todayRungs(input, NOW).groups;
    expect(group?.rung).toBe('accepted_not_messaged');
    expect(group?.entries[0]).toMatchObject({ personId: 'per_1', mediaKey: 'p1', at: '2026-10-18T09:00:00.000Z' });
  });

  it('leaves a person entry without a media key when no picture was captured', () => {
    const input = state({
      people: [person(1)],
      targets: [target('per_1', 60, 'connected')],
      interactions: [event('accept_detected', 'per_1', '2026-10-18T09:00:00.000Z')],
      media: [],
    });
    expect(todayRungs(input, NOW).groups[0]?.entries[0]?.mediaKey).toBeNull();
  });

  it('leaves a job entry without a company key when no logo was captured', () => {
    const input = state({ jobs: [job(1)], media: [] });
    const jobs = todayRungs(input, NOW).groups.find((group) => group.rung === 'new_jobs');
    expect(jobs?.entries[0]?.mediaKey).toBeNull();
  });

  it('does not list a connected target that was messaged after accepting', () => {
    const input = state({
      people: [person(1)],
      targets: [target('per_1', 60, 'connected')],
      interactions: [
        event('accept_detected', 'per_1', '2026-10-18T09:00:00.000Z'),
        event('message_sent', 'per_1', '2026-10-18T10:00:00.000Z'),
      ],
    });
    expect(todayRungs(input, NOW).groups[0]?.entries).toEqual([]);
  });

  it('lists a recent reply and drops one that was already followed up', () => {
    const replied = state({
      people: [person(1)],
      interactions: [event('reply_logged', 'per_1', '2026-10-19T09:00:00.000Z')],
    });
    expect(todayRungs(replied, NOW).groups[1]?.entries[0]).toMatchObject({ personId: 'per_1' });

    const followedUp = state({
      people: [person(1)],
      interactions: [
        event('reply_logged', 'per_1', '2026-10-19T09:00:00.000Z'),
        event('message_sent', 'per_1', '2026-10-19T10:00:00.000Z'),
      ],
    });
    expect(todayRungs(followedUp, NOW).groups[1]?.entries).toEqual([]);
  });

  it('drops a reply only after an explicit reply_cleared marker', () => {
    const cleared = state({
      people: [person(1)],
      targets: [target('per_1', 60, 'messaged')],
      interactions: [
        event('reply_logged', 'per_1', '2026-10-19T09:00:00.000Z'),
        event('reply_cleared', 'per_1', '2026-10-19T10:00:00.000Z'),
      ],
    });
    expect(todayRungs(cleared, NOW).groups[1]?.entries).toEqual([]);

    // A follow-up send rewrites the target to `messaged`; that alone must not
    // hide the reply. Only the marker (or an outbound answer) does.
    const stillWaiting = state({
      people: [person(1)],
      targets: [target('per_1', 60, 'messaged')],
      interactions: [event('reply_logged', 'per_1', '2026-10-19T09:00:00.000Z')],
    });
    expect(todayRungs(stillWaiting, NOW).groups[1]?.entries).toHaveLength(1);
  });

  it('keeps a prepared draft however old its approval is', () => {
    const approval: Approval = {
      id: 'apr_1', kind: 'message',
      payload: { personId: 'per_1', profileSlug: 'p1', text: 'hi' },
      preview: 'hi', createdAt: '2026-10-19T11:00:00.000Z',
    };
    const input = state({
      people: [person(1)],
      approvals: [approval],
      interactions: [event('message_prepared', 'per_1', '2026-10-19T11:00:00.000Z', { approvalId: 'apr_1' })],
    });
    const [group] = todayRungs(input, NOW).groups.slice(2, 3);
    expect(group?.rung).toBe('drafted_unsent');
    expect(group?.entries).toHaveLength(1);
  });

  it('keeps a draft that predates any approval record', () => {
    const input = state({
      people: [person(1)],
      interactions: [event('message_prepared', 'per_1', '2026-10-20T11:00:00.000Z')],
    });
    const [group] = todayRungs(input, NOW).groups.slice(2, 3);
    expect(group?.entries[0]).toMatchObject({ personId: 'per_1', detail: 'Draft saved, review it again before sending' });
  });

  it('does not list a draft whose send succeeded later', () => {
    const input = state({
      people: [person(1)],
      interactions: [
        event('message_prepared', 'per_1', '2026-10-20T11:00:00.000Z'),
        event('message_sent', 'per_1', '2026-10-20T11:05:00.000Z'),
      ],
    });
    expect(todayRungs(input, NOW).groups[2]?.entries).toEqual([]);
  });

  it('drops a draft that was explicitly cleared', () => {
    const cleared = state({
      people: [person(1)],
      interactions: [
        event('message_prepared', 'per_1', '2026-10-20T11:00:00.000Z'),
        event('draft_cleared', 'per_1', '2026-10-20T11:05:00.000Z'),
      ],
    });
    expect(todayRungs(cleared, NOW).groups[2]?.entries).toEqual([]);

    // A clear from before the draft was prepared cannot hide the new draft.
    const staleClear = state({
      people: [person(1)],
      interactions: [
        event('draft_cleared', 'per_1', '2026-10-20T10:00:00.000Z'),
        event('message_prepared', 'per_1', '2026-10-20T11:00:00.000Z'),
      ],
    });
    expect(todayRungs(staleClear, NOW).groups[2]?.entries).toHaveLength(1);
  });

  it('lists new jobs newest first with the company logo key', () => {
    const input = state({ jobs: [job(1, '2026-10-10T00:00:00.000Z'), job(2, '2026-10-18T00:00:00.000Z')] });
    const group = todayRungs(input, NOW).groups.find((candidate) => candidate.rung === 'new_jobs');
    expect(group?.entries.map((entry) => entry.jobId)).toEqual(['job_2', 'job_1']);
    expect(group?.entries[0]?.mediaKey).toBe('acme');
  });

  it('uses a flat threshold below five targets and a percentile at five or more', () => {
    const small = state({
      people: [person(1), person(2)],
      targets: [target('per_1', 25, 'new'), target('per_2', 15, 'new')],
    });
    expect(todayRungs(small, NOW).groups[4]?.entries.map((entry) => entry.score)).toEqual([25]);

    const large = state({
      people: [1, 2, 3, 4, 5].map(person),
      targets: [10, 20, 30, 40, 50].map((score, index) => target(`per_${index + 1}`, score, 'new')),
    });
    // 70th percentile of [10,20,30,40,50] is 40, so only 40 and 50 qualify.
    expect(todayRungs(large, NOW).groups[4]?.entries.map((entry) => entry.score)).toEqual([50, 40]);
  });

  it('counts unused approvals of any age and ignores used and canceled ones', () => {
    const approvals: Approval[] = [
      { id: 'apr_live', kind: 'invite', payload: { personId: 'per_1', profileSlug: 'p1' }, preview: '', createdAt: '2026-10-20T11:55:00.000Z', expiresAt: '2026-10-20T12:10:00.000Z' },
      { id: 'apr_dead', kind: 'invite', payload: { personId: 'per_2', profileSlug: 'p2' }, preview: '', createdAt: '2026-10-20T10:00:00.000Z', expiresAt: '2026-10-20T10:15:00.000Z' },
      { id: 'apr_used', kind: 'invite', payload: { personId: 'per_3', profileSlug: 'p3' }, preview: '', createdAt: '2026-10-20T11:55:00.000Z', expiresAt: '2026-10-20T12:10:00.000Z', usedAt: '2026-10-20T11:56:00.000Z' },
      { id: 'apr_canceled', kind: 'invite', payload: { personId: 'per_4', profileSlug: 'p4' }, preview: '', createdAt: '2026-10-20T11:55:00.000Z', expiresAt: '2026-10-20T12:10:00.000Z', canceledAt: '2026-10-20T11:56:00.000Z' },
    ];
    expect(todayRungs(state({ approvals }), NOW).pendingApprovals).toBe(2);
  });

  it('surfaces a connected person whose last message is older than the follow-up window', () => {
    const input = state({
      people: [{ ...person(1), relationship: 'connected' }],
      targets: [{ ...target('per_1', 50, 'messaged') }],
      interactions: [event('message_sent', 'per_1', '2026-10-01T12:00:00.000Z')],
    });
    const group = todayRungs(input, NOW).groups.find((candidate) => candidate.rung === 'followups_due');
    expect(group?.entries[0]).toMatchObject({ personId: 'per_1', campaignId: 'cmp_1' });
  });

  describe('a message sent outside the app counts as contact', () => {
    const rung = (input: AnalyticsInput, key: string) => todayRungs(input, NOW).groups.find((group) => group.rung === key)?.entries ?? [];
    const outside = (personId: string, at: string, dateKnown: boolean | 'missing' = true) => {
      const { campaignId: _campaign, ...rest } = event('message_external', personId, at, dateKnown === 'missing' ? {} : { dateKnown });
      return rest as Interaction;
    };

    it('takes an accepted connection off "accepted, message them"', () => {
      const input = state({
        people: [{ ...person(1), relationship: 'connected' }],
        targets: [target('per_1', 60, 'connected')],
        interactions: [event('accept_detected', 'per_1', '2026-10-18T09:00:00.000Z'), outside('per_1', '2026-10-18T10:00:00.000Z')],
      });
      expect(rung(input, 'accepted_not_messaged')).toEqual([]);
    });

    it('stops a reply waiting once you answered it on LinkedIn', () => {
      const input = state({
        people: [person(1)],
        interactions: [event('reply_logged', 'per_1', '2026-10-19T09:00:00.000Z'), outside('per_1', '2026-10-19T10:00:00.000Z')],
      });
      expect(rung(input, 'replied_awaiting')).toEqual([]);
    });

    it('keeps a reply waiting when the outside message is older than the reply', () => {
      const input = state({
        people: [person(1)],
        interactions: [outside('per_1', '2026-10-19T08:00:00.000Z'), event('reply_logged', 'per_1', '2026-10-19T09:00:00.000Z')],
      });
      expect(rung(input, 'replied_awaiting')).toHaveLength(1);
    });

    it('is not contact at all when its date is unknown: the person stays queued and no follow-up clock starts', () => {
      for (const known of [false, 'missing'] as const) {
        const accepted = state({
          people: [{ ...person(1), relationship: 'connected' }],
          targets: [target('per_1', 60, 'connected')],
          interactions: [event('accept_detected', 'per_1', '2026-10-18T09:00:00.000Z'), outside('per_1', '2026-10-19T10:00:00.000Z', known)],
        });
        expect(rung(accepted, 'accepted_not_messaged')).toHaveLength(1);
        const replied = state({
          people: [person(1)],
          interactions: [event('reply_logged', 'per_1', '2026-10-19T09:00:00.000Z'), outside('per_1', '2026-10-19T10:00:00.000Z', known)],
        });
        expect(rung(replied, 'replied_awaiting')).toHaveLength(1);
        const followUp = state({
          people: [{ ...person(1), relationship: 'connected' }],
          targets: [target('per_1', 50, 'messaged')],
          interactions: [event('message_sent', 'per_1', '2026-10-01T12:00:00.000Z'), outside('per_1', '2026-10-19T12:00:00.000Z', known)],
        });
        expect(rung(followUp, 'followups_due')).toHaveLength(1);
      }
    });

    it('holds off a follow-up while the outside message is recent, and makes one due once it is old enough', () => {
      const base = {
        people: [{ ...person(1), relationship: 'connected' as const }],
        targets: [target('per_1', 50, 'messaged')],
      };
      const old = event('message_sent', 'per_1', '2026-10-01T12:00:00.000Z');
      expect(rung(state({ ...base, interactions: [old] }), 'followups_due')).toHaveLength(1);
      expect(rung(state({ ...base, interactions: [old, outside('per_1', '2026-10-18T12:00:00.000Z')] }), 'followups_due')).toEqual([]);
      expect(rung(state({ ...base, interactions: [outside('per_1', '2026-10-05T12:00:00.000Z')] }), 'followups_due')).toHaveLength(1);
    });
  });

  it('exposes the rungs in order even when they are empty', () => {
    const payload = todayRungs(state({}), NOW);
    expect(payload.groups.map((group) => group.rung)).toEqual([
      'accepted_not_messaged', 'replied_awaiting', 'drafted_unsent', 'new_jobs', 'high_score_uncontacted', 'followups_due',
    ]);
    expect(payload.groups.every((group) => group.entries.length === 0)).toBe(true);
  });

  it('exposes every tracked person with their company and latest activity for the All directory', () => {
    const input = state({
      people: [person(1)],
      targets: [target('per_1', 60, 'messaged')],
      interactions: [event('message_sent', 'per_1', '2026-10-18T09:00:00.000Z', { text: 'Hi P1' })],
    });
    expect(todayRungs(input, NOW).directory).toEqual([{
      personId: 'per_1', title: 'P1', subtitle: 'Staff Engineer · Acme', company: 'Acme',
      at: '2026-10-18T09:00:00.000Z', mediaKey: 'p1',
    }]);
  });
});

describe('detected replies in the replied_awaiting rung', () => {
  const replied = (input: AnalyticsInput) => todayRungs(input, NOW).groups.find((g) => g.rung === 'replied_awaiting')?.entries ?? [];
  const base = (extra: Interaction[]) => state({
    people: [{ ...person(1), relationship: 'connected' }],
    targets: [target('per_1', 60, 'messaged')],
    interactions: [event('message_sent', 'per_1', '2026-10-18T00:00:00.000Z'), ...extra],
  });

  it('lists a reply found in the inbox list as waiting, labelled as not opened, with its snippet', () => {
    const entries = replied(base([event('reply_detected', 'per_1', '2026-10-19T00:00:00.000Z', { text: 'Happy to chat', dateLabel: 'Oct 19' })]));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ personId: 'per_1', detail: 'New reply, not opened', subtitle: 'Happy to chat' });
  });

  it('stops waiting once you answer it or clear it', () => {
    expect(replied(base([event('reply_detected', 'per_1', '2026-10-19T00:00:00.000Z', { text: 'x' }), event('message_sent', 'per_1', '2026-10-19T06:00:00.000Z')]))).toHaveLength(0);
    expect(replied(base([event('reply_detected', 'per_1', '2026-10-19T00:00:00.000Z', { text: 'x' }), event('reply_cleared', 'per_1', '2026-10-19T06:00:00.000Z')]))).toHaveLength(0);
  });

  it('prefers a logged reply over a detected one, and drops the not-opened label', () => {
    const entries = replied(base([
      event('reply_detected', 'per_1', '2026-10-19T00:00:00.000Z', { text: 'x' }),
      event('reply_logged', 'per_1', '2026-10-19T02:00:00.000Z', { text: 'Happy to chat' }),
    ]));
    expect(entries).toHaveLength(1);
    expect(entries[0]?.detail).toBeUndefined();
  });

  it('drops the not-opened label once the thread has been read after the reply was detected', () => {
    const read = state({
      people: [{ ...person(1), relationship: 'connected', thread: { readAt: '2026-10-19T03:00:00.000Z', messages: [{ direction: 'in', text: 'Happy to chat' }] } }],
      targets: [target('per_1', 60, 'messaged')],
      interactions: [event('message_sent', 'per_1', '2026-10-18T00:00:00.000Z'), event('reply_detected', 'per_1', '2026-10-19T00:00:00.000Z', { text: 'Happy to chat' })],
    });
    const entries = todayRungs(read, NOW).groups.find((g) => g.rung === 'replied_awaiting')?.entries ?? [];
    expect(entries).toHaveLength(1);
    expect(entries[0]?.detail).toBe('Thread read, your turn');
  });

  it('stops waiting when the thread read after the reply ends with your own message, even one sent outside the app with no known date', () => {
    const answered = (messages: Array<{ direction: 'in' | 'out'; text: string }>, readAt = '2026-10-19T03:00:00.000Z') => state({
      people: [{ ...person(1), relationship: 'connected', thread: { readAt, messages } }],
      targets: [target('per_1', 60, 'messaged')],
      interactions: [
        event('message_sent', 'per_1', '2026-10-18T00:00:00.000Z'),
        event('reply_detected', 'per_1', '2026-10-19T00:00:00.000Z', { text: 'Can you forward your resume?' }),
        event('message_external', 'per_1', '2026-10-19T03:00:00.000Z', { text: 'Resume attached', dateKnown: false }),
      ],
    });
    const mine = [{ direction: 'in' as const, text: 'Can you forward your resume?' }, { direction: 'out' as const, text: 'Resume attached' }];
    expect(todayRungs(answered(mine), NOW).groups.find((g) => g.rung === 'replied_awaiting')?.entries ?? []).toHaveLength(0);
    // Their message is the last one, or the thread was read before the reply arrived: still your turn.
    expect(todayRungs(answered([...mine, { direction: 'in', text: 'Thanks' }]), NOW).groups.find((g) => g.rung === 'replied_awaiting')?.entries ?? []).toHaveLength(1);
    expect(todayRungs(answered(mine, '2026-10-18T12:00:00.000Z'), NOW).groups.find((g) => g.rung === 'replied_awaiting')?.entries ?? []).toHaveLength(1);
  });

  it('keeps the not-opened label when a newer reply was detected after the last read', () => {
    const stale = state({
      people: [{ ...person(1), relationship: 'connected', thread: { readAt: '2026-10-19T00:00:00.000Z', messages: [] } }],
      targets: [target('per_1', 60, 'messaged')],
      interactions: [event('message_sent', 'per_1', '2026-10-18T00:00:00.000Z'), event('reply_detected', 'per_1', '2026-10-19T06:00:00.000Z', { text: 'Another' })],
    });
    expect(todayRungs(stale, NOW).groups.find((g) => g.rung === 'replied_awaiting')?.entries[0]?.detail).toBe('New reply, not opened');
  });
});

describe('archived campaigns', () => {
  const ARCHIVED = '2026-10-10T00:00:00.000Z';
  const campaign = (id: string, archivedAt?: string) => ({
    id, company: 'Acme', roleTitle: 'SWE', jobDescription: '', status: 'active' as const, createdAt: '2026-10-01T00:00:00.000Z',
    ...(archivedAt === undefined ? {} : { archivedAt }),
  });
  const entries = (input: AnalyticsInput, rung: string) => todayRungs(input, NOW).groups.find((g) => g.rung === rung)?.entries ?? [];
  const approval: Approval = {
    id: 'apr_1', kind: 'message', payload: { personId: 'per_1', profileSlug: 'p1', text: 'hi' },
    preview: 'hi', createdAt: '2026-10-20T11:50:00.000Z', expiresAt: '2026-10-20T12:30:00.000Z',
  };

  // One person waiting on every rung at once.
  const waiting = (campaigns = [campaign('cmp_1')], targets = [target('per_1', 90, 'new')]): AnalyticsInput => state({
    campaigns,
    people: [{ ...person(1), relationship: 'connected' }],
    targets,
    approvals: [approval],
    interactions: [
      event('accept_detected', 'per_1', '2026-10-01T09:00:00.000Z'),
      event('reply_logged', 'per_1', '2026-10-18T09:00:00.000Z'),
      event('message_prepared', 'per_1', '2026-10-20T11:50:00.000Z', { approvalId: 'apr_1' }),
    ],
  });

  it('shows the person on the rungs while the campaign is live (control)', () => {
    const input = waiting();
    expect(entries(input, 'accepted_not_messaged')).toHaveLength(1);
    expect(entries(input, 'replied_awaiting')).toHaveLength(1);
    expect(entries(input, 'drafted_unsent')).toHaveLength(1);
  });

  it('takes a person off every rung when their only campaign is archived', () => {
    const input = waiting([campaign('cmp_1', ARCHIVED)]);
    for (const rung of ['accepted_not_messaged', 'replied_awaiting', 'drafted_unsent', 'followups_due', 'high_score_uncontacted']) {
      expect(entries(input, rung)).toEqual([]);
    }
  });

  it('takes a due follow-up off Today when its campaign is archived', () => {
    const base = state({
      campaigns: [campaign('cmp_1')],
      people: [{ ...person(1), relationship: 'connected' }],
      targets: [target('per_1', 50, 'messaged')],
      interactions: [event('message_sent', 'per_1', '2026-10-01T12:00:00.000Z')],
    });
    expect(entries(base, 'followups_due')).toHaveLength(1);
    expect(entries({ ...base, campaigns: [campaign('cmp_1', ARCHIVED)] }, 'followups_due')).toEqual([]);
  });

  it('keeps a person who is also a target in a live campaign, linked to the live one', () => {
    const live = { ...target('per_1', 90, 'new'), campaignId: 'cmp_2' };
    const input = waiting([campaign('cmp_1', ARCHIVED), campaign('cmp_2')], [target('per_1', 90, 'new'), live]);
    expect(entries(input, 'replied_awaiting')[0]).toMatchObject({ personId: 'per_1', campaignId: 'cmp_2' });
    expect(entries(input, 'drafted_unsent')[0]).toMatchObject({ personId: 'per_1', campaignId: 'cmp_2' });
    expect(entries(input, 'accepted_not_messaged')[0]).toMatchObject({ personId: 'per_1', campaignId: 'cmp_2' });
  });

  it('does not hide a person who is not a target anywhere', () => {
    const input = waiting([campaign('cmp_1', ARCHIVED)], []);
    expect(entries(input, 'replied_awaiting')).toHaveLength(1);
  });

  it('counts a person once even when they wait in several queues', () => {
    const input = waiting();
    const rows = attentionCounts(input, NOW).reduce((sum, row) => sum + row.count, 0);
    expect(rows).toBeGreaterThan(1);
    expect(peopleNeedingAttention(input, NOW)).toBe(1);
  });

  it('counts archived-campaign people out of the attention badges too', () => {
    const live = attentionCounts(waiting(), NOW).reduce((sum, row) => sum + row.count, 0);
    const archived = attentionCounts(waiting([campaign('cmp_1', ARCHIVED)]), NOW).reduce((sum, row) => sum + row.count, 0);
    expect(live).toBeGreaterThan(0);
    expect(archived).toBe(0);
  });
});

describe('drafted and accepted rung entries', () => {
  const entries = (input: AnalyticsInput, rung: string) => todayRungs(input, NOW).groups.find((g) => g.rung === rung)?.entries ?? [];

  it('does not list a person whose only prepared item is a connection invite', () => {
    const input = state({
      people: [person(1)],
      interactions: [event('invite_prepared', 'per_1', '2026-10-20T11:00:00.000Z')],
    });
    expect(entries(input, 'drafted_unsent')).toHaveLength(0);
  });

  it('still lists a person with a prepared invite and a prepared message', () => {
    const input = state({
      people: [person(1)],
      interactions: [
        event('invite_prepared', 'per_1', '2026-10-20T10:00:00.000Z'),
        event('message_prepared', 'per_1', '2026-10-20T11:00:00.000Z'),
      ],
    });
    expect(entries(input, 'drafted_unsent')).toHaveLength(1);
  });

  it('stamps acceptedAt when the accept was detected', () => {
    const input = state({
      people: [{ ...person(1), relationship: 'connected' }],
      interactions: [event('accept_detected', 'per_1', '2026-10-18T09:00:00.000Z')],
    });
    expect(entries(input, 'accepted_not_messaged')[0]).toMatchObject({ acceptedAt: '2026-10-18T09:00:00.000Z' });
  });

  it('leaves acceptedAt off a connection nobody saw accept', () => {
    const input = state({ people: [{ ...person(1), relationship: 'connected' }] });
    const [entry] = entries(input, 'accepted_not_messaged');
    expect(entry).toBeDefined();
    expect(entry).not.toHaveProperty('acceptedAt');
  });
});
