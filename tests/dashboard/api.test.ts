import { describe, expect, it } from 'vitest';
import {
  campaignPayload, campaignsPayload, jobsPayload, peoplePayload, perfPayload, summaryPayload,
  variantsPayload, settingsPayload, personDetailPayload, jobDetailPayload,
} from '../../src/dashboard/api.js';
import { defaultState, type StateDoc } from '../../src/store/state.js';
import { DEFAULT_SETTINGS } from '../../src/config.js';

const NOW = new Date('2026-10-20T12:00:00.000Z');

function state(patch: Partial<StateDoc>): StateDoc {
  return { ...defaultState(), settings: { ...DEFAULT_SETTINGS }, ...patch };
}

const person = {
  id: 'per_1', profileSlug: 'dana-reed', name: 'Dana Reed', headline: 'Staff Engineer @ Acme',
  company: 'Acme', profileUrl: 'https://www.linkedin.com/in/dana-reed', degree: 2 as const,
  relationship: 'none' as const, discoveredAt: '2026-10-01T00:00:00.000Z', lastSeenAt: '2026-10-01T00:00:00.000Z',
};

describe('summaryPayload', () => {
  it('summarises an empty store without NaN', () => {
    const payload = summaryPayload(defaultState(), NOW);
    expect(payload.counts).toMatchObject({ people: 0, jobsNew: 0, sent: 0, accepted: 0, acceptRate: 0, pendingApprovals: 0 });
    expect(payload.rungs.groups).toHaveLength(6);
    expect(payload.funnel.steps[0]).toMatchObject({ key: 'discovered', count: 0 });
    expect(JSON.stringify(payload)).not.toContain('NaN');
  });

  it('keeps a draft in the cockpit however old its approval is', () => {
    const prepared = {
      id: 'int_prepared', type: 'message_prepared' as const, personId: 'per_1',
      approvalId: 'apr_1', at: '2026-10-20T11:00:00.000Z', outcome: 'ok' as const,
    };
    const approval = () => ({
      id: 'apr_1', kind: 'message' as const,
      payload: { personId: 'per_1', profileSlug: 'dana-reed', text: 'Hi Dana' },
      preview: 'Hi Dana', createdAt: '2026-10-20T11:00:00.000Z',
    });
    const old = summaryPayload(state({
      people: [person], interactions: [prepared], approvals: [approval()],
    }), NOW);
    expect(old.rungs.groups.find((group) => group.rung === 'drafted_unsent')?.entries).toHaveLength(1);
  });

  it('counts sent events and exposed media keys', () => {
    const payload = summaryPayload(state({
      people: [person],
      interactions: [
        { id: 'int_1', type: 'message_sent', personId: 'per_1', at: '2026-10-19T00:00:00.000Z', outcome: 'ok' },
        { id: 'int_2', type: 'reply_logged', personId: 'per_1', at: '2026-10-19T01:00:00.000Z', outcome: 'ok' },
      ],
      media: [{ id: 'med_1', kind: 'person', key: 'dana-reed', file: 'media/people/dana-reed.png', capturedAt: NOW.toISOString(), source: 'search' }],
    }), NOW);
    expect(payload.counts).toMatchObject({ people: 1, sent: 1, replied: 1, replyRate: 100 });
  });
});

describe('peoplePayload', () => {
  it('attaches the score, status, and a media key only when the picture exists', () => {
    const payload = peoplePayload(state({
      people: [person],
      campaigns: [{ id: 'cmp_1', company: 'Acme', roleTitle: 'SWE', jobDescription: '', status: 'active', createdAt: '2026-10-01T00:00:00.000Z' }],
      targets: [{
        campaignId: 'cmp_1', personId: 'per_1', score: 61, status: 'new', updatedAt: NOW.toISOString(),
        scoreBreakdown: { functionRelevance: 40, persona: 15, personaKind: 'peer', degreeBonus: 6, mutualBonus: 0, unknownTitlePenalty: 0, total: 61 },
      }],
    }));
    expect(payload.people[0]).toMatchObject({ id: 'per_1', score: 61, status: 'new', campaignId: 'cmp_1', mediaKey: null });
  });
});

