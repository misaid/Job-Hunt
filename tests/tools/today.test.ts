import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { clearTodayItem, getToday, snoozePersonTool, unsnoozePersonTool } from '../../src/tools/today.js';

const NOW = new Date('2026-10-19T12:00:00Z');
let dir: string;
let store: Store;
let deps: Deps;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => NOW });
  const browser = new Proxy({}, { get: () => { throw new Error('the browser must not be used'); } });
  deps = { store, browser: browser as never, config: { dataDir: dir } as never, now: () => NOW, sleep: async () => undefined, random: () => 0.5 };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function seedDraft() {
  const campaign = store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'jd' });
  const person = store.upsertPerson({ profileSlug: 'dana', name: 'Dana Reed', headline: 'Engineer', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/dana', degree: 2 });
  store.appendInteraction({ type: 'message_prepared', personId: person.id, campaignId: campaign.id });
  const approval = store.createApproval({ kind: 'message', payload: { personId: person.id, profileSlug: 'dana', campaignId: campaign.id, text: 'Hi' }, preview: 'Hi' });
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
    expect(store.getApproval(approval.id).canceledAt).toBeDefined();
    expect((await getToday(deps)).pendingApprovals).toBe(0);
  });

  it('returns cleared 0 for a person who is not on the rung, and rejects an unknown person', async () => {
    const { person, approval } = seedDraft();
    expect((await clearTodayItem(deps, { rung: 'followups_due', personId: person.id })).cleared).toBe(0);
    expect(store.getApproval(approval.id).canceledAt).toBeUndefined();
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
