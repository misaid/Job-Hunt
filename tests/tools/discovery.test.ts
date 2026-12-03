import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import type { RawPerson, RawProfile } from '../../src/types.js';
import { checkAcceptedConnections, getOutreachContext, listConnections, searchPeople, setPersonNote } from '../../src/tools/discovery.js';

let dir: string;
let deps: Deps;
let people: RawPerson[];
let connections: RawPerson[];
let profiles: Record<string, RawProfile>;

const raw = (slug: string, headline: string, degree: 1 | 2 | 3): RawPerson => ({
  profileSlug: slug, name: slug, headline, company: 'Acme',
  profileUrl: `https://www.linkedin.com/in/${slug}/`, degree,
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  people = [raw('dana', 'Staff Engineer at Acme', 2), raw('sam', 'Technical Recruiter at Acme', 2)];
  connections = [];
  profiles = {
    dana: { profileSlug: 'dana', name: 'dana', headline: 'Staff Engineer at Acme', company: 'Acme', relationship: 'connected', degree: 1 },
    sam: { profileSlug: 'sam', name: 'sam', headline: 'Technical Recruiter at Acme', company: 'Acme', relationship: 'none', degree: 2 },
  };
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date('2026-10-19T12:00:00Z') });
  deps = {
    store,
    browser: {
      ensure: async () => ({ valid: true }),
      searchPeople: async (input: { firstDegreeOnly?: boolean }) => (input.firstDegreeOnly ? connections : people),
      resolveCompanyId: async () => '6035587',
      getProfile: async (slug: string) => profiles[slug] as RawProfile,
      checkRelationship: async (slugs: string[]) => slugs.map((slug) => ({
        slug, relationship: profiles[slug]?.relationship ?? 'none', degree: profiles[slug]?.degree ?? null,
      })),
    } as never,
    config: {} as never,
    now: () => new Date('2026-10-19T12:00:00Z'),
    sleep: async () => undefined,
    random: () => 0.5,
  };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('listConnections lastContactAt', () => {
  it('ignores scheduler draft-skipped markers', async () => {
    connections = [raw('dana', 'Staff Engineer at Acme', 1)];
    const person = deps.store.upsertPerson(connections[0]!);
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, text: 'hi', at: new Date('2026-10-01T10:00:00Z') });
    deps.store.appendInteraction({ type: 'note', personId: person.id, text: 'scheduler: draft skipped (DRAFT_FAILED)', at: new Date('2026-10-18T10:00:00Z') });
    const rows = await listConnections(deps, { company: 'Acme' });
    expect(rows[0]?.lastContactAt).toBe('2026-10-01T10:00:00.000Z');
  });

  it('counts a message sent outside the app only when its date is known', async () => {
    connections = [raw('dana', 'Staff Engineer at Acme', 1)];
    const person = deps.store.upsertPerson(connections[0]!);
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, text: 'hi', at: new Date('2026-10-01T10:00:00Z') });
    deps.store.update((doc) => {
      doc.interactions.push({ id: 'int_a', type: 'message_external', personId: person.id, at: '2026-10-18T10:00:00.000Z', outcome: 'ok', text: 'old chat', dateKnown: false });
      doc.interactions.push({ id: 'int_b', type: 'message_external', personId: person.id, at: '2026-10-18T11:00:00.000Z', outcome: 'ok', text: 'older export' });
    });
    expect((await listConnections(deps, { company: 'Acme' }))[0]?.lastContactAt).toBe('2026-10-01T10:00:00.000Z');
    deps.store.update((doc) => {
      doc.interactions.push({ id: 'int_c', type: 'message_external', personId: person.id, at: '2026-10-17T10:00:00.000Z', outcome: 'ok', text: 'dated', dateKnown: true });
    });
    expect((await listConnections(deps, { company: 'Acme' }))[0]?.lastContactAt).toBe('2026-10-17T10:00:00.000Z');
  });

  it('a person whose only interaction is a skip marker has no lastContactAt', async () => {
    connections = [raw('sam', 'Recruiter', 1)];
    const person = deps.store.upsertPerson(connections[0]!);
    deps.store.appendInteraction({ type: 'note', personId: person.id, text: 'scheduler: draft skipped (INVALID_INPUT)' });
    const rows = await listConnections(deps, { company: 'Acme' });
    expect(rows[0]?.lastContactAt).toBeUndefined();
  });
});