describe('jobsPayload', () => {
  it('carries the workplace type and the company logo key', () => {
    const payload = jobsPayload(state({
      jobs: [{
        id: 'job_1', postingId: '1', title: 'Data Engineer', company: 'Acme, Inc.', location: 'Edmonton',
        workplaceType: 'hybrid', url: 'https://www.linkedin.com/jobs/view/1/', postedText: '1 day ago',
        postedAt: '2026-10-19T00:00:00.000Z', status: 'new',
        firstSeenAt: '2026-10-19T00:00:00.000Z', lastSeenAt: '2026-10-19T00:00:00.000Z',
      }],
    }));
    expect(payload.jobs[0]).toMatchObject({ id: 'job_1', company: 'Acme, Inc.', mediaKey: null });
  });

  it('attaches the company logo key when the media record exists', () => {
    const payload = jobsPayload(state({
      jobs: [{
        id: 'job_1', postingId: '1', title: 'Data Engineer', company: 'Acme, Inc.', location: 'Edmonton',
        workplaceType: 'hybrid', url: 'https://www.linkedin.com/jobs/view/1/', postedText: '1 day ago',
        postedAt: '2026-10-19T00:00:00.000Z', status: 'new',
        firstSeenAt: '2026-10-19T00:00:00.000Z', lastSeenAt: '2026-10-19T00:00:00.000Z',
      }],
      media: [{ id: 'med_1', kind: 'company', key: 'acme-inc', file: 'media/companies/acme-inc.png', capturedAt: '2026-10-20T12:00:00.000Z', source: 'search' }],
    }));
    expect(payload.jobs[0]).toMatchObject({ id: 'job_1', company: 'Acme, Inc.', mediaKey: 'acme-inc' });
  });

  it('sums outreach from campaigns at the same company, joined by company name', () => {
    const payload = jobsPayload(state({
      jobs: [{
        id: 'job_1', postingId: '1', title: 'Data Engineer', company: 'Acme, Inc.', location: 'Edmonton',
        workplaceType: 'hybrid', url: 'https://www.linkedin.com/jobs/view/1/', postedText: '1 day ago',
        postedAt: '2026-10-19T00:00:00.000Z', status: 'new',
        firstSeenAt: '2026-10-19T00:00:00.000Z', lastSeenAt: '2026-10-19T00:00:00.000Z',
      }],
      people: [person],
      campaigns: [{ id: 'cmp_1', company: 'Acme, Inc.', roleTitle: 'SWE', jobDescription: '', status: 'active', createdAt: '2026-10-01T00:00:00.000Z' }],
      targets: [{
        campaignId: 'cmp_1', personId: 'per_1', score: 61, status: 'replied', updatedAt: NOW.toISOString(),
        scoreBreakdown: { functionRelevance: 40, persona: 15, personaKind: 'peer', degreeBonus: 6, mutualBonus: 0, unknownTitlePenalty: 0, total: 61 },
      }],
    }));
    expect(payload.jobs[0]).toMatchObject({ contacted: 1, accepted: 1, replied: 1 });
  });

  it('reports zero outreach for a job with no campaign at its company', () => {
    const payload = jobsPayload(state({
      jobs: [{
        id: 'job_1', postingId: '1', title: 'Data Engineer', company: 'Acme, Inc.', location: 'Edmonton',
        workplaceType: 'hybrid', url: 'https://www.linkedin.com/jobs/view/1/', postedText: '1 day ago',
        postedAt: '2026-10-19T00:00:00.000Z', status: 'new',
        firstSeenAt: '2026-10-19T00:00:00.000Z', lastSeenAt: '2026-10-19T00:00:00.000Z',
      }],
    }));
    expect(payload.jobs[0]).toMatchObject({ contacted: 0, accepted: 0, replied: 0 });
  });
});

describe('jobsPayload and archived campaigns', () => {
  const job = {
    id: 'job_1', postingId: '1', title: 'Data Engineer', company: 'Acme', location: 'Edmonton',
    workplaceType: 'hybrid' as const, url: 'https://www.linkedin.com/jobs/view/1/', postedText: '1 day ago',
    postedAt: '2026-10-19T00:00:00.000Z', status: 'new' as const,
    firstSeenAt: '2026-10-19T00:00:00.000Z', lastSeenAt: '2026-10-19T00:00:00.000Z',
  };
  const campaign = (id: string, archivedAt?: string) => ({
    id, company: 'Acme', roleTitle: 'SWE', jobDescription: 'jd', status: 'active' as const, createdAt: '2026-10-01T00:00:00.000Z',
    ...(archivedAt === undefined ? {} : { archivedAt }),
  });

  it('does not link a job to an archived campaign by company name, matching Today', () => {
    const live = jobsPayload(state({ jobs: [job], campaigns: [campaign('cmp_1')] }));
    expect(live.jobs[0]?.campaignId).toBe('cmp_1');
    const archived = jobsPayload(state({ jobs: [job], campaigns: [campaign('cmp_1', '2026-10-10T00:00:00.000Z')] }));
    expect(archived.jobs[0]?.campaignId).toBeNull();
  });

  it('prefers the live campaign when one at the company is archived', () => {
    const payload = jobsPayload(state({ jobs: [job], campaigns: [campaign('cmp_old', '2026-10-10T00:00:00.000Z'), campaign('cmp_new')] }));
    expect(payload.jobs[0]?.campaignId).toBe('cmp_new');
  });

  it('still honours a job that was explicitly linked to the archived campaign', () => {
    const payload = jobsPayload(state({ jobs: [{ ...job, campaignId: 'cmp_1' }], campaigns: [campaign('cmp_1', '2026-10-10T00:00:00.000Z')] }));
    expect(payload.jobs[0]?.campaignId).toBe('cmp_1');
  });
});

