# Media Capture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Capture people's LinkedIn profile photos and company logos into a private local media directory, opportunistically during page loads the MCP already performs, plus an explicit paced backfill tool.

**Architecture:** A `media` collection in the store records what has been captured; PNG bytes live under `<dataDir>/media/`. The browser adapter gains a narrow `MediaSink` dependency so it can hand a screenshot thunk to the store without knowing about the store. Capture is always best-effort: any failure is swallowed so the operation doing real work is never broken by a missing picture.

**Tech Stack:** TypeScript (strict, `NodeNext`, explicit `.js` import suffixes), Node >= 22, Playwright, vitest (`environment: 'node'`).

**Spec:** `docs/superpowers/specs/2026-10-20-cockpit-dashboard-and-media-capture-design.md` (Part 5, "Media capture")

## Global Constraints

- **No new runtime dependencies.** Runtime deps are exactly `@modelcontextprotocol/sdk`, `playwright`, `zod`. Dev: `@types/node`, `tsx`, `typescript`, `vitest`. Do not add an image library.
- **Media is private.** Directories `0700`, files `0600`, all under `<dataDir>` (`~/.local/share/linkedin-mcp`, override `LINKEDIN_MCP_DATA_DIR`). Nothing is written into the repo.
- **Capture is best-effort.** A failed/missing capture must never throw out of `MediaSink.capture`, never fail a search, and never fail a profile read. This mirrors `captureArtifacts` in `src/browser/artifacts.ts:28-40`.
- **No automatic runs.** Nothing captures on a timer or loop. `capture_media` is human-triggered, paced with the existing `awaitDelay(settings, sleep, random)`, and bounded by `limit`.
- **Media keys:** people are keyed by `profileSlug`; companies are keyed by the normalized company name. Unique on `(kind, key)`.
- **Files:** `media/people/<key>.png` and `media/companies/<key>.png`, paths stored relative to the data dir.
- **TypeScript style:** `import type` for type-only imports, explicit `.js` suffixes on relative imports, `noUncheckedIndexedAccess` is on (indexed access yields `T | undefined`), `strict` is on.
- **Commits:** conventional-commit prefixes as used in this repo (`feat:`, `fix:`, `test:`, `docs:`). Never commit from inside a task without running that task's tests first.

## Review Focus

Five input classes the spec implies that no task's own tests would otherwise exercise. Each gets its test in the task named here.

1. **A `state.json` written before this feature exists** (no `media` key at all) — the store must load it, report zero media, and not throw. Test in Task 1.
2. **A card whose image is a placeholder** (`about:blank`, `data:`, `blob:`, empty) — no media record is written and the parent operation still returns its results. Tests in Task 3 and Task 5.
3. **The same company reached through a campaign and through a job posting** — one shared logo key, so the logo is not captured twice under different names. Test in Task 2.
4. **A capture target that does not exist** (no `<img>` in scope, or a locator that matches nothing) — `capture_media` counts it `failed` and continues; the avatar is simply absent. Test in Task 5.
5. **A company name containing punctuation or path characters** (`../../etc`, `Acme, Inc.`) — the key is filesystem-safe and cannot escape the media directory. Test in Task 2.

---

### Task 1: Media records in the store

**Files:**
- Modify: `src/types.ts` (append media types after `Job`, around line 164)
- Modify: `src/store/state.ts` (`StateDoc`, `defaultState`, `doc()` merge)
- Modify: `src/store/repository.ts` (add media methods + `listPeople` after `listInteractions`, around line 474)
- Test: `tests/store/media.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `MediaKind = 'person' | 'company'`, `MediaSource = 'search' | 'profile' | 'company_page' | 'backfill'`, `MediaRecord { id, kind, key, file, capturedAt, source }` from `src/types.js`; `StateDoc.media: MediaRecord[]`; `Store.listMedia(): MediaRecord[]`, `Store.getMedia(kind: MediaKind, key: string): MediaRecord | undefined`, `Store.upsertMedia(input: { kind: MediaKind; key: string; file: string; source: MediaSource }): MediaRecord`, `Store.listPeople(): Person[]`.

- [ ] **Step 1: Write the failing test**

Create `tests/store/media.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { RawPerson } from '../../src/types.js';

let dir: string;
let store: Store;
const NOW = new Date('2026-10-20T12:00:00.000Z');