describe('searchPeople', () => {
  it('persists people, ranks them, and creates targets when a campaign is given', async () => {
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
    const result = await searchPeople(deps, { campaignId: campaign.id, company: 'Acme' });
    expect(result.people).toHaveLength(2);
    expect(result.people[0]?.person.profileSlug).toBe('dana');
    expect(result.people[0]?.score.total).toBeGreaterThan(result.people[1]?.score.total ?? 0);
    expect(deps.store.listTargets({ campaignId: campaign.id })).toHaveLength(2);
  });

  it('stores a 1st-degree search result as an existing connection', async () => {
    people = [raw('dana', 'Staff Engineer at Acme', 1)];
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
    const result = await searchPeople(deps, { campaignId: campaign.id, company: 'Acme' });
    expect(result.people[0]?.person.relationship).toBe('connected');
  });

  it('requires a campaignId or company and rejects a missing campaign', async () => {
    await expect(searchPeople(deps, {})).rejects.toThrow(/company/);
    await expect(searchPeople(deps, { campaignId: 'cmp_nope' })).rejects.toThrow(/No campaign/);
  });

  it('always targets a connection that the faceted results missed', async () => {
    connections = [raw('kundan', 'Product Manager at Acme', 1)];
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
    const result = await searchPeople(deps, { campaignId: campaign.id, company: 'Acme' });
    const slugs = deps.store.listTargets({ campaignId: campaign.id }).map((row) => row.person.profileSlug);
    expect(slugs).toContain('kundan');
    expect(people.map((p) => p.profileSlug)).not.toContain('kundan');
    expect(result.people.map((p) => p.person.profileSlug)).toContain('kundan');
  });

  it('lets a valid connection land when the faceted list shadowed its slug with a filtered degree', async () => {
    people = [raw('kundan', 'Product Manager at Acme', 3)];
    connections = [raw('kundan', 'Product Manager at Acme', 1)];
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
    const result = await searchPeople(deps, { campaignId: campaign.id, company: 'Acme', includeThirdDegree: false });
    expect(result.people.map((p) => p.person.profileSlug)).toContain('kundan');
    expect(deps.store.listTargets({ campaignId: campaign.id }).map((row) => row.person.profileSlug)).toContain('kundan');
  });

  it('keeps third-degree people by default', async () => {
    people = [raw('ana', 'Engineer at Acme', 3), raw('ben', 'Recruiter at Acme', 3)];
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Engineer', jobDescription: 'Build.' });
    const result = await searchPeople(deps, { campaignId: campaign.id, company: 'Acme' });
    expect(result.people.map((p) => p.person.profileSlug).sort()).toEqual(['ana', 'ben']);
    expect(result.droppedByDegree).toEqual({ first: 0, second: 0, third: 0, unknown: 0 });
  });

  it('drops third-degree people when includeThirdDegree is false, and says how many', async () => {
    people = [raw('ana', 'Engineer at Acme', 3), raw('ben', 'Recruiter at Acme', 3), raw('cy', 'Designer at Acme', 2)];
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Engineer', jobDescription: 'Build.' });
    const result = await searchPeople(deps, { campaignId: campaign.id, company: 'Acme', includeThirdDegree: false });
    expect(result.people.map((p) => p.person.profileSlug)).toEqual(['cy']);
    expect(result.droppedByDegree).toEqual({ first: 0, second: 0, third: 2, unknown: 0 });
  });

  it('does not count a person as dropped when a later result for the same slug was kept', async () => {
    people = [raw('kundan', 'Product Manager at Acme', 3)];
    connections = [raw('kundan', 'Product Manager at Acme', 1)];
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Engineer', jobDescription: 'Build.' });
    const result = await searchPeople(deps, { campaignId: campaign.id, company: 'Acme', includeThirdDegree: false });
    expect(result.droppedByDegree.third).toBe(0);
  });

  it('resolves a company id once, caches it, and honours includeConnections: false', async () => {
    connections = [raw('kundan', 'Product Manager at Acme', 1)];
    let calls = 0;
    (deps.browser as unknown as { resolveCompanyId: () => Promise<string> }).resolveCompanyId = async () => { calls += 1; return '6035587'; };
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
    await searchPeople(deps, { campaignId: campaign.id, company: 'Acme' });
    expect(calls).toBe(1);
    expect(deps.store.getCampaign(campaign.id).companyId).toBe('6035587');
    expect(deps.store.listTargets({ campaignId: campaign.id }).map((row) => row.person.profileSlug)).toContain('kundan');
    await searchPeople(deps, { campaignId: campaign.id, company: 'Acme' });
    expect(calls).toBe(1);

    const other = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
    await searchPeople(deps, { campaignId: other.id, company: 'Acme', includeConnections: false });
    expect(deps.store.listTargets({ campaignId: other.id }).map((row) => row.person.profileSlug)).not.toContain('kundan');
  });
});