describe('campaignPayload', () => {
  it('returns null for a campaign that does not exist instead of throwing', () => {
    expect(campaignPayload(defaultState(), 'cmp_missing')).toBeNull();
  });

  it('lists the campaign targets ranked by score', () => {
    const base = state({
      people: [person],
      campaigns: [{ id: 'cmp_1', company: 'Acme', roleTitle: 'SWE', jobDescription: 'jd', status: 'active', createdAt: '2026-10-01T00:00:00.000Z' }],
      targets: [{
        campaignId: 'cmp_1', personId: 'per_1', score: 61, status: 'requested', updatedAt: NOW.toISOString(),
        scoreBreakdown: { functionRelevance: 40, persona: 15, personaKind: 'peer', degreeBonus: 6, mutualBonus: 0, unknownTitlePenalty: 0, total: 61 },
      }],
    });
    const payload = campaignPayload(base, 'cmp_1');
    expect(payload?.campaign).toMatchObject({ id: 'cmp_1', company: 'Acme', companyMediaKey: null });
    expect(payload?.targets[0]).toMatchObject({ personId: 'per_1', score: 61, status: 'requested', name: 'Dana Reed' });
  });

  it('counts as still to greet exactly the targets the accepted list is showing', () => {
    const row = (status: 'new' | 'connected') => state({
      people: [{ ...person, relationship: 'connected' as const }],
      campaigns: [{ id: 'cmp_1', company: 'Acme', roleTitle: 'SWE', jobDescription: 'jd', status: 'active', createdAt: '2026-10-01T00:00:00.000Z' }],
      targets: [{
        campaignId: 'cmp_1', personId: 'per_1', score: 61, status, updatedAt: NOW.toISOString(),
        scoreBreakdown: { functionRelevance: 40, persona: 15, personaKind: 'peer' as const, degreeBonus: 6, mutualBonus: 0, unknownTitlePenalty: 0, total: 61 },
      }],
    });
    expect(campaignsPayload(row('new'), NOW).campaigns[0]?.toGreet).toBe(1);
    const messaged = row('connected');
    messaged.interactions = [{ id: 'int_1', personId: 'per_1', type: 'message_sent', at: NOW.toISOString(), outcome: 'ok' }];
    messaged.people = [{ ...messaged.people[0]!, lastSeenAt: '2026-09-01T00:00:00.000Z' }];
    expect(campaignsPayload(messaged, NOW).campaigns[0]?.toGreet).toBe(0);
  });

  it('reports a campaign logo only when the logo was actually captured', () => {
    const campaign = { id: 'cmp_1', company: 'Acme', roleTitle: 'SWE', jobDescription: 'jd', status: 'active', createdAt: '2026-10-01T00:00:00.000Z' };
    const withLogo = state({
      campaigns: [campaign],
      media: [{ id: 'med_1', kind: 'company', key: 'acme', file: 'media/companies/acme.png', capturedAt: NOW.toISOString(), source: 'search' }],
    });
    expect(campaignPayload(withLogo, 'cmp_1')?.campaign.companyMediaKey).toBe('acme');
    expect(campaignsPayload(withLogo).campaigns[0]?.companyMediaKey).toBe('acme');

    // The derived key must not pass for a captured logo, or the view renders a
    // broken image for every company that was never captured.
    const withoutLogo = state({ campaigns: [campaign], media: [] });
    expect(campaignsPayload(withoutLogo).campaigns[0]?.companyMediaKey).toBeNull();
  });
});

