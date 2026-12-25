import { beforeEach, describe, expect, it } from 'vitest';
import type { Deps } from '../../src/deps.js';
import { clearTodayItem, getToday, snoozePersonTool, unsnoozePersonTool } from '../../src/tools/today.js';
import { useTempStore } from '../helpers/temp.js';
import { testDeps } from '../helpers/deps.js';

const NOW = new Date('2026-10-19T12:00:00Z');
const tmp = useTempStore(() => NOW);
let deps: Deps;

beforeEach(() => {
  const browser = new Proxy({}, { get: () => { throw new Error('the browser must not be used'); } });
  deps = testDeps({ store: tmp.store, browser, config: { dataDir: tmp.dir }, now: () => NOW });
});

function seedDraft() {
  const campaign = tmp.store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'jd' });
  const person = tmp.store.upsertPerson({ profileSlug: 'dana', name: 'Dana Reed', headline: 'Engineer', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/dana', degree: 2 });
  tmp.store.appendInteraction({ type: 'message_prepared', personId: person.id, campaignId: campaign.id });
  const approval = tmp.store.createApproval({ kind: 'message', payload: { personId: person.id, profileSlug: 'dana', campaignId: campaign.id, text: 'Hi' }, preview: 'Hi' });
  return { campaign, person, approval };
}

describe('get_today', () => {
  it('lists the unsent draft and the pending approval count without a browser', async () => {
    const { person } = seedDraft();
    const today = await getToday(deps);
    expect(today.groups.find((g) => g.rung === 'drafted_unsent')?.entries.map((e) => e.personId)).toEqual([person.id]);
    expect(today.pendingApprovals).toBe(1);
  });
});

describe('clear_today_item', () => {
  it('cancels the pending approval when it clears an unsent draft', async () => {
    const { person, approval } = seedDraft();
    const result = await clearTodayItem(deps, { rung: 'drafted_unsent', personId: person.id });
    expect(result).toMatchObject({ cleared: 1, canceledApprovals: [approval.id] });
    expect(tmp.store.getApproval(approval.id).canceledAt).toBeDefined();
    expect((await getToday(deps)).pendingApprovals).toBe(0);
  });

  it('returns cleared 0 for a person who is not on the rung, and rejects an unknown person', async () => {
    const { person, approval } = seedDraft();
    expect((await clearTodayItem(deps, { rung: 'followups_due', personId: person.id })).cleared).toBe(0);
    expect(tmp.store.getApproval(approval.id).canceledAt).toBeUndefined();
    await expect(clearTodayItem(deps, { rung: 'drafted_unsent', personId: 'per_missing' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('snooze_person / unsnooze_person', () => {
  it('snoozes with an until date, re-snoozing overwrites, and unsnoozing ends it', async () => {
    const { person } = seedDraft();
    expect((await snoozePersonTool(deps, { personId: person.id, days: 3 })).until).toBe('2026-10-22T12:00:00.000Z');
    expect((await getToday(deps)).snoozed.map((s) => s.personId)).toEqual([person.id]);
    expect((await snoozePersonTool(deps, { personId: person.id, days: 7 })).until).toBe('2026-10-26T12:00:00.000Z');
    await unsnoozePersonTool(deps, { personId: person.id });
    expect((await getToday(deps)).snoozed).toEqual([]);
  });
});