const raw = (slug: string): RawPerson => ({
  profileSlug: slug, name: 'Dana Reed', headline: 'Staff Engineer', company: 'Acme',
  profileUrl: `https://www.linkedin.com/in/${slug}`, degree: 2,
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => NOW });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('Store media', () => {
  it('creates one record per (kind, key) and refreshes it on recapture', () => {
    const first = store.upsertMedia({ kind: 'person', key: 'dana-reed', file: 'media/people/dana-reed.png', source: 'search' });
    expect(first.id).toMatch(/^med_/);
    expect(first.capturedAt).toBe(NOW.toISOString());

    store.upsertMedia({ kind: 'person', key: 'dana-reed', file: 'media/people/dana-reed.png', source: 'backfill' });
    expect(store.listMedia()).toHaveLength(1);
    expect(store.getMedia('person', 'dana-reed')?.source).toBe('backfill');
  });

  it('keeps a person and a company with the same key apart', () => {
    store.upsertMedia({ kind: 'person', key: 'acme', file: 'media/people/acme.png', source: 'search' });
    store.upsertMedia({ kind: 'company', key: 'acme', file: 'media/companies/acme.png', source: 'company_page' });
    expect(store.listMedia()).toHaveLength(2);
    expect(store.getMedia('company', 'acme')?.file).toBe('media/companies/acme.png');
  });

  it('returns undefined for a key that was never captured', () => {
    expect(store.getMedia('person', 'nobody')).toBeUndefined();
  });

  it('loads a state file that predates the media collection', () => {
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ version: 1, campaigns: [] }), { mode: 0o600 });
    const legacy = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => NOW });
    expect(legacy.raw().media).toEqual([]);
    expect(legacy.listMedia()).toEqual([]);
    expect(legacy.getMedia('person', 'dana-reed')).toBeUndefined();
  });

  it('lists every stored person for backfill walking', () => {
    store.upsertPerson(raw('dana-reed'));
    store.upsertPerson(raw('sam-lu'));
    expect(store.listPeople().map((p) => p.profileSlug).sort()).toEqual(['dana-reed', 'sam-lu']);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/store/media.test.ts`
Expected: FAIL — `store.upsertMedia is not a function` (and a type error on `media`/`listPeople`).

- [ ] **Step 3: Add the media types**

Append to `src/types.ts`:

```ts
export type MediaKind = 'person' | 'company';
export type MediaSource = 'search' | 'profile' | 'company_page' | 'backfill';

export interface MediaRecord {
  id: string;
  kind: MediaKind;
  /** profileSlug for people; the normalized company name for companies. */
  key: string;
  /** Path relative to the data dir, e.g. media/people/dana-reed.png */
  file: string;
  capturedAt: string;
  source: MediaSource;
}
```

- [ ] **Step 4: Add the state slot**

In `src/store/state.ts`: add `MediaRecord` to the type import, add the field to `StateDoc` after `variants`:

```ts
export interface StateDoc {
  version: 1;
  campaigns: Campaign[];
  jobs: Job[];
  people: Person[];
  targets: Target[];
  interactions: Interaction[];
  approvals: Approval[];
  variants: Variant[];
  media: MediaRecord[];
  settings: Settings;
}
```

In `defaultState()`, add `media: [],` after `variants: [],`.

In `doc()`, add `media: parsed.media ?? [],` to the merged object, after the `variants` line.

- [ ] **Step 5: Add the store methods**

In `src/store/repository.ts`: add `MediaKind`, `MediaRecord`, `MediaSource` to the `../types.js` type import, then add these methods after `listInteractions`:

```ts
  listPeople(): Person[] {
    return [...this.raw().people];
  }

  listMedia(): MediaRecord[] {
    return [...this.raw().media];
  }

  getMedia(kind: MediaKind, key: string): MediaRecord | undefined {
    return this.raw().media.find((record) => record.kind === kind && record.key === key);
  }

  upsertMedia(input: { kind: MediaKind; key: string; file: string; source: MediaSource }): MediaRecord {
    const at = this.clock().toISOString();
    const existing = this.raw().media.find((record) => record.kind === input.kind && record.key === input.key);
    if (existing) {
      existing.file = input.file;
      existing.source = input.source;
      existing.capturedAt = at;
      this.persist();
      return existing;
    }
    const record: MediaRecord = {
      id: `med_${randomUUID()}`,
      kind: input.kind,
      key: input.key,
      file: input.file,
      capturedAt: at,
      source: input.source,
    };
    this.raw().media.push(record);
    this.persist();
    return record;
  }
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npx vitest run tests/store/media.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 7: Run the whole suite and typecheck**

Run: `npm test && npm run typecheck`
Expected: PASS. The legacy-state test proves Review Focus item 1.

- [ ] **Step 8: Commit**

```bash
git add src/types.ts src/store/state.ts src/store/repository.ts tests/store/media.test.ts
git commit -m "feat: add media records to the store"
```

---

### Task 2: Media paths and key derivation

**Files:**
- Create: `src/media/paths.ts`
- Test: `tests/media/paths.test.ts`

**Interfaces:**
- Consumes: `MediaKind` from `src/types.js`.
- Produces: `safeMediaKey(raw: string): string`, `mediaDirFor(kind: MediaKind): string`, `mediaFileFor(kind: MediaKind, key: string): string`, `mediaAbsPath(dataDir: string, file: string): string`, `personMediaKey(profileSlug: string): string`, `companyMediaKey(company: string): string`.

- [ ] **Step 1: Write the failing test**

Create `tests/media/paths.test.ts`:

```ts
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  companyMediaKey, mediaAbsPath, mediaDirFor, mediaFileFor, personMediaKey, safeMediaKey,
} from '../../src/media/paths.js';

describe('safeMediaKey', () => {
  it('lowercases and hyphenates punctuation', () => {
    expect(safeMediaKey('Acme, Inc.')).toBe('acme-inc');
  });

  it('strips path separators so a key cannot escape the media directory', () => {
    expect(safeMediaKey('../../etc/passwd')).toBe('etc-passwd');
    expect(safeMediaKey('..')).toBe('unknown');
    expect(safeMediaKey('/')).toBe('unknown');
  });

  it('falls back to "unknown" for an empty or unusable key', () => {
    expect(safeMediaKey('')).toBe('unknown');
    expect(safeMediaKey('   ')).toBe('unknown');
    expect(safeMediaKey('!!!')).toBe('unknown');
  });

  it('bounds the length', () => {
    expect(safeMediaKey('a'.repeat(200))).toHaveLength(80);
  });

  it('keeps a uuid-shaped id intact', () => {
    expect(safeMediaKey('per_9f8c1d2e-3a4b-5c6d-7e8f-9a0b1c2d3e4f'))
      .toBe('per_9f8c1d2e-3a4b-5c6d-7e8f-9a0b1c2d3e4f');
  });
});

describe('media file layout', () => {
  it('puts people and companies in separate directories', () => {
    expect(mediaDirFor('person')).toBe('media/people');
    expect(mediaDirFor('company')).toBe('media/companies');
    expect(mediaFileFor('person', 'dana-reed')).toBe('media/people/dana-reed.png');
    expect(mediaFileFor('company', 'acme')).toBe('media/companies/acme.png');
  });

  it('resolves an absolute path under the data dir', () => {
    expect(mediaAbsPath('/data', 'media/people/dana-reed.png'))
      .toBe(path.join('/data', 'media', 'people', 'dana-reed.png'));
  });

  it('resolves to the media directory even for a hostile key', () => {
    const file = mediaFileFor('company', '../../etc/passwd');
    const abs = mediaAbsPath('/data', file);
    expect(abs).toBe('/data/media/companies/etc-passwd.png');
  });
});

describe('media keys per entity', () => {
  it('keys a person by profile slug', () => {
    expect(personMediaKey('Dana-Reed')).toBe('dana-reed');
  });

  it('keys a company by its normalized name, the same way from a campaign or a job posting', () => {
    expect(companyMediaKey('Acme')).toBe('acme');
    expect(companyMediaKey('Acme')).toBe(companyMediaKey(' Acme '));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/media/paths.test.ts`
Expected: FAIL — cannot resolve `../../src/media/paths.js`.

- [ ] **Step 3: Write the implementation**

Create `src/media/paths.ts`:

```ts
import path from 'node:path';
import type { MediaKind } from '../types.js';

const MAX_KEY_LENGTH = 80;

/**
 * A filesystem-safe fragment usable as a media key and file name. Anything that
 * is not a lowercase letter, digit, dot, underscore, or hyphen becomes a hyphen;
 * leading and trailing separators are removed so a key can never become a path
 * segment like `..` or start with `/`.
 */
export function safeMediaKey(raw: string): string {
  const cleaned = (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  if (cleaned.length === 0) return 'unknown';
  return cleaned.slice(0, MAX_KEY_LENGTH).replace(/[-.]+$/g, '') || 'unknown';
}

export function personMediaKey(profileSlug: string): string {
  return safeMediaKey(profileSlug);
}

/**
 * Companies are keyed by name, not by numeric id: a company reached through a
 * campaign (`Campaign.company`) and the same company reached through a job
 * posting (`Job.company`) must resolve to one shared logo.
 */
export function companyMediaKey(company: string): string {
  return safeMediaKey(company);
}

export function mediaDirFor(kind: MediaKind): string {
  return kind === 'person' ? 'media/people' : 'media/companies';
}

/** Path relative to the data dir. */
export function mediaFileFor(kind: MediaKind, key: string): string {
  return `${mediaDirFor(kind)}/${safeMediaKey(key)}.png`;
}

export function mediaAbsPath(dataDir: string, file: string): string {
  return path.join(dataDir, file);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/media/paths.test.ts`
Expected: PASS. Covers Review Focus items 3 and 5.

- [ ] **Step 5: Commit**

```bash
git add src/media/paths.ts tests/media/paths.test.ts
git commit -m "feat: derive filesystem-safe media keys"
```

---

### Task 3: Choosing which image on a card is the photo

**Files:**
- Create: `src/media/locate.ts`
- Test: `tests/media/locate.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `isMediaImageSrc(src: string | undefined): boolean`, `pickMediaImageIndex(srcs: readonly (string | undefined)[]): number | undefined`, `pickMediaImageSrc(srcs: readonly (string | undefined)[]): string | undefined`, `safeSlugForSelector(slug: string): string`, `personCardSelector(profileSlug: string): string`, `mediaImagesSelector(scope: string): string`.

- [ ] **Step 1: Write the failing test**

Create `tests/media/locate.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import {
  isMediaImageSrc, mediaImagesSelector, personCardSelector, pickMediaImageIndex, pickMediaImageSrc, safeSlugForSelector,
} from '../../src/media/locate.js';

const CDN = 'https://media.licdn.com/dms/image/v2/D4E03AQHabc/profile-displayphoto-shrink_100_100/0/1699999999999?e=1&v=beta';

describe('isMediaImageSrc', () => {
  it('accepts a LinkedIn media CDN URL, with or without a query string', () => {
    expect(isMediaImageSrc(CDN)).toBe(true);
    expect(isMediaImageSrc(CDN.split('?')[0])).toBe(true);
    expect(isMediaImageSrc('https://media.licdn.com/dms/image/abc/company-logo_100_100')).toBe(true);
  });

  it('rejects placeholders LinkedIn renders while an image loads', () => {
    expect(isMediaImageSrc('about:blank')).toBe(false);
    expect(isMediaImageSrc('data:image/gif;base64,R0lGOD')).toBe(false);
    expect(isMediaImageSrc('blob:https://www.linkedin.com/1234')).toBe(false);
    expect(isMediaImageSrc('')).toBe(false);
    expect(isMediaImageSrc('   ')).toBe(false);
    expect(isMediaImageSrc(undefined)).toBe(false);
  });

  it('rejects an inline svg ghost image', () => {
    expect(isMediaImageSrc('/aero-v1/sc/h/placeholder-ghost')).toBe(false);
  });
});

describe('pickMediaImageIndex', () => {
  it('prefers the media CDN image over other images in the same scope', () => {
    expect(pickMediaImageIndex(['about:blank', CDN, '/aero-v1/sc/h/ghost'])).toBe(1);
  });

  it('falls back to the first usable src when no CDN image is present', () => {
    expect(pickMediaImageIndex(['about:blank', 'https://static.licdn.com/aero-v1/sc/h/ghost'])).toBe(1);
  });

  it('returns undefined when every candidate is a placeholder', () => {
    expect(pickMediaImageIndex(['about:blank', '', 'data:image/gif;base64,R0lGOD'])).toBeUndefined();
    expect(pickMediaImageIndex([])).toBeUndefined();
    expect(pickMediaImageIndex([undefined])).toBeUndefined();
  });
});

describe('pickMediaImageSrc', () => {
  it('returns the chosen src and tolerates undefined entries', () => {
    expect(pickMediaImageSrc([undefined, CDN])).toBe(CDN);
    expect(pickMediaImageSrc([])).toBeUndefined();
  });
});

describe('selectors', () => {
  it('scopes a person card by the profile link it contains', () => {
    expect(personCardSelector('dana-reed')).toBe('[role="listitem"]:has(a[href*="/in/dana-reed/"])');
  });

  it('strips characters that would break out of the selector', () => {
    expect(safeSlugForSelector('a"]:has(x)')).toBe('ahasx');
    expect(personCardSelector('dana"]')).toBe('[role="listitem"]:has(a[href*="/in/dana/"])');
  });

  it('builds an image selector inside a scope', () => {
    expect(mediaImagesSelector('main')).toBe('main img');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/media/locate.test.ts`
Expected: FAIL — cannot resolve `../../src/media/locate.js`.

- [ ] **Step 3: Write the implementation**

Create `src/media/locate.ts`:

```ts
const MEDIA_CDN = /(media\.licdn\.com|licdn\.com\/dms\/)/i;
const UNUSABLE_SRC = /^(about:blank|data:|blob:)$/i;

/** LinkedIn's image CDN. Selectors in this repo are class-name-free on purpose. */
export function isMediaImageSrc(src: string | undefined): boolean {
  return MEDIA_CDN.test((src ?? '').trim());
}

function isUsableSrc(src: string | undefined): boolean {
  const value = (src ?? '').trim();
  if (value.length === 0) return false;
  return !UNUSABLE_SRC.test(value) && !/^data:/i.test(value) && !/^blob:/i.test(value);
}

/**
 * Which image in a scope is the person's photo or the company's logo. Prefers
 * the media CDN so icon fonts and ghost placeholders lose, but falls back to the
 * first usable src so a page that serves images elsewhere still yields a photo.
 */
export function pickMediaImageIndex(srcs: readonly (string | undefined)[]): number | undefined {
  let fallback: number | undefined;
  for (let index = 0; index < srcs.length; index += 1) {
    const src = srcs[index];
    if (isMediaImageSrc(src)) return index;
    if (fallback === undefined && isUsableSrc(src)) fallback = index;
  }
  return fallback;
}

export function pickMediaImageSrc(srcs: readonly (string | undefined)[]): string | undefined {
  const index = pickMediaImageIndex(srcs);
  return index === undefined ? undefined : srcs[index];
}

/** Only characters a LinkedIn public identifier can contain. */
export function safeSlugForSelector(slug: string): string {
  return (slug ?? '').replace(/[^A-Za-z0-9\-_%]/g, '');
}

/**
 * A result card is identified by the profile link it contains rather than by a
 * class name, which LinkedIn changes.
 */
export function personCardSelector(profileSlug: string): string {
  return `[role="listitem"]:has(a[href*="/in/${safeSlugForSelector(profileSlug)}/"])`;
}

export function mediaImagesSelector(scope: string): string {
  return `${scope} img`;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/media/locate.test.ts`
Expected: PASS. Covers Review Focus item 2.

- [ ] **Step 5: Commit**

```bash
git add src/media/locate.ts tests/media/locate.test.ts
git commit -m "feat: locate profile photos and logos by image src"
```

---

### Task 4: The media sink

**Files:**
- Create: `src/media/sink.ts`
- Test: `tests/media/sink.test.ts`

**Interfaces:**
- Consumes: `Store` from `src/store/repository.js` (its `upsertMedia` from Task 1), `Config` from `src/config.js`, `mediaFileFor`/`mediaAbsPath` from Task 2.
- Produces: `MediaSink` interface with `capture(input: { kind: MediaKind; key: string; source: MediaSource }, writePng: (absPath: string) => Promise<void>): Promise<MediaRecord | undefined>`, and `createMediaSink(store: Store, config: Config): MediaSink`.

- [ ] **Step 1: Write the failing test**

Create `tests/media/sink.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import { createMediaSink } from '../../src/media/sink.js';
import { loadConfig } from '../../src/config.js';

let dir: string;
let store: Store;
let sink: ReturnType<typeof createMediaSink>;
const NOW = new Date('2026-10-20T12:00:00.000Z');

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => NOW });
  sink = createMediaSink(store, { ...loadConfig({}), dataDir: dir });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('MediaSink.capture', () => {
  it('writes the png into the private media directory and records it', async () => {
    const record = await sink.capture({ kind: 'person', key: 'dana-reed', source: 'search' }, async (abs) => {
      fs.writeFileSync(abs, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    });

    expect(record).toMatchObject({ kind: 'person', key: 'dana-reed', file: 'media/people/dana-reed.png', source: 'search' });
    const abs = path.join(dir, 'media', 'people', 'dana-reed.png');
    expect(fs.existsSync(abs)).toBe(true);
    expect(fs.statSync(abs).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.join(dir, 'media', 'people')).mode & 0o777).toBe(0o700);
    expect(store.getMedia('person', 'dana-reed')).toBeDefined();
  });

  it('records nothing and throws nothing when the screenshot fails', async () => {
    const record = await sink.capture({ kind: 'person', key: 'dana-reed', source: 'search' }, async () => {
      throw new Error('locator resolved to no element');
    });

    expect(record).toBeUndefined();
    expect(store.listMedia()).toEqual([]);
  });

  it('records nothing for a zero-byte image', async () => {
    const record = await sink.capture({ kind: 'company', key: 'acme', source: 'company_page' }, async (abs) => {
      fs.writeFileSync(abs, '');
    });

    expect(record).toBeUndefined();
    expect(store.listMedia()).toEqual([]);
  });

  it('replaces the bytes and keeps one record on recapture', async () => {
    const write = (body: string) => async (abs: string) => { fs.writeFileSync(abs, body); };
    await sink.capture({ kind: 'person', key: 'dana-reed', source: 'search' }, write('first'));
    await sink.capture({ kind: 'person', key: 'dana-reed', source: 'backfill' }, write('second-with-more-bytes'));

    expect(store.listMedia()).toHaveLength(1);
    expect(fs.readFileSync(path.join(dir, 'media', 'people', 'dana-reed.png'), 'utf8')).toBe('second-with-more-bytes');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/media/sink.test.ts`
Expected: FAIL — cannot resolve `../../src/media/sink.js`.

- [ ] **Step 3: Write the implementation**

Create `src/media/sink.ts`:

```ts
import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../config.js';
import type { Store } from '../store/repository.js';
import type { MediaKind, MediaRecord, MediaSource } from '../types.js';
import { mediaAbsPath, mediaFileFor } from './paths.js';

export interface MediaCaptureInput {
  kind: MediaKind;
  key: string;
  source: MediaSource;
}

/**
 * The browser adapter hands over a thunk that writes the PNG bytes; the sink owns
 * where the file goes and how it is recorded. Capture is best-effort by design:
 * it returns undefined instead of throwing, so a page that will not produce a
 * picture never breaks the search or profile read that was doing real work.
 */
export interface MediaSink {
  capture(input: MediaCaptureInput, writePng: (absPath: string) => Promise<void>): Promise<MediaRecord | undefined>;
}

export function createMediaSink(store: Store, config: Config): MediaSink {
  return {
    async capture(input, writePng) {
      try {
        const file = mediaFileFor(input.kind, input.key);
        const abs = mediaAbsPath(config.dataDir, file);
        fs.mkdirSync(path.dirname(abs), { recursive: true, mode: 0o700 });
        await writePng(abs);
        const size = fs.statSync(abs).size;
        if (size === 0) {
          fs.rmSync(abs, { force: true });
          return undefined;
        }
        fs.chmodSync(abs, 0o600);
        return store.upsertMedia({ kind: input.kind, key: input.key, file, source: input.source });
      } catch {
        return undefined;
      }
    },
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/media/sink.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/media/sink.ts tests/media/sink.test.ts
git commit -m "feat: add a best-effort media sink"
```

---

### Task 5: Capture during people search, profile reads, and company-page reads

**Files:**
- Modify: `src/browser/adapter.ts` (constructor around line 46; `searchPeople` around line 92; `getProfile` around line 120; `resolveCompanyId` around line 72)
- Modify: `tests/browser/adapter-reads.test.ts` (fake session gains `locator`; every `new PlaywrightBrowser(...)` call site is updated in Task 6 if needed — the media parameter is optional, so existing calls keep working)
- Test: `tests/browser/adapter-media.test.ts`

**Interfaces:**
- Consumes: `MediaSink` (Task 4), `personCardSelector`/`mediaImagesSelector`/`pickMediaImageIndex` (Task 3), `personMediaKey`/`companyMediaKey` (Task 2).
- Produces: `PlaywrightBrowser` gains an optional third constructor parameter `media: MediaSink`; private method `captureScopedMedia(kind: MediaKind, key: string, source: MediaSource, scope: string): Promise<void>`.

- [ ] **Step 1: Write the failing test**

Create `tests/browser/adapter-media.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { PlaywrightBrowser } from '../../src/browser/adapter.js';
import type { SessionHandle } from '../../src/browser/session.js';
import type { MediaCaptureInput, MediaSink } from '../../src/media/sink.js';
import type { MediaRecord } from '../../src/types.js';

const CDN = 'https://media.licdn.com/dms/image/v2/D4E03AQHabc/profile-displayphoto-shrink_100_100/0/1699999999999';

/** Records what would have been written, and the src it was chosen from. */
function recordingSink() {
  const calls: Array<{ input: MediaCaptureInput; wrote: boolean }> = [];
  const sink: MediaSink = {
    async capture(input, writePng) {
      calls.push({ input, wrote: true });
      await writePng('does-not-need-to-exist.png').catch(() => undefined);
      return { id: 'med_test', ...input, file: 'x.png', capturedAt: 'now' } as MediaRecord;
    },
  };
  return { sink, calls };
}

interface FakeImage { src: string; screenshotCalls: number }

/**
 * A page whose `locator(selector)` returns a list of images. The selector string
 * itself is asserted by the caller, which is how these tests pin the scoping.
 */
function fakeSession(imagesBySelector: Record<string, FakeImage[]>, html = '') {
  const queried: string[] = [];
  const page = {
    goto: async () => null,
    content: async () => html,
    url: () => 'https://www.linkedin.com/feed/',
    waitForTimeout: async () => undefined,
    waitForSelector: async () => ({}),
    evaluate: async () => [],
    screenshot: async () => undefined,
    locator: (selector: string) => {
      queried.push(selector);
      const images = imagesBySelector[selector] ?? [];
      const api = {
        count: async () => images.length,
        nth: (index: number) => ({
          getAttribute: async (name: string) => (name === 'src' ? (images[index]?.src ?? null) : null),
          screenshot: async () => { const image = images[index]; if (image) image.screenshotCalls += 1; return undefined; },
        }),
      };
      return api;
    },
  };
  const handle = {
    context: { cookies: async () => [{ name: 'li_at', value: 'x'.repeat(120) }] },
    page,
    close: async () => undefined,
  };
  return { handle: handle as unknown as SessionHandle, queried };
}

const resultsPage = (slugs: string[]) => slugs
  .map((slug) => `<div role="listitem"><a href="https://www.linkedin.com/in/${slug}/"><div><p>• 2nd</p></div><div><p>Engineer at Acme</p></div></div></div>`)
  .join('');

describe('PlaywrightBrowser media capture', () => {
  it('captures the avatar of each person found on a search page', async () => {
    const scope = '[role="listitem"]:has(a[href*="/in/dana-reed/"])';
    const image: FakeImage = { src: CDN, screenshotCalls: 0 };
    const { handle, queried } = fakeSession(
      { [`${scope} img`]: [image] },
      `<div role="list" componentkey="SearchResults_FirstResult_people">${resultsPage(['dana-reed'])}</div>`,
    );
    const { sink, calls } = recordingSink();
    const browser = new PlaywrightBrowser(handle, 'screenshots', undefined, sink);

    await browser.searchPeople({ companyId: '6035587', limit: 10, pace: async () => {} });

    expect(queried).toContain(`${scope} img`);
    expect(calls.map((call) => call.input)).toContainEqual({ kind: 'person', key: 'dana-reed', source: 'search' });
    expect(image.screenshotCalls).toBe(1);
  });

  it('skips a card whose only image is a placeholder and still returns the people', async () => {
    const scope = '[role="listitem"]:has(a[href*="/in/dana-reed/"])';
    const placeholder: FakeImage = { src: 'about:blank', screenshotCalls: 0 };
    const { handle } = fakeSession({ [`${scope} img`]: [placeholder] },
      `<div role="list" componentkey="SearchResults_FirstResult_people">${resultsPage(['dana-reed'])}</div>`);
    const { sink, calls } = recordingSink();
    const browser = new PlaywrightBrowser(handle, 'screenshots', undefined, sink);

    const people = await browser.searchPeople({ companyId: '6035587', limit: 10, pace: async () => {} });

    expect(people.map((p) => p.profileSlug)).toEqual(['dana-reed']);
    expect(calls).toEqual([]);
    expect(placeholder.screenshotCalls).toBe(0);
  });

  it('does not fail the search when the media scope matches nothing', async () => {
    const { handle } = fakeSession({}, `<div role="list" componentkey="SearchResults_FirstResult_people">${resultsPage(['dana-reed'])}</div>`);
    const { sink, calls } = recordingSink();
    const browser = new PlaywrightBrowser(handle, 'screenshots', undefined, sink);

    const people = await browser.searchPeople({ companyId: '6035587', limit: 10, pace: async () => {} });

    expect(people.map((p) => p.profileSlug)).toEqual(['dana-reed']);
    expect(calls).toHaveLength(0);
  });

  it('captures the avatar when reading a profile', async () => {
    const image: FakeImage = { src: CDN, screenshotCalls: 0 };
    const { handle, queried } = fakeSession({ 'main img': [image] }, '<html><body><main>Dana Reed</main></body></html>');
    const { sink, calls } = recordingSink();
    const browser = new PlaywrightBrowser(handle, 'screenshots', undefined, sink);

    await browser.getProfile('dana-reed').catch(() => undefined);

    expect(queried).toContain('main img');
    expect(calls.map((call) => call.input)).toContainEqual({ kind: 'person', key: 'dana-reed', source: 'profile' });
    expect(image.screenshotCalls).toBe(1);
  });

  it('captures the logo when a company page is read to resolve its id', async () => {
    const image: FakeImage = { src: CDN, screenshotCalls: 0 };
    const { handle } = fakeSession(
      { 'main img': [image] },
      '<html><body><main><code>{"companyPageUrl":"https://www.linkedin.com/company/2711891/"}</code></main></body></html>',
    );
    const { sink, calls } = recordingSink();
    const browser = new PlaywrightBrowser(handle, 'screenshots', undefined, sink);

    await browser.resolveCompanyId({ company: 'Acme, Inc.' }).catch(() => undefined);

    expect(calls.map((call) => call.input)).toContainEqual({ kind: 'company', key: 'acme-inc', source: 'company_page' });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/browser/adapter-media.test.ts`
Expected: FAIL — the fourth constructor argument is not accepted, and no `locator` calls are made.

- [ ] **Step 3: Add the sink dependency and the scoped-capture helper**

In `src/browser/adapter.ts`, add to the imports:

```ts
import type { MediaSink } from '../media/sink.js';
import { mediaImagesSelector, personCardSelector, pickMediaImageIndex } from '../media/locate.js';
import { companyMediaKey, personMediaKey } from '../media/paths.js';
import type { MediaKind, MediaSource } from '../types.js';
```

Change the constructor (line 46):

```ts
export class PlaywrightBrowser implements Browser {
  constructor(
    private readonly session: SessionHandle,
    private readonly artifactsDir: string,
    private readonly now: () => Date = () => new Date(),
    /** Optional so tests that do not care about media need no stub. Production always passes one. */
    private readonly media: MediaSink = { capture: async () => undefined },
  ) {}
```

Add this private method after `navigate`:

```ts
  /**
   * Screenshot the photo or logo inside `scope` into the media sink. Best-effort:
   * a scope with no usable image, a failed screenshot, or an unwritable directory
   * leaves the parent operation unaffected.
   */
  private async captureScopedMedia(kind: MediaKind, key: string, source: MediaSource, scope: string): Promise<void> {
    await this.media.capture({ kind, key, source }, async (absPath) => {
      const images = this.session.page.locator(mediaImagesSelector(scope));
      const count = await images.count();
      const srcs: Array<string | undefined> = [];
      for (let index = 0; index < count; index += 1) {
        srcs.push(await images.nth(index).getAttribute('src'));
      }
      const chosen = pickMediaImageIndex(srcs);
      if (chosen === undefined) throw new Error('no usable image in scope');
      await images.nth(chosen).screenshot({ path: absPath, timeout: 5_000 });
    });
  }
```

- [ ] **Step 4: Call it from the three read paths**

In `searchPeople`, inside the page loop immediately after `const fresh = parsed.filter(...)` and before the `for (const person of fresh)` loop body that pushes, add a capture for each fresh person:

```ts
      for (const person of fresh) {
        seen.add(person.profileSlug);
        people.push(person);
        // The card is already on screen; the avatar costs a screenshot, not a page load.
        await this.captureScopedMedia('person', personMediaKey(person.profileSlug), 'search', personCardSelector(person.profileSlug));
      }
```

(This replaces the existing `for (const person of fresh) { seen.add(...); people.push(...); }` line.)

In `getProfile`, after the html is parsed:

```ts
  async getProfile(slug: string): Promise<RawProfile> {
    const html = await this.navigate(LINKEDIN.profile(slug), 'profile');
    const profile = parseProfileHtml(html, slug);
    await this.captureScopedMedia('person', personMediaKey(slug), 'profile', 'main');
    return profile;
  }
```

In `resolveCompanyId`, capture the logo on the paths that actually landed on the company page. Replace the `asPage` branch body with:

```ts
    if (asPage) {
      const id = parseCompanyIdFromHtml(await this.navigate(asPage, 'company'));
      if (id) {
        await this.captureScopedMedia('company', companyMediaKey(input.company), 'company_page', 'main');
        return id;
      }
    } else {
      // A companies search yields slugs, not ids, and only when it is unambiguous.
      const slug = parseSoleCompanySlugFromSearchHtml(await this.navigate(LINKEDIN.companyLookup(input.company), 'company-search'));
      if (slug) {
        const id = parseCompanyIdFromHtml(await this.navigate(LINKEDIN.companyPage(slug), 'company'));
        if (id) {
          await this.captureScopedMedia('company', companyMediaKey(input.company), 'company_page', 'main');
          return id;
        }
      }
    }
```

- [ ] **Step 5: Run the new test and the existing adapter tests**

Run: `npx vitest run tests/browser/adapter-media.test.ts tests/browser/adapter-reads.test.ts`
Expected: PASS for both. `adapter-reads.test.ts` must be untouched and still green — the media parameter is optional, so nothing breaks. Covers Review Focus items 2 and 4.

- [ ] **Step 6: Run the whole suite and typecheck**

Run: `npm test && npm run typecheck`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/browser/adapter.ts tests/browser/adapter-media.test.ts
git commit -m "feat: capture avatars and logos during normal page reads"
```

---

### Task 6: Wire the sink and add the paced `capture_media` tool

**Files:**
- Modify: `src/deps.ts` (construct the sink and pass it to `PlaywrightBrowser`)
- Create: `src/tools/media.ts`
- Modify: `src/index.ts` (register the tool)
- Test: `tests/tools/media.test.ts`

**Interfaces:**
- Consumes: `createMediaSink` (Task 4), `Store.listPeople`/`Store.listMedia`/`Store.getMedia` (Task 1), `Browser.resolveCompanyId`/`Browser.getProfile` (Task 5), `awaitDelay` from `src/domain/pacing.js`.
- Produces: `captureMedia(deps: Deps, input: { kinds?: ('person' | 'company')[]; campaignId?: string; limit?: number }): Promise<{ captured: number; skipped: number; failed: number; remaining: number; records: MediaRecord[] }>` and the registered MCP tool `capture_media`.

- [ ] **Step 1: Write the failing test**

Create `tests/tools/media.test.ts`:

```ts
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

let dir: string;
let store: Store;
const NOW = new Date('2026-10-20T12:00:00.000Z');
const NAVIGATED: string[] = [];

const raw = (slug: string, company = 'Acme'): RawPerson => ({
  profileSlug: slug, name: slug, headline: 'Engineer at Acme', company,
  profileUrl: `https://www.linkedin.com/in/${slug}`, degree: 2,
});

/** A browser stub that "captures" by recording visits, or failing for slugs listed in `broken`. */
function stubBrowser(broken: string[] = []): Browser {
  return {
    info: async () => ({ valid: true }),
    ensure: async () => ({ valid: true }),
    resolveCompanyId: async ({ company }) => { NAVIGATED.push(`company:${company}`); return '2711891'; },
    getProfile: async (slug) => {
      NAVIGATED.push(`profile:${slug}`);
      if (broken.includes(slug)) throw new Error('the profile page did not load');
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
function fakeCapture(store: Store) {
  return {
    async capture(input: { kind: 'person' | 'company'; key: string; source: 'backfill' }, writePng: (abs: string) => Promise<void>) {
      await writePng('x');
      return store.upsertMedia({ ...input, file: `media/x/${input.key}.png` });
    },
  };
}

function depsWith(browser: Browser): Deps {
  return {
    store,
    browser,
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
    const deps = depsWith(stubBrowser());
    const sink = fakeCapture(store);
    (deps as Deps & { media: typeof sink }).media = sink;

    // `media` is injected by the tool from deps; see the implementation note below.
    const result = await captureMedia(deps, { kinds: ['person'], limit: 2 }, sink);

    expect(NAVIGATED).toEqual(['profile:a', 'profile:b']);
    expect(result.captured).toBe(2);
    expect(result.remaining).toBe(1);
  });

  it('never revisits a person that already has media', async () => {
    store.upsertPerson(raw('a'));
    store.upsertMedia({ kind: 'person', key: 'a', file: 'media/people/a.png', source: 'search' });
    const sink = fakeCapture(store);

    const result = await captureMedia(depsWith(stubBrowser()), { kinds: ['person'] }, sink);

    expect(NAVIGATED).toEqual([]);
    expect(result.captured).toBe(0);
    expect(result.remaining).toBe(0);
  });

  it('counts a page that will not load as failed and keeps going', async () => {
    store.upsertPerson(raw('a'));
    store.upsertPerson(raw('b'));
    const sink = fakeCapture(store);

    const result = await captureMedia(depsWith(stubBrowser(['b'])), { kinds: ['person'] }, sink);

    expect(NAVIGATED).toEqual(['profile:a', 'profile:b']);
    expect(result.captured).toBe(1);
    expect(result.failed).toBe(1);
    expect(result.remaining).toBe(1);
  });

  it('backfills company logos from campaign companies', async () => {
    store.createCampaign({ company: 'Acme, Inc.', roleTitle: 'SWE', jobDescription: 'x' });
    const sink = fakeCapture(store);

    const result = await captureMedia(depsWith(stubBrowser()), { kinds: ['company'] }, sink);

    expect(NAVIGATED).toEqual(['company:Acme, Inc.']);
    expect(result.captured).toBe(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/tools/media.test.ts`
Expected: FAIL — cannot resolve `../../src/tools/media.js`.

- [ ] **Step 3: Write the tool**

Create `src/tools/media.ts`:

```ts
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { companyMediaKey, personMediaKey } from '../media/paths.js';
import { awaitDelay } from '../domain/pacing.js';
import type { MediaRecord, MediaKind } from '../types.js';

export interface CaptureMediaResult {
  captured: number;
  skipped: number;
  failed: number;
  remaining: number;
  records: MediaRecord[];
}

export async function captureMedia(
  deps: Deps,
  input: { kinds?: MediaKind[]; campaignId?: string; limit?: number },
  media: Pick<import('../media/sink.js').MediaSink, 'capture'> = deps.media,
): Promise<CaptureMediaResult> {
  const kinds = input.kinds ?? ['person', 'company'];
  const limit = input.limit ?? 10;
  const wantedPeople = kinds.includes('person');
  const wantedCompanies = kinds.includes('company');

  const people = wantedPeople
    ? deps.store.listPeople()
      .filter((person) => input.campaignId === undefined || deps.store.getTarget(input.campaignId, person.id) !== undefined)
      .filter((person) => deps.store.getMedia('person', personMediaKey(person.profileSlug)) === undefined)
    : [];

  const companies = wantedCompanies
    ? [...new Map(
      deps.store.listCampaigns()
        .filter((campaign) => input.campaignId === undefined || campaign.id === input.campaignId)
        .map((campaign) => [companyMediaKey(campaign.company), campaign.company] as const),
    ).entries()]
      .filter(([key]) => deps.store.getMedia('company', key) === undefined)
    : [];

  // Interleave nothing: people first, then companies, so a partially-completed
  // run always leaves the cockpit's people cards complete before logos.
  const work: Array<{ visit: () => Promise<void>; key: string; kind: MediaKind }> = [
    ...people.map((person) => ({
      kind: 'person' as MediaKind,
      key: personMediaKey(person.profileSlug),
      visit: async () => { await deps.browser.getProfile(person.profileSlug); },
    })),
    ...companies.map(([key, name]) => ({
      kind: 'company' as MediaKind,
      key,
      visit: async () => { await deps.browser.resolveCompanyId({ company: name }); },
    })),
  ];

  const batch = work.slice(0, limit);
  const records: MediaRecord[] = [];
  let failed = 0;

  for (let index = 0; index < batch.length; index += 1) {
    const item = batch[index]!;
    if (index > 0) await awaitDelay(deps.store.getSettings(), deps.sleep, deps.random);
    // Re-check: an earlier capture in this batch may already have written this key.
    if (deps.store.getMedia(item.kind, item.key) !== undefined) continue;
    const before = deps.store.getMedia(item.kind, item.key);
    try {
      await item.visit();
    } catch {
      failed += 1;
    }
    const after = deps.store.getMedia(item.kind, item.key);
    if (after !== undefined && after.id !== before?.id) records.push(after);
    else if (after === undefined) failed += 1;
  }

  const remaining =
    (wantedPeople ? people.length : 0) + (wantedCompanies ? companies.length : 0) - records.length - failed;

  return {
    captured: records.length,
    skipped: batch.length - records.length - failed,
    failed,
    remaining: Math.max(0, remaining),
    records,
  };
}

export function registerMediaTools(server: McpServer, deps: Deps): void {
  registerTool(server, deps, 'capture_media', 'Backfill profile photos and company logos for stored people and companies, paced and bounded. Never runs automatically.', z.object({
    kinds: z.array(z.enum(['person', 'company'])).optional(),
    campaignId: z.string().optional(),
    limit: z.number().int().min(1).max(50).optional(),
  }), (d, input) => captureMedia(d, input));
}
```

`deps.media` does not exist yet — add it in Step 4.

- [ ] **Step 4: Wire `media` through `Deps`**

In `src/deps.ts`, add the import and field:

```ts
import { createMediaSink, type MediaSink } from './media/sink.js';

export interface Deps {
  store: Store;
  browser: Browser;
  media: MediaSink;
  config: Config;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
}
```

and in `buildDeps`:

```ts
  const store = new Store({ stateFile: new StateFile(config.statePath), now });
  return {
    store,
    browser: new PlaywrightBrowser(session, config.artifactsDir, now, createMediaSink(store, config)),
    media: createMediaSink(store, config),
    config,
    now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    random: Math.random,
    session,
  };
```

Two sinks over one store are fine (the sink is stateless), and this keeps the tool layer from reaching into the browser.

- [ ] **Step 5: Register the tool**

In `src/index.ts`, import and register:

```ts
import { registerMediaTools } from './tools/media.js';
```
```ts
  registerMediaTools(server, deps);
```

Add it after `registerJobTools(server, deps);`.

- [ ] **Step 6: Fix the test's injection to match the real signature**

The test injects the sink as the third parameter of `captureMedia`, which is exactly the optional `media` parameter. Remove the `(deps as Deps & { media: typeof sink }).media = sink;` line and the `fakeCapture` accessor stays as the third argument. Then run:

Run: `npx vitest run tests/tools/media.test.ts`
Expected: PASS (4 tests).

Note for the implementer: the test's `fakeCapture` returns `{ capture }` with a deliberately narrow signature. If TypeScript complains about the parameter type, type the helper as `Pick<MediaSink, 'capture'>` and widen `writePng` to `(abs: string) => Promise<void>`.

- [ ] **Step 7: Run the whole suite and typecheck**

Run: `npm test && npm run typecheck`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add src/deps.ts src/tools/media.ts src/index.ts tests/tools/media.test.ts
git commit -m "feat: add a paced capture_media backfill tool"
```

---

### Task 7: Refresh fixtures and verify the selectors against the live DOM

**Files:**
- Modify: `tests/fixtures/search.html`, `tests/fixtures/profile.html`, `tests/fixtures/company-page.html` (sanitized copies)
- Modify: `scripts/capture-fixture.ts` (add the `company` kind for a company page)
- Test: `tests/browser/media-fixtures.test.ts`

**This task needs a live, logged-in LinkedIn session.** It is the only task in this plan that does. It cannot run in CI and must not run in an automated test.

**Interfaces:**
- Consumes: `pickMediaImageSrc` (Task 3), `parseSearchHtml` (existing).
- Produces: fixtures containing at least one real `media.licdn.com` image URL each, so the locator has realistic markup to reason about.

- [ ] **Step 1: Capture raw pages**

Run these with a signed-in session (`npm run login` first if needed):

```bash
npx tsx scripts/capture-fixture.ts search 6035587
npx tsx scripts/capture-fixture.ts profile dana-reed
npx tsx scripts/capture-fixture.ts companies LawDepot
```

Raw captures land in `tests/fixtures/raw/` (gitignored, holds real profile data).

- [ ] **Step 2: Confirm the real markup shape by inspection**

Run:

```bash
grep -o 'img[^>]\{0,200\}' tests/fixtures/raw/search-captured.html | head -20
grep -o 'media\.licdn\.com[^" ]\{0,120\}' tests/fixtures/raw/profile-captured.html | head -5
```

Expected: at least one `media.licdn.com` URL per page. Write down which scope selector contains it:
- Is the avatar inside the same `[role="listitem"]` card as the profile link? (`personCardSelector` assumption)
- Is the profile photo inside `<main>`? (`getProfile` assumption)
- Is the company logo inside `<main>`? (`resolveCompanyId` assumption)

If any assumption is wrong, fix the scope string in `src/browser/adapter.ts` for that call site and adjust `tests/browser/adapter-media.test.ts` to match the new selector.

- [ ] **Step 3: Sanitize and commit the fixtures**

Hand-edit copies of the raw files into `tests/fixtures/`: replace names, headlines, locations, and profile slugs with the existing fixture cast (`dana-reed`, `sam-lu`, `Acme`), keep the image URLs or replace them with representative `https://media.licdn.com/dms/image/v2/...` URLs of the same shape. Never commit real people's data.

- [ ] **Step 4: Add a fixture-backed assertion**

Create `tests/browser/media-fixtures.test.ts`:

```ts
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isMediaImageSrc } from '../../src/media/locate.js';

const fixture = (name: string) => fs.readFileSync(path.join('tests', 'fixtures', name), 'utf8');

// The fixtures must keep at least one real-shaped image URL, otherwise the
// locator tests above are reasoning about markup LinkedIn no longer serves.
describe('fixtures carry real-shaped image markup', () => {
  for (const name of ['search.html', 'profile.html', 'company-page.html']) {
    it(`${name} contains a media CDN image`, () => {
      const urls = [...fixture(name).matchAll(/src="([^"]+)"/g)].map((match) => match[1]);
      expect(urls.some((url) => isMediaImageSrc(url))).toBe(true);
    });
  }
});
```

- [ ] **Step 5: Run it**

Run: `npx vitest run tests/browser/media-fixtures.test.ts`
Expected: PASS. If it fails, the fixture was committed without image markup — redo step 3.

- [ ] **Step 6: Commit**

```bash
git add tests/fixtures/search.html tests/fixtures/profile.html tests/fixtures/company-page.html tests/browser/media-fixtures.test.ts scripts/capture-fixture.ts
git commit -m "test: refresh fixtures with real image markup"
```

---

### Task 8: Document media capture

**Files:**
- Modify: `README.md` (add a "Profile photos and logos" section after "Job search"; add `capture_media` to the tool narrative)

**Interfaces:**
- Consumes: nothing.
- Produces: nothing (docs only).

- [ ] **Step 1: Add the README section**

Insert after the "### Job search" section:

```markdown
### Profile photos and logos

Picture capture is off until you ask for it. Any browser work the server already
does — a people search, a profile read, resolving a campaign's company — also
screenshots the photo or logo that was already on screen, at no extra page load.

To fill in the pictures for people and companies already stored:

> "Backfill profile photos for the Acme campaign." → `capture_media`

`capture_media` visits at most 10 entities per call by default, pacing every
page load the same way sends are paced, and reports what it captured, what
failed, and what is left. Call it again to continue; it never revisits something
it already has, and it never runs on its own.

Images live in `media/people/` and `media/companies/` inside the data directory
(`~/.local/share/linkedin-mcp/`), mode `0600`, alongside `state.json`. Nothing is
copied into this repository.
```

- [ ] **Step 2: Update the Commands table if a new command was added**

No new npm script was added by this plan, so the table is unchanged. Verify by running:

```bash
grep -n "capture_media" README.md
```
Expected: the new section is present.

- [ ] **Step 3: Commit**

```bash
git add README.md
git commit -m "docs: describe media capture"
```

---

## Plan Self-Review

- **Spec coverage:** store collection (Task 1), key derivation (Task 2), image location (Task 3), best-effort capture layer (Task 4), the three opportunistic hooks — search, profile, company page (Task 5), the paced bounded resumable `capture_media` tool (Task 6), the fixture-refresh prerequisite (Task 7), documentation (Task 8). The job-card logo hook from the spec is **deliberately dropped**: it was marked unconfirmed, and Task 6's company backfill covers job-only companies by name, which the spec's fallback describes.
- **Placeholder scan:** no TBDs. Task 7 is the only step that depends on a live session, and it says so explicitly rather than pretending to be automated.
- **Type consistency:** `MediaRecord`/`MediaKind`/`MediaSource` are defined once in Task 1 and used verbatim afterwards. `personMediaKey`/`companyMediaKey` from Task 2 are the only key functions. `MediaSink.capture`'s signature is identical in Tasks 4, 5, and 6.
- **Review Focus:** all five lines have owning tests — item 1 in Task 1 (legacy state file), item 2 in Task 3 and Task 5 (placeholder src), item 3 in Task 2 (campaign/job name agreement), item 4 in Task 5 (empty scope), item 5 in Task 2 (hostile company name).
- **Known deviation from the spec:** the spec says people are keyed by `person.id` and companies by `companyId` with a slug fallback. The browser layer only has a slug and a company name, so this plan keys by `profileSlug` and normalized company name. The spec is corrected separately; the dashboard plan consumes these keys.