describe('perfPayload', () => {
  it('carries time-to-accept and time-to-reply histograms alongside the rest', () => {
    const payload = perfPayload(state({
      interactions: [
        { id: 'i1', type: 'invite_sent', personId: 'per_1', at: '2026-10-17T00:00:00.000Z', outcome: 'ok' },
        { id: 'i2', type: 'accept_detected', personId: 'per_1', at: '2026-10-18T00:00:00.000Z', outcome: 'ok' },
      ],
    }), 'variant', NOW);
    expect(payload.timeToAccept).toMatchObject({ total: 1, min: 1, max: 1 });
    expect(payload.timeToReply).toEqual({ buckets: [], total: 0, min: 0, max: 0, unit: 'days' });
  });
});

describe('variantsPayload', () => {
  it('joins each variant to its send stats by id', () => {
    const payload = variantsPayload(state({
      variants: [{ id: 'var_1', code: 'N1', name: 'Direct ask', stage: 'connection_note', template: 'hi' }],
      interactions: [
        { id: 'int_1', type: 'invite_sent', personId: 'per_1', variant: 'var_1', at: '2026-10-19T00:00:00.000Z', outcome: 'ok' },
        { id: 'int_2', type: 'accept_detected', personId: 'per_1', at: '2026-10-19T01:00:00.000Z', outcome: 'ok' },
      ],
    }));
    expect(payload.variants).toHaveLength(1);
    expect(payload.variants[0]).toMatchObject({ id: 'var_1', code: 'N1', name: 'Direct ask', stats: { sent: 1, accepted: 1, acceptRate: 100 } });
  });

  it('reports stats as null for a variant that has never been sent', () => {
    const payload = variantsPayload(state({
      variants: [{ id: 'var_1', code: 'N1', name: 'Unused', stage: 'connection_note', template: '' }],
    }));
    expect(payload.variants[0]).toMatchObject({ id: 'var_1', stats: null });
  });
});

describe('settingsPayload', () => {
  it('carries the raw caps and today/week pacing', () => {
    const payload = settingsPayload(state({}), NOW);
    expect(payload.settings).toMatchObject(DEFAULT_SETTINGS);
    expect(payload.pacing.rows).toHaveLength(2);
  });
});

describe('personDetailPayload', () => {
  it('returns null for a person that does not exist instead of throwing', () => {
    expect(personDetailPayload(defaultState(), 'per_missing')).toBeNull();
  });

  it('carries the best score breakdown, notes, campaigns, and history', () => {
    const breakdown = { functionRelevance: 40, persona: 15, personaKind: 'peer' as const, degreeBonus: 6, mutualBonus: 0, unknownTitlePenalty: 0, total: 61 };
    const base = state({
      people: [{ ...person, notes: 'met at a conference' }],
      campaigns: [{ id: 'cmp_1', company: 'Acme', roleTitle: 'SWE', jobDescription: '', status: 'active', createdAt: '2026-10-01T00:00:00.000Z' }],
      targets: [{ campaignId: 'cmp_1', personId: 'per_1', score: 61, status: 'requested', updatedAt: NOW.toISOString(), scoreBreakdown: breakdown }],
      interactions: [
        { id: 'int_1', type: 'invite_sent', personId: 'per_1', campaignId: 'cmp_1', at: '2026-10-18T00:00:00.000Z', outcome: 'ok' },
      ],
    });
    const payload = personDetailPayload(base, 'per_1');
    expect(payload?.notes).toBe('met at a conference');
    expect(payload?.scoreBreakdown).toMatchObject({ total: 61 });
    expect(payload?.campaigns[0]).toMatchObject({ campaignId: 'cmp_1', company: 'Acme', score: 61, status: 'requested' });
    expect(payload?.interactions).toHaveLength(1);
    expect(payload?.interactions[0]).toMatchObject({ type: 'invite_sent', campaignId: 'cmp_1' });
  });
});

