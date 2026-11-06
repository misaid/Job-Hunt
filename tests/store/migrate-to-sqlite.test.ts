import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig, type Config } from '../../src/config.js';
import type { Deps } from '../../src/deps.js';
import { AppError } from '../../src/errors.js';
import { openStateStore } from '../../src/store/migrate-to-sqlite.js';
import { Store } from '../../src/store/repository.js';
import { SqliteStateStore } from '../../src/store/sqlite-state.js';
import { StateFile, type StateDoc } from '../../src/store/state.js';
import { exportData, importData } from '../../src/tools/data.js';

let dir: string;
let config: Config;
const clock = new Date('2026-11-04T12:00:00.000Z');
const now = (): Date => clock;
const opened: Array<{ close?: () => void }> = [];

const open = (): SqliteStateStore => {
  const store = openStateStore(config, now);
  opened.push(store as { close?: () => void });
  expect(store).toBeInstanceOf(SqliteStateStore);
  return store as SqliteStateStore;
};

const breakdown = (total: number) => ({
  functionRelevance: total, persona: 0, personaKind: 'peer' as const, degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total,
});

/** A v2 state.json with several records of every collection, a profile and non-default settings. */
function seedJson(statePath: string): StateDoc {
  const store = new Store({ stateFile: new StateFile(statePath), now });
  store.saveProfile({ headline: 'Engineer', summary: 'Builds things', skills: ['ts'], targetRoles: ['SWE'], proofPoints: ['shipped'] });
  store.updateSettings({ invitesPerDay: 7, messagesPerDay: 11, quietHoursEnabled: true });
  const campaigns = ['Acme', 'Globex', 'Initech'].map((company) => store.createCampaign({ company, roleTitle: 'SWE', jobDescription: `${company} jd` }));
  for (const [i, company] of ['Acme', 'Globex', 'Umbrella'].entries()) {
    store.upsertJob({
      postingId: `post_${i}`, title: `Engineer ${i}`, company, location: 'Remote', workplaceType: 'remote' as never,
      url: `https://www.linkedin.com/jobs/view/${i}`, postedText: '1 day ago', postedAt: null,
    });
  }
  const people = ['dana', 'eli', 'fay'].map((slug) => store.upsertPerson({
    profileSlug: slug, name: slug.toUpperCase(), headline: 'Engineer', company: 'Acme',
    profileUrl: `https://www.linkedin.com/in/${slug}`, degree: 2,
  }));
  for (const [i, person] of people.entries()) {
    store.upsertTarget(campaigns[0]!.id, person.id, 50 + i, breakdown(50 + i));
    store.upsertTarget(campaigns[1]!.id, person.id, 40 + i, breakdown(40 + i));
    store.appendInteraction({ type: 'invite_sent', personId: person.id, campaignId: campaigns[0]!.id, text: `hi ${i}` });
    store.appendInteraction({ type: 'message_prepared', personId: person.id, campaignId: campaigns[1]!.id });
  }
  const approvals = people.map((person) => store.createApproval({
    kind: 'message', payload: { personId: person.id, profileSlug: person.profileSlug, text: 'hello' }, preview: 'hello',
  }));
  store.update((doc) => {
    const used = doc.approvals.find((a) => a.id === approvals[0]!.id)!;
    used.usedAt = '2026-11-04T11:00:00.000Z';
    used.sendStartedAt = '2026-11-04T11:00:01.000Z';
    used.settledAt = '2026-11-04T11:00:05.000Z';
    used.settledAs = 'sent';
  });
  store.cancelApproval(approvals[1]!.id);
  for (const stage of ['connection_note', 'first_message', 'follow_up'] as const) {
    store.saveVariant({ name: `v ${stage}`, stage, template: `Hi [name], ${stage}` });
  }
  store.upsertMedia({ kind: 'person', key: 'dana', file: 'media/people/dana.png', source: 'search' });
  store.upsertMedia({ kind: 'company', key: 'acme', file: 'media/companies/acme.png', source: 'company_page' });
  return JSON.parse(fs.readFileSync(statePath, 'utf8')) as StateDoc;
}

