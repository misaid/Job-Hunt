import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultState, migrateState } from '../../src/store/migrate.js';
import { SqliteStateStore } from '../../src/store/sqlite-state.js';
import type { ApplyApplication, ApplyDraftRequest, ApplyProfile } from '../../src/apply/types.js';

const profile: ApplyProfile = {
  id: 'default',
  fullName: 'Ada Lovelace',
  email: 'ada@example.com',
  updatedAt: '2026-12-08T00:00:00.000Z',
};

const application: ApplyApplication = {
  id: 'app_1',
  company: 'Acme',
  roleTitle: 'Staff Engineer',
  url: 'https://example.com/jobs/1',
  status: 'drafting',
  answers: [],
  knockoutWarnings: [],
  createdAt: '2026-12-08T00:00:00.000Z',
  updatedAt: '2026-12-08T00:00:00.000Z',
};

const draftRequest: ApplyDraftRequest = {
  id: 'drf_1',
  fieldId: 'fld_1',
  fieldLabel: 'Why do you want to work here?',
  fieldType: 'textarea',
  required: true,
  job: { title: 'Staff Engineer', company: 'Acme', url: 'https://example.com/jobs/1', jdSnippet: 'Build things.' },
  context: { profileFacts: [], resumeBullets: [] },
  constraints: { factualOnly: true, noInvention: true, humanizeRequired: true, tone: 'concise_human' },
  status: 'queued',
  createdAt: '2026-12-08T00:00:00.000Z',
  updatedAt: '2026-12-08T00:00:00.000Z',
};

describe('apply state', () => {
  it('default state includes apply collections', () => {
    const s = defaultState();
    expect(s.applyProfiles).toEqual([]);
    expect(s.applyApplications).toEqual([]);
    expect(s.applyDraftRequests).toEqual([]);
  });

  it('migrates an older document without apply collections to empty ones', () => {
    const doc = migrateState({ version: 1, campaigns: [] });
    expect(doc.applyProfiles).toEqual([]);
    expect(doc.applyApplications).toEqual([]);
    expect(doc.applyDraftRequests).toEqual([]);
  });
});

describe('SqliteStateStore apply collections', () => {
  let dir: string;
  let dbPath: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-apply-'));
    dbPath = path.join(dir, 'state.db');
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('round-trips the apply profile, applications and draft requests', () => {
    const store = new SqliteStateStore(dbPath);
    store.update((doc) => {
      doc.applyProfiles.push(profile);
      doc.applyApplications.push(application);
      doc.applyDraftRequests.push(draftRequest);
    });

    const reloaded = new SqliteStateStore(dbPath).doc();
    expect(reloaded.applyProfiles).toEqual([profile]);
    expect(reloaded.applyApplications).toEqual([application]);
    expect(reloaded.applyDraftRequests).toEqual([draftRequest]);
  });

  it('keeps the single apply profile addressable by its id', () => {
    const store = new SqliteStateStore(dbPath);
    store.update((doc) => { doc.applyProfiles.push(profile); });
    store.update((doc) => { doc.applyProfiles[0]!.phone = '555-0100'; });

    const reloaded = new SqliteStateStore(dbPath).doc();
    expect(reloaded.applyProfiles).toHaveLength(1);
    expect(reloaded.applyProfiles[0]!.phone).toBe('555-0100');
  });
});