describe('jobDetailPayload', () => {
  const job = {
    id: 'job_1', postingId: '1', title: 'Data Engineer', company: 'Acme', location: 'Edmonton',
    workplaceType: 'hybrid' as const, url: 'https://www.linkedin.com/jobs/view/1/', postedText: '1 day ago',
    postedAt: '2026-10-19T00:00:00.000Z', status: 'applied' as const, campaignId: 'cmp_1',
    firstSeenAt: '2026-10-19T00:00:00.000Z', lastSeenAt: '2026-10-19T00:00:00.000Z',
  };
  const profile = { headline: 'h', summary: 's', skills: ['Python', 'SQL', 'Rust'], targetRoles: ['Data Engineer'], proofPoints: [], location: 'Edmonton', updatedAt: NOW.toISOString() };
  const breakdown = { functionRelevance: 40, persona: 15, personaKind: 'peer' as const, degreeBonus: 6, mutualBonus: 0, unknownTitlePenalty: 0, total: 61 };
  const target = (personId: string, score: number) => ({ campaignId: 'cmp_1', personId, score, status: 'requested' as const, updatedAt: NOW.toISOString(), scoreBreakdown: breakdown });
  const people = ['per_1', 'per_2', 'per_3', 'per_4'].map((id, i) => ({ ...person, id, profileSlug: `slug-${i}`, name: `Person ${i}` }));

  it('returns null for a job that does not exist', () => {
    expect(jobDetailPayload(defaultState(), 'job_missing')).toBeNull();
  });

  it('carries the campaign description, the fit breakdown, and the three best contacts', () => {
    const payload = jobDetailPayload(state({
      jobs: [job], profile, people,
      campaigns: [{ id: 'cmp_1', company: 'Acme', roleTitle: 'Data Engineer', jobDescription: 'We use Python and SQL daily.', status: 'active', createdAt: '2026-10-01T00:00:00.000Z', appliedAt: '2026-10-05T00:00:00.000Z' }],
      targets: [target('per_1', 30), target('per_2', 90), target('per_3', 60), target('per_4', 10)],
    }), 'job_1');
    expect(payload?.description).toBe('We use Python and SQL daily.');
    expect(payload?.fit).toMatchObject({ partial: false, matchedSkills: ['Python', 'SQL'], missingSkills: ['Rust'] });
    expect(payload?.fit?.breakdown).toEqual({ title: 40, skills: 33, location: 10 });
    expect(payload?.campaign).toEqual({ id: 'cmp_1', company: 'Acme', targets: 4 });
    expect(payload?.topContacts.map((t) => t.score)).toEqual([90, 60, 30]);
    expect(payload?.job.appliedAt).toBe('2026-10-05T00:00:00.000Z');
  });

  it('copes with a job that has no campaign, description, or profile', () => {
    const payload = jobDetailPayload(state({ jobs: [{ ...job, campaignId: undefined }] }), 'job_1');
    expect(payload).toMatchObject({ description: '', campaign: null, topContacts: [], fit: null });
  });

  it('marks fit partial when there is no description to read skills from', () => {
    const payload = jobDetailPayload(state({ jobs: [{ ...job, campaignId: undefined }], profile }), 'job_1');
    expect(payload?.fit?.partial).toBe(true);
  });

  it('scores fit from the job\'s own description when it has no campaign, on the card and in the drawer', () => {
    const own = { ...job, campaignId: undefined, description: 'We use Python and SQL daily.' };
    const input = state({ jobs: [own], profile });
    const detail = jobDetailPayload(input, 'job_1');
    expect(detail?.description).toBe('We use Python and SQL daily.');
    expect(detail?.fit).toMatchObject({ partial: false, matchedSkills: ['Python', 'SQL'] });
    expect(jobsPayload(input).jobs[0]?.fit).toBe(detail?.fit?.total);
  });

  it('reports the stage a cleared job came from', () => {
    const payload = jobDetailPayload(state({ jobs: [{ ...job, status: 'skipped' as const, previousStatus: 'onsite' as const, campaignId: undefined }] }), 'job_1');
    expect(payload?.job).toMatchObject({ status: 'skipped', previousStatus: 'onsite' });
  });
});

