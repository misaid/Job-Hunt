import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import { captureMedia } from '../../src/tools/media.js';
import { loadConfig } from '../../src/config.js';
import type { Deps } from '../../src/deps.js';
import type { Browser } from '../../src/browser/adapter.js';
import type { RawPerson } from '../../src/types.js';
import { personMediaKey, companyMediaKey, mediaFileFor } from '../../src/media/paths.js';
import type { MediaSink } from '../../src/media/sink.js';

let dir: string;
let store: Store;
const NOW = new Date('2026-10-20T12:00:00.000Z');
const NAVIGATED: string[] = [];

const raw = (slug: string, company = 'Acme'): RawPerson => ({
  profileSlug: slug, name: slug, headline: 'Engineer at Acme', company,
  profileUrl: `https://www.linkedin.com/in/${slug}`, degree: 2,
});

/** A browser stub that records visits and writes media via the sink. */
function stubBrowser(sink: MediaSink, broken: string[] = []): Browser {
  return {
    info: async () => ({ valid: true }),
    ensure: async () => ({ valid: true }),
    resolveCompanyId: async ({ company }) => {
      NAVIGATED.push(`company:${company}`);
      await sink.capture({ kind: 'company', key: companyMediaKey(company), source: 'company_page' }, async () => undefined);
      return '2711891';
    },
    getProfile: async (slug) => {
      NAVIGATED.push(`profile:${slug}`);
      if (broken.includes(slug)) throw new Error('the profile page did not load');
      await sink.capture({ kind: 'person', key: personMediaKey(slug), source: 'profile' }, async () => undefined);
      return { profileSlug: slug, name: slug, headline: 'Engineer', company: 'Acme', relationship: 'none', degree: 2 };
    },
    searchPeople: async () => [],
    checkRelationship: async () => [],
    searchJobs: async () => ({ jobs: [], hiddenRemote: 0 }),
    sendInvite: async () => ({ status: 'sent' }),
    sendMessage: async () => ({ status: 'sent' }),
  };
}

/** Records a media file the way the real sink would, without a browser. */
function fakeCapture(storeObj: Store) {
  return {
    async capture(input: { kind: 'person' | 'company'; key: string; source: 'search' | 'profile' | 'company_page' | 'backfill' }, writePng: (abs: string) => Promise<void>) {
      await writePng('x');
      return storeObj.upsertMedia({ ...input, file: mediaFileFor(input.kind, input.key), source: input.source });
    },
  };
}

function depsWith(browser: Browser, sink: MediaSink): Deps {
  return {
    store,
    browser,
    media: sink,
    config: { ...loadConfig({}), dataDir: dir },
    now: () => NOW,
    sleep: async () => undefined,
    random: () => 0.5,
  };
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => NOW });
  NAVIGATED.length = 0;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('captureMedia', () => {
  it('visits only people with no media, up to the limit', async () => {
    for (const slug of ['a', 'b', 'c']) store.upsertPerson(raw(slug));
    const sink = fakeCapture(store);
    const result = await captureMedia(depsWith(stubBrowser(sink), sink), { kinds: ['person'], limit: 2 });

    expect(NAVIGATED).toEqual(['profile:a', 'profile:b']);
    expect(result.captured).toBe(2);
    expect(result.remaining).toBe(1);
  });

  it('never revisits a person that already has media', async () => {
    store.upsertPerson(raw('a'));
    store.upsertMedia({ kind: 'person', key: 'a', file: 'media/people/a.png', source: 'search' });
    const sink = fakeCapture(store);

    const result = await captureMedia(depsWith(stubBrowser(sink), sink), { kinds: ['person'] });

    expect(NAVIGATED).toEqual([]);
    expect(result.captured).toBe(0);
    expect(result.remaining).toBe(0);
  });

  it('counts a page that will not load as failed and keeps going', async () => {
    store.upsertPerson(raw('a'));
    store.upsertPerson(raw('b'));
    const sink = fakeCapture(store);

    const result = await captureMedia(depsWith(stubBrowser(sink, ['b']), sink), { kinds: ['person'] });

    expect(NAVIGATED).toEqual(['profile:a', 'profile:b']);
    expect(result.captured).toBe(1);
    expect(result.failed).toBe(1);
    expect(result.remaining).toBe(1);
  });

  it('backfills company logos from campaign companies', async () => {
    store.createCampaign({ company: 'Acme, Inc.', roleTitle: 'SWE', jobDescription: 'x' });
    const sink = fakeCapture(store);

    const result = await captureMedia(depsWith(stubBrowser(sink), sink), { kinds: ['company'] });

    expect(NAVIGATED).toEqual(['company:Acme, Inc.']);
    expect(result.captured).toBe(1);
  });
});