describe('checkAcceptedConnections', () => {
  it('flips only genuinely connected targets and reports their campaign context', async () => {
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
    await searchPeople(deps, { campaignId: campaign.id, company: 'Acme' });
    for (const person of deps.store.raw().people) {
      deps.store.updateTargetStatus(campaign.id, person.id, 'requested');
    }
    const result = await checkAcceptedConnections(deps, { campaignId: campaign.id });
    expect(result.newlyConnected).toHaveLength(1);
    expect(result.newlyConnected[0]).toMatchObject({
      person: { profileSlug: 'dana' }, campaign: { roleTitle: 'Staff Engineer' }, relationship: 'connected',
    });
    expect(result.stillPending).toEqual(['sam']);
  });

  it('re-checks a target left unknown by an ambiguous send', async () => {
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
    await searchPeople(deps, { campaignId: campaign.id, company: 'Acme' });
    const sam = deps.store.getPersonBySlug('sam');
    deps.store.updateTargetStatus(campaign.id, sam?.id ?? '', 'unknown');
    profiles.sam = { ...profiles.sam, relationship: 'connected', degree: 1 } as RawProfile;

    const result = await checkAcceptedConnections(deps, { campaignId: campaign.id });
    expect(result.newlyConnected.map((row) => (row.person as { profileSlug: string }).profileSlug)).toContain('sam');
    expect(deps.store.getTarget(campaign.id, sam?.id ?? '')?.status).toBe('connected');
  });
});

describe('getOutreachContext', () => {
  it('returns usable context with campaign null when the person has no campaign', async () => {
    const person = deps.store.upsertPerson(raw('dana', 'Staff Engineer at Acme', 2));
    const context = await getOutreachContext(deps, { personId: person.id });
    expect(context.person.profileSlug).toBe('dana');
    expect(context.campaign).toBeNull();
    expect(context.target).toBeNull();
    expect(context.limits.noteMaxChars).toBe(300);
    expect(context.pacing.invite.allowed).toBe(true);
    await setPersonNote(deps, { personId: person.id, note: 'met at a conference' });
    expect(deps.store.getPerson(person.id).notes).toBe('met at a conference');
  });

  it('prefers a live campaign over an archived one when the person is a target in both', async () => {
    const person = deps.store.upsertPerson(raw('dana', 'Staff Engineer at Acme', 2));
    const old = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Old role', jobDescription: 'old' });
    const live = deps.store.createCampaign({ company: 'Acme', roleTitle: 'New role', jobDescription: 'new' });
    for (const c of [old, live]) deps.store.upsertTarget(c.id, person.id, 50, { total: 50 } as never);
    deps.store.archiveCampaign(old.id);
    expect((await getOutreachContext(deps, { personId: person.id })).campaign?.id).toBe(live.id);
    deps.store.archiveCampaign(live.id);
    expect((await getOutreachContext(deps, { personId: person.id })).campaign?.id).toBe(old.id);
  });

  describe('conversation', () => {
    const person = () => deps.store.upsertPerson(raw('dana', 'Staff Engineer at Acme', 1));

    it('is null when nothing has been read or detected', async () => {
      expect((await getOutreachContext(deps, { personId: person().id })).conversation).toBeNull();
    });

    it('carries the whole saved thread with its read time and overall sentiment', async () => {
      const p = person();
      deps.store.saveThread(p.id, [{ direction: 'out', text: 'Hi Dana', atText: 'Oct 18' }, { direction: 'in', text: 'Hello', atText: '1:47 PM' }]);
      deps.store.setThreadSentiment(p.id, 'neutral');
      const { conversation } = await getOutreachContext(deps, { personId: p.id });
      expect(conversation).toMatchObject({
        threadRead: true, sentiment: 'neutral', newerPreview: null,
        messages: [{ direction: 'out', text: 'Hi Dana', atText: 'Oct 18' }, { direction: 'in', text: 'Hello', atText: '1:47 PM' }],
      });
      expect(conversation?.readAt).toBeTruthy();
    });

    it('adds a reply seen in the inbox list after the thread was read, as a preview', async () => {
      const p = person();
      deps.store.saveThread(p.id, [{ direction: 'in', text: 'Hello' }]);
      deps.store.appendInteraction({ type: 'reply_detected', personId: p.id, text: 'Newer words', dateLabel: '3:00 PM', at: new Date(Date.now() + 60_000) });
      const { conversation } = await getOutreachContext(deps, { personId: p.id });
      expect(conversation?.newerPreview).toMatchObject({ text: 'Newer words', dateLabel: '3:00 PM' });
    });

    it('with only a preview, says the thread has not been read so the draft is not written from a snippet alone', async () => {
      const p = person();
      deps.store.appendInteraction({ type: 'reply_detected', personId: p.id, text: 'Just a snippet', dateLabel: 'Oct 20' });
      const { conversation } = await getOutreachContext(deps, { personId: p.id });
      expect(conversation).toMatchObject({ threadRead: false, messages: [], sentiment: null, newerPreview: { text: 'Just a snippet' } });
      expect(conversation?.advice).toMatch(/check_replies/);
    });
  });
});