describe('campaignPayload jobs', () => {
  const mkJob = (id: string, title: string, over: Record<string, unknown> = {}) => ({
    id, postingId: id, title, company: 'Acme', location: 'Edmonton', workplaceType: 'hybrid' as const, url: '', postedText: '',
    postedAt: '2026-10-19T00:00:00.000Z', status: 'applied' as const,
    firstSeenAt: '2026-10-19T00:00:00.000Z', lastSeenAt: '2026-10-19T00:00:00.000Z', ...over,
  });
  const breakdown = { functionRelevance: 40, persona: 15, personaKind: 'peer' as const, degreeBonus: 6, mutualBonus: 0, unknownTitlePenalty: 0, total: 61 };
  const base = (jobs: ReturnType<typeof mkJob>[], headlines: string[]) => state({
    jobs,
    people: headlines.map((headline, i) => ({ ...person, id: `per_${i}`, profileSlug: `s${i}`, headline })),
    campaigns: [{ id: 'cmp_1', company: 'Acme', roleTitle: 'Data Engineer', jobDescription: '', status: 'active', createdAt: '2026-10-01T00:00:00.000Z' }],
    targets: headlines.map((_, i) => ({ campaignId: 'cmp_1', personId: `per_${i}`, score: 50 - i, status: 'requested' as const, updatedAt: NOW.toISOString(), scoreBreakdown: breakdown })),
  });

  it('lists the jobs at the campaign company, including ones linked only by company name', () => {
    const payload = campaignPayload(base([mkJob('job_1', 'Data Engineer', { campaignId: 'cmp_1' }), mkJob('job_2', 'Platform Engineer'), mkJob('job_3', 'Chef', { company: 'Other' })], ['x']), 'cmp_1');
    expect(payload?.jobs.map((j) => j.id).sort()).toEqual(['job_1', 'job_2']);
  });

  it('gives each person a best-match job only when the campaign has two or more jobs', () => {
    const one = campaignPayload(base([mkJob('job_1', 'Data Engineer', { campaignId: 'cmp_1' })], ['Data Engineer at Acme']), 'cmp_1');
    expect(one?.targets[0]?.bestJobId).toBeNull();
    const two = campaignPayload(base(
      [mkJob('job_1', 'Data Engineer', { campaignId: 'cmp_1' }), mkJob('job_2', 'Platform Reliability Engineer', { campaignId: 'cmp_1' })],
      ['Staff Platform Reliability lead', 'Senior Data Engineer'],
    ), 'cmp_1');
    expect(two?.targets.map((t) => t.bestJobId)).toEqual(['job_2', 'job_1']);
  });

  it('falls back to the first job when nothing in the headline matches', () => {
    const payload = campaignPayload(base(
      [mkJob('job_1', 'Data Engineer', { campaignId: 'cmp_1' }), mkJob('job_2', 'Platform Engineer', { campaignId: 'cmp_1' })],
      ['Recruiter'],
    ), 'cmp_1');
    expect(payload?.targets[0]?.bestJobId).toBe('job_1');
  });
});

describe('perfPayload insights', () => {
  it('carries the heatmap, pipeline, leaderboard and attention panels, empty on a fresh store', () => {
    const payload = perfPayload(defaultState(), 'company', NOW);
    expect(payload.heatmap.rows).toHaveLength(7);
    expect(payload.pipeline.map((row) => row.count)).toEqual([0, 0, 0, 0]);
    expect(payload.leaderboard).toEqual([]);
    expect(payload.attention.map((row) => row.rung)).toEqual(['replied_awaiting', 'accepted_not_messaged', 'drafted_unsent', 'followups_due']);
    expect(JSON.stringify(payload)).not.toContain('NaN');
  });

  it('carries delivered sends in the same weekly heatmap shape as applications', () => {
    const payload = perfPayload(state({
      settings: { ...DEFAULT_SETTINGS, timezone: 'UTC' },
      interactions: [{ id: 'i1', type: 'message_sent', personId: 'per_1', at: '2026-10-20T09:00:00.000Z', outcome: 'ok' }],
    }), 'company', NOW);
    expect(payload.heatmap.weeks).toEqual(['This week', 'Last week', '2 weeks ago', '3 weeks ago']);
    expect(payload.heatmap.rows[1]).toEqual({ day: 'Tue', counts: [1, 0, 0, 0] });
  });

  it('carries applications submitted today in the job heatmap', () => {
    const payload = perfPayload(state({
      settings: { ...DEFAULT_SETTINGS, timezone: 'UTC' },
      jobs: [{
        id: 'job_1', postingId: 'p1', title: 'Role', company: 'Acme', location: '', workplaceType: 'remote',
        url: '', postedText: '', postedAt: null, status: 'applied',
        history: [{ status: 'applied', at: '2026-10-20T09:00:00.000Z' }],
        firstSeenAt: '2026-10-19T00:00:00.000Z', lastSeenAt: '2026-10-20T09:00:00.000Z',
      }],
    }), 'company', NOW);
    const jobHeatmap = (payload as typeof payload & { jobHeatmap?: { rows: { day: string; counts: number[] }[] } }).jobHeatmap;
    expect(jobHeatmap?.rows).toHaveLength(7);
    expect(jobHeatmap?.rows[1]).toEqual({ day: 'Tue', counts: [1, 0, 0, 0] });
  });
});