const COLLECTIONS = ['campaigns', 'jobs', 'people', 'targets', 'interactions', 'approvals', 'variants', 'media'] as const;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-migrate-'));
  config = loadConfig({ LINKEDIN_MCP_DATA_DIR: dir });
});
afterEach(() => {
  for (const store of opened.splice(0)) store.close?.();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('Config', () => {
  it('puts state.db beside the legacy state.json', () => {
    expect(config.dbPath).toBe(path.join(dir, 'state.db'));
    expect(config.statePath).toBe(path.join(dir, 'state.json'));
  });
});

describe('openStateStore', () => {
  it('migrates every collection and settings from a v2 fixture', () => {
    const source = seedJson(config.statePath);
    for (const name of COLLECTIONS) expect(source[name].length, name).toBeGreaterThanOrEqual(2);

    const doc = open().doc();
    for (const name of COLLECTIONS) expect(doc[name], name).toEqual(source[name]);
    expect(doc.settings).toEqual(source.settings);
    expect(doc.settings.invitesPerDay).toBe(7);
    expect(doc.profile).toEqual(source.profile);
    expect(doc.version).toBe(3);
    // The finished database is one self-contained file; no build leftovers.
    expect(fs.existsSync(`${config.dbPath}.tmp`)).toBe(false);
    expect(fs.existsSync(`${config.dbPath}.tmp-wal`)).toBe(false);
    expect(fs.existsSync(`${config.dbPath}.tmp-shm`)).toBe(false);
  });

  it('approvals survive with used/settled fields intact', () => {
    const source = seedJson(config.statePath);
    const doc = open().doc();
    const used = doc.approvals.find((a) => a.usedAt !== undefined)!;
    expect(used).toMatchObject({
      usedAt: '2026-11-04T11:00:00.000Z', sendStartedAt: '2026-11-04T11:00:01.000Z',
      settledAt: '2026-11-04T11:00:05.000Z', settledAs: 'sent',
    });
    expect(doc.approvals.filter((a) => a.canceledAt !== undefined)).toHaveLength(1);
    expect(doc.approvals).toEqual(source.approvals);
  });

  it('original state.json kept as .migrated', () => {
    seedJson(config.statePath);
    const before = fs.readFileSync(config.statePath, 'utf8');
    const backups = fs.readdirSync(dir).filter((name) => name.startsWith('state.json.bak') || name.startsWith('state.json.snap'));
    open();
    expect(fs.existsSync(config.statePath)).toBe(false);
    expect(fs.readFileSync(`${config.statePath}.migrated`, 'utf8')).toBe(before);
    for (const name of backups) expect(fs.existsSync(path.join(dir, name)), name).toBe(true);
  });

  it('fsyncs the directory after state.db lands and before state.json is renamed', () => {
    seedJson(config.statePath);
    const events: string[] = [];
    const dirFds = new Set<number>();
    const realOpen = fs.openSync;
    const realRename = fs.renameSync;
    const renameSpy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      events.push(`rename ${path.basename(String(from))}->${path.basename(String(to))}`);
      realRename(from, to);
    });
    const openSpy = vi.spyOn(fs, 'openSync').mockImplementation(((p: fs.PathLike, flags?: fs.OpenMode, mode?: fs.Mode) => {
      const fd = realOpen(p, flags, mode);
      if (String(p) === dir) dirFds.add(fd);
      return fd;
    }) as typeof fs.openSync);
    const realFsync = fs.fsyncSync;
    const fsyncSpy = vi.spyOn(fs, 'fsyncSync').mockImplementation((fd) => {
      if (dirFds.has(fd as number)) events.push('fsync dir');
      realFsync(fd);
    });
    try {
      open();
    } finally {
      renameSpy.mockRestore();
      openSpy.mockRestore();
      fsyncSpy.mockRestore();
    }
    const dbRename = events.indexOf('rename state.db.tmp->state.db');
    const jsonRename = events.indexOf('rename state.json->state.json.migrated');
    expect(dbRename).toBeGreaterThan(-1);
    expect(jsonRename).toBeGreaterThan(dbRename);
    expect(events.slice(dbRename + 1, jsonRename)).toContain('fsync dir');
  });

  it('corrupt state.json: no state.db created, original untouched', () => {
    fs.writeFileSync(config.statePath, '{"version":2,"campaigns"[', { mode: 0o600 });
    const before = fs.readdirSync(dir).sort();
    let thrown: unknown;
    try { openStateStore(config, now); } catch (err) { thrown = err; }
    expect(thrown).toBeInstanceOf(AppError);
    expect((thrown as AppError).code).toBe('INVALID_INPUT');
    expect(fs.readFileSync(config.statePath, 'utf8')).toBe('{"version":2,"campaigns"[');
    expect(fs.existsSync(config.dbPath)).toBe(false);
    expect(fs.readdirSync(dir).sort()).toEqual(before);
  });

  it('a build that fails its check leaves state.json in use and no database behind', () => {
    seedJson(config.statePath);
    const before = fs.readFileSync(config.statePath, 'utf8');
    // The reopened tmp comes back short one campaign: the count check must refuse it.
    const real = SqliteStateStore.prototype.doc;
    const spy = vi.spyOn(SqliteStateStore.prototype, 'doc').mockImplementation(function (this: SqliteStateStore) {
      const doc = real.call(this);
      return { ...doc, campaigns: doc.campaigns.slice(1) };
    });
    try {
      expect(() => openStateStore(config, now)).toThrow(/does not match/);
    } finally {
      spy.mockRestore();
    }
    expect(fs.readFileSync(config.statePath, 'utf8')).toBe(before);
    expect(fs.existsSync(config.dbPath)).toBe(false);
    expect(fs.readdirSync(dir).filter((name) => name.startsWith('state.db'))).toEqual([]);
    expect(fs.existsSync(`${config.statePath}.lock`)).toBe(false);
    // The next start migrates cleanly from the untouched original.
    expect(open().doc().campaigns).toHaveLength(3);
  });

  it('leftover state.db.tmp from a crash is discarded and rebuilt', () => {
    const source = seedJson(config.statePath);
    // A crashed earlier run: a half-written tmp with junk rows and a stray WAL.
    const crashed = new SqliteStateStore(`${config.dbPath}.tmp`);
    crashed.update((doc) => { doc.campaigns.push({ ...source.campaigns[0]!, id: 'cmp_junk' }); });
    crashed.close();
    fs.writeFileSync(`${config.dbPath}.tmp-wal`, 'garbage');

    const doc = open().doc();
    expect(doc.campaigns).toEqual(source.campaigns);
    expect(doc.campaigns.some((c) => c.id === 'cmp_junk')).toBe(false);
    expect(fs.existsSync(`${config.dbPath}.tmp`)).toBe(false);
    expect(fs.existsSync(`${config.dbPath}.tmp-wal`)).toBe(false);
  });

  it('second openStateStore call reuses state.db without touching state.json.migrated', () => {
    seedJson(config.statePath);
    const first = open();
    first.update((doc) => { doc.settings.invitesPerDay = 3; });
    const migrated = `${config.statePath}.migrated`;
    const stat = fs.statSync(migrated);
    const bytes = fs.readFileSync(migrated, 'utf8');

    const second = open();
    expect(second.doc().settings.invitesPerDay).toBe(3);
    expect(fs.statSync(migrated).mtimeMs).toBe(stat.mtimeMs);
    expect(fs.readFileSync(migrated, 'utf8')).toBe(bytes);
    expect(fs.existsSync(config.statePath)).toBe(false);
  });

  it('a state.json that reappears next to state.db is ignored', () => {
    open().update((doc) => { doc.settings.invitesPerDay = 4; });
    fs.writeFileSync(config.statePath, JSON.stringify({ version: 2, campaigns: [] }), { mode: 0o600 });
    expect(open().doc().settings.invitesPerDay).toBe(4);
    expect(fs.existsSync(config.statePath)).toBe(true);
  });

  it('creates an empty database when neither file exists', () => {
    const store = open();
    expect(store.doc().campaigns).toEqual([]);
    store.update((doc) => { doc.settings.invitesPerDay = 2; });
    expect(fs.existsSync(config.dbPath)).toBe(true);
    expect(fs.existsSync(config.statePath)).toBe(false);
  });

  it('export_data output re-imports into a fresh sqlite store', async () => {
    const source = seedJson(config.statePath);
    const deps = (store: Store): Deps => ({ store, config, now } as unknown as Deps);
    const bundle = JSON.parse(JSON.stringify(await exportData(deps(new Store({ stateFile: open(), now })), {})));

    const freshDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-migrate-fresh-'));
    try {
      const freshConfig = loadConfig({ LINKEDIN_MCP_DATA_DIR: freshDir });
      const fresh = openStateStore(freshConfig, now) as SqliteStateStore;
      const store = new Store({ stateFile: fresh, now });
      const result = await importData(deps(store), { data: bundle, mode: 'replace' });
      expect(result.imported).toBe(true);
      const reloaded = new SqliteStateStore(freshConfig.dbPath, now);
      const doc = reloaded.doc();
      for (const name of ['campaigns', 'jobs', 'people', 'targets', 'interactions', 'variants', 'media'] as const) {
        expect(doc[name], name).toEqual(source[name]);
      }
      expect(doc.approvals.map((a) => a.id)).toEqual(source.approvals.map((a) => a.id));
      expect(doc.settings).toEqual(source.settings);
      expect(doc.profile).toEqual(source.profile);
      reloaded.close();
      fresh.close();
    } finally {
      fs.rmSync(freshDir, { recursive: true, force: true });
    }
  });
});