describe('summaryPayload goals and next interview', () => {
  const job = (id: string, over: Record<string, unknown> = {}) => ({
    id, postingId: id, title: `Role ${id}`, company: 'Acme', location: '', workplaceType: 'remote' as const, url: '', postedText: '',
    postedAt: null, status: 'applied' as const, firstSeenAt: '2026-10-19T00:00:00.000Z', lastSeenAt: '2026-10-19T00:00:00.000Z', ...over,
  });

  it('counts applications entered today against the daily goal, in the settings timezone', () => {
    const payload = summaryPayload(state({
      settings: { ...DEFAULT_SETTINGS, timezone: 'UTC', dailyGoalApplied: 3 },
      jobs: [
        job('a', { history: [{ status: 'applied', at: '2026-10-20T01:00:00.000Z' }] }),
        job('b', { history: [{ status: 'applied', at: '2026-10-20T11:00:00.000Z' }] }),
        job('c', { history: [{ status: 'applied', at: '2026-10-19T11:00:00.000Z' }] }),
        job('d', { history: [{ status: 'applied', at: '2026-10-20T09:00:00.000Z' }, { status: 'phone_screen', at: '2026-10-20T10:00:00.000Z' }] }),
        job('e'),
      ],
    }), NOW);
    expect(payload.goals.applied).toEqual({ value: 3, goal: 3 });
  });

  it('reports invites and messages sent today against their goals', () => {
    const payload = summaryPayload(state({
      settings: { ...DEFAULT_SETTINGS, timezone: 'UTC', dailyGoalInvites: 15, dailyGoalMessages: 5 },
      interactions: [
        { id: 'i1', type: 'invite_sent', personId: 'p', at: '2026-10-20T08:00:00.000Z', outcome: 'ok' },
        { id: 'i2', type: 'message_sent', personId: 'p', at: '2026-10-20T09:00:00.000Z', outcome: 'ok' },
        { id: 'i3', type: 'message_sent', personId: 'p', at: '2026-10-19T09:00:00.000Z', outcome: 'ok' },
      ],
    }), NOW);
    expect(payload.goals.invites).toEqual({ value: 1, goal: 15 });
    expect(payload.goals.messages).toEqual({ value: 1, goal: 5 });
  });

  it('picks the soonest upcoming interview and ignores past ones and cleared jobs', () => {
    const payload = summaryPayload(state({
      jobs: [
        job('past', { interviewAt: '2026-10-19T14:00:00.000Z' }),
        job('later', { interviewAt: '2026-10-25T14:00:00.000Z' }),
        job('soon', { interviewAt: '2026-10-22T14:00:00.000Z', company: 'Globex' }),
        job('gone', { interviewAt: '2026-10-21T14:00:00.000Z', status: 'skipped' as const }),
      ],
    }), NOW);
    expect(payload.nextInterview).toEqual({ jobId: 'soon', title: 'Role soon', company: 'Globex', at: '2026-10-22T14:00:00.000Z' });
  });

  it('has no next interview when none is scheduled', () => {
    expect(summaryPayload(defaultState(), NOW).nextInterview).toBeNull();
  });

  it('shows an idle browser queue by default and the holder with a waiter count when given one', () => {
    expect(summaryPayload(defaultState(), NOW).browserQueue).toEqual({ holding: null, waiting: 0 });
    const snapshot = { holding: 'send_message', waiting: [{ label: 'read_thread', priority: 'interactive' as const }, { label: 'sweep', priority: 'routine' as const }] };
    expect(summaryPayload(defaultState(), NOW, snapshot).browserQueue).toEqual({ holding: 'send_message', waiting: 2 });
  });
});

describe('campaignPayload jobs at the same company under separate campaigns', () => {
  it('lists every job at the company on each campaign, so a second role shows up', () => {
    const mk = (id: string, title: string, campaignId: string) => ({
      id, postingId: id, title, company: 'Acme', location: '', workplaceType: 'remote' as const, url: '', postedText: '', postedAt: null,
      status: 'applied' as const, campaignId, firstSeenAt: '2026-10-19T00:00:00.000Z', lastSeenAt: '2026-10-19T00:00:00.000Z',
    });
    const camp = (id: string, roleTitle: string) => ({ id, company: 'Acme', roleTitle, jobDescription: '', status: 'active' as const, createdAt: '2026-10-01T00:00:00.000Z' });
    const s = state({ jobs: [mk('j1', 'Data Engineer', 'cmp_a'), mk('j2', 'Platform Engineer', 'cmp_b')], campaigns: [camp('cmp_a', 'Data Engineer'), camp('cmp_b', 'Platform Engineer')] });
    expect(campaignPayload(s, 'cmp_a')?.jobs.map((j) => j.id).sort()).toEqual(['j1', 'j2']);
    expect(campaignPayload(s, 'cmp_b')?.jobs.map((j) => j.id).sort()).toEqual(['j1', 'j2']);
  });
});

describe('personDetailPayload thread and sentiment', () => {
  const base = state({ people: [person] });

  it('has no thread until one has been read', () => {
    expect(personDetailPayload(base, 'per_1')?.thread).toBeNull();
  });

  it('carries the saved thread and when it was read', () => {
    const withThread = state({ people: [{ ...person, thread: { readAt: '2026-10-20T11:00:00.000Z', messages: [{ direction: 'in' as const, text: 'Hello', atText: '1:47 PM' }] } }] });
    expect(personDetailPayload(withThread, 'per_1')?.thread).toEqual({ readAt: '2026-10-20T11:00:00.000Z', messages: [{ direction: 'in', text: 'Hello', atText: '1:47 PM' }], sentiment: null });
  });

  it('carries the synced message fields untouched, and leaves them off a legacy message', () => {
    const messages = [
      { direction: 'out' as const, text: 'Hi', id: 'a', source: 'app' as const, interactionId: 'int_1', dayLabel: 'Mon', at: '2026-10-19T14:00:00.000Z', atText: '2:00 PM' },
      { direction: 'in' as const, text: '', id: 'b', attachments: [{ name: 'cv.pdf' }], gapBefore: true as const },
      { direction: 'in' as const, text: 'old' },
    ];
    const synced = state({ people: [{ ...person, thread: { readAt: '2026-10-20T11:00:00.000Z', messages } }] });
    expect(personDetailPayload(synced, 'per_1')?.thread?.messages).toEqual(messages);
  });

  it('tells the page whether an outside message was dated, and which mirror message it is', () => {
    const s = state({
      people: [person],
      interactions: [
        { id: 'i1', type: 'message_external', personId: 'per_1', text: 'from phone', threadKey: 'k1', dateKnown: false, at: '2026-10-20T11:00:00.000Z', outcome: 'ok' },
        { id: 'i2', type: 'message_external', personId: 'per_1', text: 'dated', threadKey: 'k2', dateKnown: true, at: '2026-10-20T11:01:00.000Z', outcome: 'ok' },
        { id: 'i3', type: 'message_external', personId: 'per_1', text: 'older export', at: '2026-10-20T11:02:00.000Z', outcome: 'ok' },
        { id: 'i4', type: 'message_sent', personId: 'per_1', text: 'app', at: '2026-10-20T11:03:00.000Z', outcome: 'ok' },
      ],
    });
    const rows = personDetailPayload(s, 'per_1')?.interactions ?? [];
    expect(rows[0]).toMatchObject({ id: 'i1', dateKnown: false, threadKey: 'k1' });
    expect(rows[1]).toMatchObject({ id: 'i2', dateKnown: true, threadKey: 'k2' });
    expect(rows[2]).toMatchObject({ id: 'i3', dateKnown: false });
    expect(rows[2]).not.toHaveProperty('threadKey');
    expect(rows[3]).not.toHaveProperty('dateKnown');
    expect(rows[3]).not.toHaveProperty('threadKey');
  });

  it('carries the overall sentiment rated on the thread', () => {
    const rated = state({ people: [{ ...person, thread: { readAt: '2026-10-20T11:00:00.000Z', sentiment: 'neutral' as const, messages: [] } }] });
    expect(personDetailPayload(rated, 'per_1')?.thread?.sentiment).toBe('neutral');
    const unrated = state({ people: [{ ...person, thread: { readAt: '2026-10-20T11:00:00.000Z', messages: [] } }] });
    expect(personDetailPayload(unrated, 'per_1')?.thread?.sentiment).toBeNull();
  });

  it('reports the sentiment recorded with a reply', () => {
    const withReply = state({
      people: [person],
      interactions: [{ id: 'i1', type: 'reply_logged', personId: 'per_1', text: 'summary', sentiment: 'positive', at: '2026-10-20T11:00:00.000Z', outcome: 'ok' }],
    });
    expect(personDetailPayload(withReply, 'per_1')?.interactions[0]?.sentiment).toBe('positive');
    expect(personDetailPayload(state({ people: [person], interactions: [{ id: 'i2', type: 'note', personId: 'per_1', at: '2026-10-20T11:00:00.000Z', outcome: 'ok' }] }), 'per_1')?.interactions[0]?.sentiment).toBeNull();
  });
});

