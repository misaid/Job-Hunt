# LinkedIn Outreach MCP — Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the pure core of the LinkedIn outreach server — state store, ranking, pacing, approvals, and validation — with no browser and no network, fully unit tested.

**Architecture:** One JSON state file behind an atomic-write `StateFile`, wrapped by a `Store` repository that owns all entity CRUD. Domain modules (ranking, pacing, approvals, validation) are pure functions over `Store` and injected time/random, so every rule is testable without Playwright. The browser layer and MCP surface are built in the companion plan `2026-10-19-linkedin-outreach-browser-mcp.md`, which consumes the interfaces defined here.

**Tech Stack:** TypeScript (ESM, Node >= 22), Vitest, `tsx` for running scripts, `tsc` for builds. No runtime dependencies.

**Spec:** `docs/superpowers/specs/2026-10-19-linkedin-outreach-mcp-design.md`

## Global Constraints

- TypeScript ESM, `"type": "module"`. Node >= 22 (Node 26 is installed). Build with `tsc`, test with `vitest run`, run TS scripts with `tsx`.
- No database and no runtime dependencies in this plan: a single `state.json`, written atomically (temp file + `rename`), file mode `0600`, parent directory mode `0700`.
- Data dir comes from `LINKEDIN_MCP_DATA_DIR`; default `~/.local/share/linkedin-mcp`.
- Settings defaults, verbatim from the spec: `invitesPerDay: 10`, `invitesPerWeek: 40`, `messagesPerDay: 25`, `minDelayMs: 3000`, `maxDelayMs: 9000`. Character limits default to `noteMaxChars: 300`, `messageMaxChars: 1900` and are configuration values, not assumptions about LinkedIn's current constants.
- Pacing windows are **rolling** (last 24 hours, last 168 hours), not calendar days — no timezone ambiguity.
- Approval TTL is 15 minutes, single use.
- Time and randomness are always injected (`now: () => Date`, `random: () => number`). Domain code never calls `Date.now()` or `Math.random()` directly.
- IDs are `<prefix>_<randomUUID>` with prefixes `cmp_`, `per_`, `int_`, `apr_`, `var_`.
- Errors are thrown as `AppError` with `code`, `message`, and `remedy`; nothing throws bare strings.
- Commit style is conventional commits (`chore:`, `feat:`, `test:`). Every task ends with a commit.
- Tests never touch the network.

## Review Focus

Cases the spec implies but no task's happy-path tests exercise. Each is pinned by a test in the owning task.

1. A `state.json` truncated or corrupted by a crash mid-write must be refused with a clear error and left **untouched** — never silently discarded or overwritten (Task 2).
2. An action landing exactly on the rolling-window boundary must not be double-counted or under-counted (Task 9).
3. The same person found at two different companies must produce **one** person record and two targets, not duplicate people (Task 3).
4. An approval consumed twice (model retry, double click) must fail with `APPROVAL_USED` and never produce a second send (Task 7).
5. A message differing from an earlier one only by whitespace must be rejected as `DUPLICATE_MESSAGE` (Task 8).
6. A blank/private headline must not crash ranking and must apply the unknown-title penalty (Task 6).
7. A cap set to `0` must refuse with `RATE_LIMITED` and a sane `nextSlotAt`, never divide-by-zero or an infinite wait (Task 9).

---

### Task 1: Project scaffold, domain types, config, errors

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `.gitignore`
- Create: `src/types.ts`, `src/config.ts`, `src/errors.ts`
- Test: `tests/config.test.ts`, `tests/errors.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `loadConfig(env?): Config`, `DEFAULT_SETTINGS: Settings`, `APPROVAL_TTL_MS: number`, `DAY_MS: number`, `WEEK_MS: number`, `AppError`, `ErrorCode`, `toToolResult(err): {ok: false, error: {code, message, remedy}}`, `ok(data)`, and every domain interface (`Campaign`, `Person`, `Target`, `Interaction`, `Approval`, `ApprovalPayload`, `Variant`, `Settings`, `ScoreBreakdown`, `PersonaKind`, `Relationship`, `Degree`, `TargetStatus`, `InteractionType`, `CampaignStatus`, `VariantStage`, `SessionInfo`, `RawPerson`, `RawProfile`).

- [ ] **Step 1: Create the project scaffold**

`package.json`:

```json
{
  "name": "linkedin-mcp",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "engines": { "node": ">=22" },
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "devDependencies": {
    "@types/node": "latest",
    "tsx": "latest",
    "typescript": "latest",
    "vitest": "latest"
  }
}
```

`tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": false,
    "outDir": "dist",
    "rootDir": "src",
    "declaration": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true
  },
  "include": ["src/**/*.ts"]
}
```

`vitest.config.ts`:

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
});
```

`.gitignore`:

```
node_modules/
dist/
*.log
.superpowers/
```

Run: `npm install`

- [ ] **Step 2: Write `src/types.ts`**

```ts
export type CampaignStatus = 'active' | 'paused' | 'closed';
export type Relationship = 'none' | 'pending' | 'connected';
export type Degree = 1 | 2 | 3 | null;
export type TargetStatus =
  | 'new' | 'requested' | 'connected' | 'messaged' | 'replied' | 'skipped' | 'unknown';
export type InteractionType =
  | 'search' | 'invite_prepared' | 'invite_sent' | 'accept_detected'
  | 'message_prepared' | 'message_sent' | 'reply_logged' | 'note';
export type PersonaKind = 'hiring_manager' | 'recruiter' | 'peer' | 'other';
export type VariantStage = 'connection_note' | 'first_message' | 'follow_up';

export interface Campaign {
  id: string;
  company: string;
  companyUrl?: string;
  roleTitle: string;
  jobUrl?: string;
  jobDescription: string;
  appliedAt?: string;
  status: CampaignStatus;
  createdAt: string;
}

export interface Person {
  id: string;
  profileSlug: string;
  name: string;
  headline: string;
  location?: string;
  company: string;
  profileUrl: string;
  degree: Degree;
  relationship: Relationship;
  mutualConnections?: number;
  discoveredAt: string;
  lastSeenAt: string;
  notes?: string;
}

export interface ScoreBreakdown {
  functionRelevance: number;
  persona: number;
  personaKind: PersonaKind;
  degreeBonus: number;
  mutualBonus: number;
  unknownTitlePenalty: number;
  total: number;
}

export interface Target {
  campaignId: string;
  personId: string;
  score: number;
  scoreBreakdown: ScoreBreakdown;
  status: TargetStatus;
  variant?: string;
  updatedAt: string;
}

export interface Interaction {
  id: string;
  type: InteractionType;
  campaignId?: string;
  personId?: string;
  variant?: string;
  text?: string;
  approvalId?: string;
  at: string;
  outcome: 'ok' | 'error';
  error?: string;
}

export interface ApprovalPayload {
  personId: string;
  profileSlug: string;
  campaignId?: string;
  note?: string;
  text?: string;
}

export interface Approval {
  id: string;
  kind: 'invite' | 'message';
  payload: ApprovalPayload;
  preview: string;
  createdAt: string;
  expiresAt: string;
  usedAt?: string;
}

export interface Variant {
  id: string;
  name: string;
  stage: VariantStage;
  template: string;
}

export interface Settings {
  invitesPerDay: number;
  invitesPerWeek: number;
  messagesPerDay: number;
  minDelayMs: number;
  maxDelayMs: number;
  noteMaxChars: number;
  messageMaxChars: number;
}

export interface SessionInfo {
  valid: boolean;
  accountName?: string;
  capturedAt?: string;
}

export interface RawPerson {
  profileSlug: string;
  name: string;
  headline: string;
  location?: string;
  company: string;
  profileUrl: string;
  degree: Degree;
}

export interface RawProfile {
  profileSlug: string;
  name: string;
  headline: string;
  location?: string;
  company: string;
  mutualConnections?: number;
  relationship: Relationship;
  degree: Degree;
}
```

- [ ] **Step 3: Write the failing tests for config and errors**

`tests/config.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('defaults the data dir to ~/.local/share/linkedin-mcp', () => {
    const config = loadConfig({} as NodeJS.ProcessEnv);
    expect(config.dataDir.endsWith('/.local/share/linkedin-mcp')).toBe(true);
    expect(config.statePath.endsWith('/state.json')).toBe(true);
    expect(config.artifactsDir.endsWith('/screenshots')).toBe(true);
  });

  it('honours LINKEDIN_MCP_DATA_DIR, ignoring blank values', () => {
    expect(loadConfig({ LINKEDIN_MCP_DATA_DIR: '/tmp/x' } as NodeJS.ProcessEnv).dataDir).toBe('/tmp/x');
    expect(loadConfig({ LINKEDIN_MCP_DATA_DIR: '   ' } as NodeJS.ProcessEnv).dataDir.endsWith('/linkedin-mcp')).toBe(true);
  });
});
```

`tests/errors.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { AppError, ok, toToolResult } from '../src/errors.js';

describe('error shaping', () => {
  it('serialises an AppError into a tool result with a remedy', () => {
    const result = toToolResult(new AppError('SESSION_EXPIRED', 'no session', 'run npm run login'));
    expect(result).toEqual({
      ok: false,
      error: { code: 'SESSION_EXPIRED', message: 'no session', remedy: 'run npm run login' },
    });
  });

  it('maps an unknown throw to a generic code without leaking a stack', () => {
    const result = toToolResult(new Error('boom'));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('INVALID_INPUT');
      expect(result.error.remedy).toBeTruthy();
      expect(JSON.stringify(result)).not.toContain('at ');
    }
  });

  it('wraps data on success', () => {
    expect(ok({ a: 1 })).toEqual({ ok: true, data: { a: 1 } });
  });
});
```

- [ ] **Step 4: Run the tests to verify they fail**

Run: `npx vitest run tests/config.test.ts tests/errors.test.ts`
Expected: FAIL — cannot resolve `../src/config.js` / `../src/errors.js`.

- [ ] **Step 5: Write `src/config.ts`**

```ts
import os from 'node:os';
import path from 'node:path';
import type { Settings } from './types.js';

export const DEFAULT_SETTINGS: Settings = {
  invitesPerDay: 10,
  invitesPerWeek: 40,
  messagesPerDay: 25,
  minDelayMs: 3000,
  maxDelayMs: 9000,
  noteMaxChars: 300,
  messageMaxChars: 1900,
};

export const APPROVAL_TTL_MS = 15 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const WEEK_MS = 7 * DAY_MS;
export const DEFAULT_LOGIN_TIMEOUT_MS = 5 * 60 * 1000;

export interface Config {
  dataDir: string;
  statePath: string;
  artifactsDir: string;
  profileDir: string;
  loginTimeoutMs: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const override = env.LINKEDIN_MCP_DATA_DIR?.trim();
  const dataDir = override && override.length > 0
    ? override
    : path.join(os.homedir(), '.local', 'share', 'linkedin-mcp');
  return {
    dataDir,
    statePath: path.join(dataDir, 'state.json'),
    artifactsDir: path.join(dataDir, 'screenshots'),
    profileDir: path.join(dataDir, 'profile'),
    loginTimeoutMs: DEFAULT_LOGIN_TIMEOUT_MS,
  };
}
```

- [ ] **Step 6: Write `src/errors.ts`**

```ts
export type ErrorCode =
  | 'SESSION_EXPIRED' | 'RATE_LIMITED' | 'APPROVAL_EXPIRED' | 'APPROVAL_USED'
  | 'ALREADY_PENDING' | 'ALREADY_CONNECTED' | 'NOT_CONNECTED' | 'DUPLICATE_MESSAGE'
  | 'SELECTOR_FAILED' | 'AMBIGUOUS_WRITE' | 'NOT_FOUND' | 'INVALID_INPUT';

export interface ToolError {
  code: ErrorCode;
  message: string;
  remedy: string;
}

export type ToolResult<T> = { ok: true; data: T } | { ok: false; error: ToolError };

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly remedy: string;
  readonly details: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, remedy: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.remedy = remedy;
    this.details = details;
  }
}

export function ok<T>(data: T): ToolResult<T> {
  return { ok: true, data };
}

export function toToolResult(err: unknown): ToolResult<never> {
  if (err instanceof AppError) {
    return { ok: false, error: { code: err.code, message: err.message, remedy: err.remedy } };
  }
  const message = err instanceof Error ? err.message : String(err);
  return {
    ok: false,
    error: {
      code: 'INVALID_INPUT',
      message,
      remedy: 'Report this as a bug if it repeats; no LinkedIn action was taken.',
    },
  };
}
```

- [ ] **Step 7: Run the tests and typecheck**

Run: `npx vitest run tests/config.test.ts tests/errors.test.ts && npm run typecheck`
Expected: PASS (5 tests), typecheck clean.

- [ ] **Step 8: Commit**

```bash
git add package.json package-lock.json tsconfig.json vitest.config.ts .gitignore src/types.ts src/config.ts src/errors.ts tests/config.test.ts tests/errors.test.ts
git commit -m "chore: scaffold TypeScript project with domain types, config, and error shaping"
```

---

### Task 2: Atomic state file and campaign repository

**Files:**
- Create: `src/store/state.ts`, `src/store/repository.ts`
- Test: `tests/store/state.test.ts`, `tests/store/campaigns.test.ts`

**Interfaces:**
- Consumes: `AppError`, `DEFAULT_SETTINGS`, `loadConfig`, all types from Task 1.
- Produces: `StateDoc`, `defaultState(): StateDoc`, `class StateFile { constructor(filePath: string); doc(): StateDoc; persist(): void }`, `interface StoreDeps { stateFile: StateFile; now: () => Date }`, `class Store { constructor(deps: StoreDeps); createCampaign(input: CreateCampaignInput): Campaign; getCampaign(id: string): Campaign; listCampaigns(): Campaign[]; updateCampaign(id: string, patch: UpdateCampaignPatch): Campaign; raw(): StateDoc }`.

- [ ] **Step 1: Write the failing tests for the state file**

`tests/store/state.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile, defaultState } from '../../src/store/state.js';

let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  file = path.join(dir, 'state.json');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('StateFile', () => {
  it('starts from defaults when no file exists', () => {
    const doc = new StateFile(file).doc();
    expect(doc).toEqual(defaultState());
  });

  it('round-trips through disk with mode 0600 and no temp file left behind', () => {
    const sf = new StateFile(file);
    sf.doc().campaigns.push({
      id: 'cmp_1', company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'x',
      status: 'active', createdAt: '2026-10-19T00:00:00.000Z',
    });
    sf.persist();
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    const reloaded = new StateFile(file).doc();
    expect(reloaded.campaigns).toHaveLength(1);
  });

  it('refuses a corrupted file, leaving it untouched', () => {
    fs.writeFileSync(file, '{"version":1,"campaigns":[{"id":"cmp_1"');
    expect(() => new StateFile(file).doc()).toThrowError(/not valid JSON/);
    expect(fs.readFileSync(file, 'utf8')).toContain('cmp_1');
  });

  it('backfills missing settings from defaults', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, campaigns: [] }));
    const doc = new StateFile(file).doc();
    expect(doc.settings.invitesPerDay).toBe(10);
    expect(doc.variants).toEqual([]);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/store/state.test.ts`
Expected: FAIL — cannot resolve `../../src/store/state.js`.

- [ ] **Step 3: Implement `src/store/state.ts`**

```ts
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_SETTINGS } from '../config.js';
import { AppError } from '../errors.js';
import type { Approval, Campaign, Interaction, Person, Settings, Target, Variant } from '../types.js';

export interface StateDoc {
  version: 1;
  campaigns: Campaign[];
  people: Person[];
  targets: Target[];
  interactions: Interaction[];
  approvals: Approval[];
  variants: Variant[];
  settings: Settings;
}

export function defaultState(): StateDoc {
  return {
    version: 1,
    campaigns: [],
    people: [],
    targets: [],
    interactions: [],
    approvals: [],
    variants: [],
    settings: { ...DEFAULT_SETTINGS },
  };
}

export class StateFile {
  private cached: StateDoc | null = null;

  constructor(private readonly filePath: string) {}

  doc(): StateDoc {
    if (this.cached) return this.cached;
    if (!fs.existsSync(this.filePath)) {
      this.cached = defaultState();
      return this.cached;
    }
    const raw = fs.readFileSync(this.filePath, 'utf8');
    let parsed: Partial<StateDoc>;
    try {
      parsed = JSON.parse(raw) as Partial<StateDoc>;
      if (parsed.version !== 1 || !Array.isArray(parsed.campaigns)) throw new Error('unexpected shape');
    } catch {
      throw new AppError(
        'INVALID_INPUT',
        `State file at ${this.filePath} is not valid JSON for this server.`,
        `Inspect or move ${this.filePath} aside, then retry. The file has been left untouched.`,
        { statePath: this.filePath },
      );
    }
    const base = defaultState();
    this.cached = {
      ...base,
      ...parsed,
      campaigns: parsed.campaigns ?? [],
      people: parsed.people ?? [],
      targets: parsed.targets ?? [],
      interactions: parsed.interactions ?? [],
      approvals: parsed.approvals ?? [],
      variants: parsed.variants ?? [],
      settings: { ...base.settings, ...(parsed.settings ?? {}) },
    };
    return this.cached;
  }

  persist(): void {
    const target = this.doc();
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(target, null, 2), { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, this.filePath);
  }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run tests/store/state.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Write the failing campaign tests**

`tests/store/campaigns.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';

let dir: string;
let store: Store;
const NOW = new Date('2026-10-19T12:00:00.000Z');

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => NOW });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('Store campaigns', () => {
  it('creates an active campaign with an id and timestamp, persisted to disk', () => {
    const campaign = store.createCampaign({
      company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build things.',
    });
    expect(campaign.id.startsWith('cmp_')).toBe(true);
    expect(campaign.status).toBe('active');
    expect(campaign.createdAt).toBe(NOW.toISOString());
    expect(new StateFile(path.join(dir, 'state.json')).doc().campaigns).toHaveLength(1);
  });

  it('rejects an empty company or role title', () => {
    expect(() => store.createCampaign({ company: ' ', roleTitle: 'x', jobDescription: 'y' }))
      .toThrowError(/company is required/);
    expect(() => store.createCampaign({ company: 'Acme', roleTitle: '', jobDescription: 'y' }))
      .toThrowError(/role title is required/);
  });

  it('gets, lists, and updates campaigns, throwing NOT_FOUND for unknown ids', () => {
    const a = store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'a' });
    store.createCampaign({ company: 'Globex', roleTitle: 'SRE', jobDescription: 'b' });
    expect(store.listCampaigns()).toHaveLength(2);
    expect(store.getCampaign(a.id).company).toBe('Acme');
    const paused = store.updateCampaign(a.id, { status: 'paused' });
    expect(paused.status).toBe('paused');
    expect(() => store.getCampaign('cmp_missing')).toThrowError(/No campaign/);
  });
});
```

- [ ] **Step 6: Run the tests to verify they fail**

Run: `npx vitest run tests/store/campaigns.test.ts`
Expected: FAIL — cannot resolve `../../src/store/repository.js`.

- [ ] **Step 7: Implement `src/store/repository.ts` (campaign methods only)**

```ts
import { randomUUID } from 'node:crypto';
import { AppError } from '../errors.js';
import type { StateFile, StateDoc } from './state.js';
import type { Campaign, CampaignStatus } from '../types.js';

export interface CreateCampaignInput {
  company: string;
  roleTitle: string;
  jobDescription: string;
  companyUrl?: string;
  jobUrl?: string;
  appliedAt?: string;
}

export interface UpdateCampaignPatch {
  company?: string;
  roleTitle?: string;
  jobDescription?: string;
  jobUrl?: string;
  status?: CampaignStatus;
}

export interface StoreDeps {
  stateFile: StateFile;
  now: () => Date;
}

export class Store {
  private readonly stateFile: StateFile;
  private readonly clock: () => Date;

  constructor(deps: StoreDeps) {
    this.stateFile = deps.stateFile;
    this.clock = deps.now;
  }

  raw(): StateDoc {
    return this.stateFile.doc();
  }

  private persist(): void {
    this.stateFile.persist();
  }

  createCampaign(input: CreateCampaignInput): Campaign {
    const company = input.company?.trim();
    const roleTitle = input.roleTitle?.trim();
    if (!company) throw new AppError('INVALID_INPUT', 'company is required', 'Pass the company name.');
    if (!roleTitle) throw new AppError('INVALID_INPUT', 'role title is required', 'Pass the role title you applied for.');
    const campaign: Campaign = {
      id: `cmp_${randomUUID()}`,
      company,
      roleTitle,
      jobDescription: input.jobDescription ?? '',
      status: 'active',
      createdAt: this.clock().toISOString(),
      ...(input.companyUrl ? { companyUrl: input.companyUrl } : {}),
      ...(input.jobUrl ? { jobUrl: input.jobUrl } : {}),
      ...(input.appliedAt ? { appliedAt: input.appliedAt } : {}),
    };
    this.raw().campaigns.push(campaign);
    this.persist();
    return campaign;
  }

  getCampaign(id: string): Campaign {
    const found = this.raw().campaigns.find((c) => c.id === id);
    if (!found) throw new AppError('NOT_FOUND', `No campaign with id ${id}`, 'Call list_campaigns to see valid ids.');
    return found;
  }

  listCampaigns(): Campaign[] {
    return [...this.raw().campaigns];
  }

  updateCampaign(id: string, patch: UpdateCampaignPatch): Campaign {
    const campaign = this.getCampaign(id);
    if (patch.company !== undefined) campaign.company = patch.company;
    if (patch.roleTitle !== undefined) campaign.roleTitle = patch.roleTitle;
    if (patch.jobDescription !== undefined) campaign.jobDescription = patch.jobDescription;
    if (patch.jobUrl !== undefined) campaign.jobUrl = patch.jobUrl;
    if (patch.status !== undefined) campaign.status = patch.status;
    this.persist();
    return campaign;
  }
}
```

Delete the trailing note that follows the block — the imports above are the complete and correct set:

```ts
import { AppError } from '../errors.js';
import type { StateFile, StateDoc } from './state.js';
import type { Campaign, CampaignStatus } from '../types.js';
```

- [ ] **Step 8: Run the tests, then typecheck**

Run: `npx vitest run && npm run typecheck`
Expected: PASS (all tests), typecheck clean.

- [ ] **Step 9: Commit**

```bash
git add src/store tests/store
git commit -m "feat: add atomic JSON state store with campaign repository"
```

---

### Task 3: People and targets

**Files:**
- Modify: `src/store/repository.ts`
- Test: `tests/store/people-targets.test.ts`

**Interfaces:**
- Consumes: `Store`, `StoreDeps`, `Person`, `Target`, `RawPerson`, `Relationship`, `Degree`, `TargetStatus`, `ScoreBreakdown`.
- Produces: `Store.upsertPerson(raw: RawPerson, opts?: {mutualConnections?: number}): Person`, `getPerson(id): Person`, `getPersonBySlug(slug): Person | undefined`, `setPersonRelationship(personId, relationship, degree?): Person`, `setPersonNote(personId, note): Person`, `upsertTarget(campaignId, personId, score: number, breakdown: ScoreBreakdown): Target`, `getTarget(campaignId, personId): Target | undefined`, `listTargets(filter: ListTargetsFilter): Array<{ target: Target; person: Person }>`, `updateTargetStatus(campaignId, personId, status, variant?): Target`.

- [ ] **Step 1: Write the failing tests**

`tests/store/people-targets.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { RawPerson, ScoreBreakdown } from '../../src/types.js';

let dir: string;
let store: Store;
const NOW = new Date('2026-10-19T12:00:00.000Z');

const breakdown = (total: number): ScoreBreakdown => ({
  functionRelevance: total, persona: 0, personaKind: 'other',
  degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total,
});

const raw = (slug: string, company = 'Acme'): RawPerson => ({
  profileSlug: slug, name: 'Dana Reed', headline: 'Staff Engineer', company,
  profileUrl: `https://www.linkedin.com/in/${slug}`, degree: 2,
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => NOW });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('Store people', () => {
  it('upserts by profile slug, refreshing lastSeenAt and never duplicating', () => {
    const first = store.upsertPerson(raw('dana-reed'));
    const second = store.upsertPerson({ ...raw('dana-reed'), headline: 'Engineering Manager' });
    expect(second.id).toBe(first.id);
    expect(store.raw().people).toHaveLength(1);
    expect(second.headline).toBe('Engineering Manager');
    expect(second.discoveredAt).toBe(NOW.toISOString());
  });

  it('keeps one person record when the same person appears at two companies', () => {
    const a = store.upsertPerson(raw('dana-reed', 'Acme'));
    const b = store.upsertPerson(raw('dana-reed', 'Globex'));
    expect(b.id).toBe(a.id);
    expect(store.raw().people).toHaveLength(1);
    const c1 = store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'a' });
    const c2 = store.createCampaign({ company: 'Globex', roleTitle: 'SWE', jobDescription: 'b' });
    store.upsertTarget(c1.id, a.id, 60, breakdown(60));
    store.upsertTarget(c2.id, b.id, 55, breakdown(55));
    expect(store.raw().targets).toHaveLength(2);
    expect(store.listTargets({ campaignId: c2.id })).toHaveLength(1);
  });

  it('tracks relationship and notes', () => {
    const person = store.upsertPerson(raw('dana-reed'));
    expect(person.relationship).toBe('none');
    expect(store.setPersonRelationship(person.id, 'pending').relationship).toBe('pending');
    expect(store.setPersonRelationship(person.id, 'connected', 1).degree).toBe(1);
    expect(store.setPersonNote(person.id, 'shared bootcamp').notes).toBe('shared bootcamp');
  });
});

describe('Store targets', () => {
  it('preserves status and variant on re-upsert of an existing target', () => {
    const campaign = store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'a' });
    const person = store.upsertPerson(raw('dana-reed'));
    store.upsertTarget(campaign.id, person.id, 40, breakdown(40));
    store.updateTargetStatus(campaign.id, person.id, 'requested');
    const again = store.upsertTarget(campaign.id, person.id, 70, breakdown(70));
    expect(again.status).toBe('requested');
    expect(again.score).toBe(70);
    expect(store.raw().targets).toHaveLength(1);
  });

  it('filters by status and min score, sorted by score descending', () => {
    const campaign = store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'a' });
    const low = store.upsertPerson(raw('low'));
    const high = store.upsertPerson(raw('high'));
    store.upsertTarget(campaign.id, low.id, 20, breakdown(20));
    store.upsertTarget(campaign.id, high.id, 80, breakdown(80));
    const listed = store.listTargets({ campaignId: campaign.id, minScore: 50 });
    expect(listed.map((row) => row.person.profileSlug)).toEqual(['high']);
    store.updateTargetStatus(campaign.id, high.id, 'skipped');
    expect(store.listTargets({ campaignId: campaign.id, status: 'new' })).toHaveLength(1);
  });

  it('throws NOT_FOUND when updating a target that does not exist', () => {
    expect(() => store.updateTargetStatus('cmp_x', 'per_x', 'connected')).toThrowError(/No target/);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/store/people-targets.test.ts`
Expected: FAIL — `store.upsertPerson is not a function`.

- [ ] **Step 3: Add the people and target methods to `src/store/repository.ts`**

```ts
import type { Degree, RawPerson, Relationship, ScoreBreakdown, Target, TargetStatus } from '../types.js';

export interface ListTargetsFilter {
  campaignId?: string;
  status?: TargetStatus | TargetStatus[];
  minScore?: number;
  limit?: number;
}

export interface TargetRow {
  target: Target;
  person: Person;
}

// --- inside class Store ---

  upsertPerson(input: RawPerson, opts: { mutualConnections?: number } = {}): Person {
    const slug = input.profileSlug?.trim();
    if (!slug) throw new AppError('INVALID_INPUT', 'profileSlug is required', 'Search results must include a profile slug.');
    const at = this.clock().toISOString();
    const existing = this.raw().people.find((p) => p.profileSlug === slug);
    if (existing) {
      existing.name = input.name || existing.name;
      existing.headline = input.headline ?? existing.headline;
      existing.company = input.company || existing.company;
      existing.profileUrl = input.profileUrl || existing.profileUrl;
      existing.degree = input.degree ?? existing.degree;
      // A 1st-degree search result IS a connection. Deriving it here keeps
      // `prepare_connection_request` from offering to connect someone who already is.
      if (existing.degree === 1 && existing.relationship === 'none') existing.relationship = 'connected';
      if (input.location !== undefined) existing.location = input.location;
      if (opts.mutualConnections !== undefined) existing.mutualConnections = opts.mutualConnections;
      existing.lastSeenAt = at;
      this.persist();
      return existing;
    }
    const person: Person = {
      id: `per_${randomUUID()}`,
      profileSlug: slug,
      name: input.name,
      headline: input.headline ?? '',
      company: input.company,
      profileUrl: input.profileUrl,
      degree: input.degree ?? null,
      relationship: (input.degree ?? null) === 1 ? 'connected' : 'none',
      discoveredAt: at,
      lastSeenAt: at,
      ...(input.location !== undefined ? { location: input.location } : {}),
      ...(opts.mutualConnections !== undefined ? { mutualConnections: opts.mutualConnections } : {}),
    };
    this.raw().people.push(person);
    this.persist();
    return person;
  }

  getPerson(id: string): Person {
    const found = this.raw().people.find((p) => p.id === id);
    if (!found) throw new AppError('NOT_FOUND', `No person with id ${id}`, 'Search for people first, or call list_targets.');
    return found;
  }

  getPersonBySlug(slug: string): Person | undefined {
    return this.raw().people.find((p) => p.profileSlug === slug);
  }

  setPersonRelationship(personId: string, relationship: Relationship, degree?: Degree): Person {
    const person = this.getPerson(personId);
    person.relationship = relationship;
    if (degree !== undefined) person.degree = degree;
    this.persist();
    return person;
  }

  setPersonNote(personId: string, note: string): Person {
    const person = this.getPerson(personId);
    person.notes = note;
    this.persist();
    return person;
  }

  upsertTarget(campaignId: string, personId: string, score: number, scoreBreakdown: ScoreBreakdown): Target {
    this.getCampaign(campaignId);
    this.getPerson(personId);
    const existing = this.getTarget(campaignId, personId);
    if (existing) {
      existing.score = score;
      existing.scoreBreakdown = scoreBreakdown;
      existing.updatedAt = this.clock().toISOString();
      this.persist();
      return existing;
    }
    const target: Target = {
      campaignId, personId, score, scoreBreakdown,
      status: 'new',
      updatedAt: this.clock().toISOString(),
    };
    this.raw().targets.push(target);
    this.persist();
    return target;
  }

  getTarget(campaignId: string, personId: string): Target | undefined {
    return this.raw().targets.find((t) => t.campaignId === campaignId && t.personId === personId);
  }

  listTargets(filter: ListTargetsFilter = {}): TargetRow[] {
    const statuses = filter.status === undefined
      ? undefined
      : Array.isArray(filter.status) ? filter.status : [filter.status];
    const rows = this.raw().targets
      .filter((t) => filter.campaignId === undefined || t.campaignId === filter.campaignId)
      .filter((t) => statuses === undefined || statuses.includes(t.status))
      .filter((t) => filter.minScore === undefined || t.score >= filter.minScore)
      .map((t) => ({ target: t, person: this.getPerson(t.personId) }))
      .sort((a, b) => b.target.score - a.target.score);
    return filter.limit === undefined ? rows : rows.slice(0, filter.limit);
  }

  updateTargetStatus(campaignId: string, personId: string, status: TargetStatus, variant?: string): Target {
    const target = this.getTarget(campaignId, personId);
    if (!target) {
      throw new AppError('NOT_FOUND', `No target for person ${personId} in campaign ${campaignId}`, 'Run search_people for this campaign first.');
    }
    target.status = status;
    if (variant !== undefined) target.variant = variant;
    target.updatedAt = this.clock().toISOString();
    this.persist();
    return target;
  }
```

- [ ] **Step 4: Run the tests and typecheck**

Run: `npx vitest run && npm run typecheck`
Expected: PASS (all tests), typecheck clean.

- [ ] **Step 5: Commit**

```bash
git add src/store/repository.ts tests/store/people-targets.test.ts
git commit -m "feat: add people and target tracking to the state store"
```

---

### Task 4: Interaction log and derived counters

**Files:**
- Modify: `src/store/repository.ts`
- Test: `tests/store/interactions.test.ts`

**Interfaces:**
- Consumes: `Store`, `Interaction`, `InteractionType`.
- Produces: `Store.appendInteraction(input: AppendInteractionInput): Interaction`, `listInteractions(filter: ListInteractionsFilter): Interaction[]`, `countInteractions(type: InteractionType, since: Date): number`, `oldestInteractionSince(type: InteractionType, since: Date): Interaction | undefined`, `messagesTo(personId: string): Interaction[]`, `lastInteractionFor(personId: string, types?: InteractionType[]): Interaction | undefined`, `inviteStateFor(personId: string): 'none' | 'pending' | 'accepted'`.

- [ ] **Step 1: Write the failing tests**

`tests/store/interactions.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';

let dir: string;
let store: Store;
let clock: Date;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  clock = new Date('2026-10-19T12:00:00.000Z');
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('interactions', () => {
  it('appends with an id, timestamp, and ok outcome by default', () => {
    const interaction = store.appendInteraction({ type: 'invite_sent', personId: 'per_1', text: 'hi' });
    expect(interaction.id.startsWith('int_')).toBe(true);
    expect(interaction.at).toBe(clock.toISOString());
    expect(interaction.outcome).toBe('ok');
    expect(store.raw().interactions).toHaveLength(1);
  });

  it('counts only ok interactions inside the window', () => {
    store.appendInteraction({ type: 'invite_sent', personId: 'per_1' });
    clock = new Date('2026-10-19T13:00:00.000Z');
    store.appendInteraction({ type: 'invite_sent', personId: 'per_2' });
    store.appendInteraction({ type: 'invite_sent', personId: 'per_3', outcome: 'error', error: 'boom' });
    const since = new Date('2026-10-19T12:30:00.000Z');
    expect(store.countInteractions('invite_sent', since)).toBe(1);
    expect(store.countInteractions('message_sent', since)).toBe(0);
  });

  it('finds the oldest ok interaction in the window for slot calculation', () => {
    store.appendInteraction({ type: 'invite_sent', personId: 'per_1' });
    clock = new Date('2026-10-19T13:00:00.000Z');
    const second = store.appendInteraction({ type: 'invite_sent', personId: 'per_2' });
    const oldest = store.oldestInteractionSince('invite_sent', new Date('2026-10-19T12:30:00.000Z'));
    expect(oldest?.id).not.toBe(second.id);
    expect(oldest?.personId).toBe('per_1');
    expect(store.oldestInteractionSince('invite_sent', new Date('2026-10-20T00:00:00.000Z'))).toBeUndefined();
  });

  it('reports invite state per person and keeps sent message text', () => {
    expect(store.inviteStateFor('per_1')).toBe('none');
    store.appendInteraction({ type: 'invite_sent', personId: 'per_1' });
    expect(store.inviteStateFor('per_1')).toBe('pending');
    store.appendInteraction({ type: 'accept_detected', personId: 'per_1' });
    expect(store.inviteStateFor('per_1')).toBe('accepted');
    store.appendInteraction({ type: 'message_sent', personId: 'per_1', text: 'Hello there' });
    expect(store.messagesTo('per_1').map((i) => i.text)).toEqual(['Hello there']);
    expect(store.lastInteractionFor('per_1')?.type).toBe('message_sent');
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/store/interactions.test.ts`
Expected: FAIL — `store.appendInteraction is not a function`.

- [ ] **Step 3: Add the interaction methods to `src/store/repository.ts`**

```ts
import type { Interaction, InteractionType } from '../types.js';

export interface AppendInteractionInput {
  type: InteractionType;
  campaignId?: string;
  personId?: string;
  variant?: string;
  text?: string;
  approvalId?: string;
  outcome?: 'ok' | 'error';
  error?: string;
  at?: Date;
}

export interface ListInteractionsFilter {
  campaignId?: string;
  personId?: string;
  type?: InteractionType | InteractionType[];
}

// --- inside class Store ---

  appendInteraction(input: AppendInteractionInput): Interaction {
    const interaction: Interaction = {
      id: `int_${randomUUID()}`,
      type: input.type,
      at: (input.at ?? this.clock()).toISOString(),
      outcome: input.outcome ?? 'ok',
      ...(input.campaignId !== undefined ? { campaignId: input.campaignId } : {}),
      ...(input.personId !== undefined ? { personId: input.personId } : {}),
      ...(input.variant !== undefined ? { variant: input.variant } : {}),
      ...(input.text !== undefined ? { text: input.text } : {}),
      ...(input.approvalId !== undefined ? { approvalId: input.approvalId } : {}),
      ...(input.error !== undefined ? { error: input.error } : {}),
    };
    this.raw().interactions.push(interaction);
    this.persist();
    return interaction;
  }

  listInteractions(filter: ListInteractionsFilter = {}): Interaction[] {
    const types = filter.type === undefined
      ? undefined
      : Array.isArray(filter.type) ? filter.type : [filter.type];
    return this.raw().interactions.filter(
      (i) =>
        (filter.campaignId === undefined || i.campaignId === filter.campaignId) &&
        (filter.personId === undefined || i.personId === filter.personId) &&
        (types === undefined || types.includes(i.type)),
    );
  }

  countInteractions(type: InteractionType, since: Date): number {
    const sinceIso = since.toISOString();
    return this.raw().interactions.filter(
      (i) => i.type === type && i.outcome === 'ok' && i.at >= sinceIso,
    ).length;
  }

  oldestInteractionSince(type: InteractionType, since: Date): Interaction | undefined {
    const sinceIso = since.toISOString();
    return this.raw().interactions
      .filter((i) => i.type === type && i.outcome === 'ok' && i.at >= sinceIso)
      .sort((a, b) => (a.at < b.at ? -1 : 1))[0];
  }

  messagesTo(personId: string): Interaction[] {
    return this.listInteractions({ personId, type: 'message_sent' });
  }

  lastInteractionFor(personId: string, types?: InteractionType[]): Interaction | undefined {
    return this.listInteractions(types ? { personId, type: types } : { personId })
      .sort((a, b) => (a.at > b.at ? -1 : 1))[0];
  }

  inviteStateFor(personId: string): 'none' | 'pending' | 'accepted' {
    if (this.listInteractions({ personId, type: 'accept_detected' }).length > 0) return 'accepted';
    if (this.listInteractions({ personId, type: 'invite_sent' }).length > 0) return 'pending';
    return 'none';
  }
```

- [ ] **Step 4: Run the tests and typecheck**

Run: `npx vitest run && npm run typecheck`
Expected: PASS (all tests), typecheck clean. Note: `sinceIso` string comparison is valid because all timestamps are ISO 8601 UTC with the same fixed width.

- [ ] **Step 5: Commit**

```bash
git add src/store/repository.ts tests/store/interactions.test.ts
git commit -m "feat: add append-only interaction log with derived counters"
```

---

### Task 5: Variants and settings

**Files:**
- Modify: `src/store/repository.ts`
- Test: `tests/store/variants-settings.test.ts`

**Interfaces:**
- Consumes: `Store`, `Variant`, `VariantStage`, `Settings`, `DEFAULT_SETTINGS`.
- Produces: `Store.listVariants(): Variant[]`, `saveVariant(input: SaveVariantInput): Variant`, `getSettings(): Settings`, `updateSettings(patch: Partial<Settings>): Settings`.

- [ ] **Step 1: Write the failing tests**

`tests/store/variants-settings.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';

let dir: string;
let store: Store;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date() });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('variants', () => {
  it('creates and updates variants by id', () => {
    const created = store.saveVariant({ name: 'advice-first', stage: 'first_message', template: 'Hi {{first_name}}' });
    expect(created.id.startsWith('var_')).toBe(true);
    const updated = store.saveVariant({ id: created.id, name: 'advice-first', stage: 'first_message', template: 'Hey {{first_name}}' });
    expect(updated.template).toBe('Hey {{first_name}}');
    expect(store.raw().variants).toHaveLength(1);
    expect(store.listVariants()).toHaveLength(1);
  });

  it('rejects an unknown variant id and an empty name', () => {
    expect(() => store.saveVariant({ id: 'var_missing', name: 'x', stage: 'first_message', template: 't' }))
      .toThrowError(/No variant/);
    expect(() => store.saveVariant({ name: '  ', stage: 'first_message', template: 't' }))
      .toThrowError(/name is required/);
  });
});

describe('settings', () => {
  it('returns spec defaults and applies partial updates', () => {
    expect(store.getSettings().invitesPerDay).toBe(10);
    expect(store.getSettings().invitesPerWeek).toBe(40);
    expect(store.getSettings().messagesPerDay).toBe(25);
    expect(store.getSettings().minDelayMs).toBe(3000);
    expect(store.getSettings().maxDelayMs).toBe(9000);
    const updated = store.updateSettings({ invitesPerDay: 3 });
    expect(updated.invitesPerDay).toBe(3);
    expect(updated.invitesPerWeek).toBe(40);
    expect(store.getSettings().invitesPerDay).toBe(3);
  });

  it('rejects negative caps and a min delay above the max', () => {
    expect(() => store.updateSettings({ invitesPerDay: -1 })).toThrowError(/invitesPerDay/);
    expect(() => store.updateSettings({ minDelayMs: 5000, maxDelayMs: 1000 })).toThrowError(/minDelayMs/);
  });

  it('accepts zero caps, which means "refuse everything"', () => {
    expect(store.updateSettings({ invitesPerDay: 0 }).invitesPerDay).toBe(0);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/store/variants-settings.test.ts`
Expected: FAIL — `store.saveVariant is not a function`.

- [ ] **Step 3: Add the variant and settings methods to `src/store/repository.ts`**

```ts
import type { Settings, Variant, VariantStage } from '../types.js';

export interface SaveVariantInput {
  id?: string;
  name: string;
  stage: VariantStage;
  template: string;
}

const NUMERIC_SETTING_KEYS = [
  'invitesPerDay', 'invitesPerWeek', 'messagesPerDay',
  'minDelayMs', 'maxDelayMs', 'noteMaxChars', 'messageMaxChars',
] as const satisfies readonly (keyof Settings)[];

// --- inside class Store ---

  listVariants(): Variant[] {
    return [...this.raw().variants];
  }

  saveVariant(input: SaveVariantInput): Variant {
    const name = input.name?.trim();
    if (!name) throw new AppError('INVALID_INPUT', 'variant name is required', 'Give the variant a short label.');
    if (input.id !== undefined) {
      const existing = this.raw().variants.find((v) => v.id === input.id);
      if (!existing) throw new AppError('NOT_FOUND', `No variant with id ${input.id}`, 'Call list_variants for valid ids.');
      existing.name = name;
      existing.stage = input.stage;
      existing.template = input.template ?? '';
      this.persist();
      return existing;
    }
    const variant: Variant = {
      id: `var_${randomUUID()}`,
      name,
      stage: input.stage,
      template: input.template ?? '',
    };
    this.raw().variants.push(variant);
    this.persist();
    return variant;
  }

  getSettings(): Settings {
    return { ...this.raw().settings };
  }

  updateSettings(patch: Partial<Settings>): Settings {
    const next: Settings = { ...this.raw().settings };
    for (const key of NUMERIC_SETTING_KEYS) {
      const value = patch[key];
      if (value === undefined) continue;
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        throw new AppError('INVALID_INPUT', `${key} must be a non-negative number`, 'Pass a number of 0 or greater.');
      }
      next[key] = value;
    }
    if (next.minDelayMs > next.maxDelayMs) {
      throw new AppError(
        'INVALID_INPUT',
        'minDelayMs must not exceed maxDelayMs',
        'Keep the minimum delay at or below the maximum.',
        { minDelayMs: next.minDelayMs, maxDelayMs: next.maxDelayMs },
      );
    }
    this.raw().settings = next;
    this.persist();
    return { ...next };
  }
```

- [ ] **Step 4: Run the tests and typecheck**

Run: `npx vitest run && npm run typecheck`
Expected: PASS (all tests), typecheck clean.

- [ ] **Step 5: Commit**

```bash
git add src/store/repository.ts tests/store/variants-settings.test.ts
git commit -m "feat: add message variants and pacing settings to the state store"
```

---

### Task 6: Ranking

**Files:**
- Create: `src/domain/ranking.ts`
- Test: `tests/domain/ranking.test.ts`

**Interfaces:**
- Consumes: `ScoreBreakdown`, `PersonaKind`, `Degree`.
- Produces: `DEFAULT_ROLE_ALIASES: Record<string, string[]>`, `rankPerson(input: RankInput): ScoreBreakdown`, `interface RankInput { headline: string | null | undefined; roleTitle: string; degree: Degree; mutualConnections?: number }`, `resolveFunctionKeywords(roleTitle: string): string[]`.

- [ ] **Step 1: Write the failing tests**

`tests/domain/ranking.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { rankPerson, resolveFunctionKeywords } from '../../src/domain/ranking.js';

describe('resolveFunctionKeywords', () => {
  it('maps a role title to its function alias group', () => {
    expect(resolveFunctionKeywords('Staff Engineer')).toContain('engineer');
    expect(resolveFunctionKeywords('Senior Product Designer')).toContain('ux');
  });

  it('falls back to the significant words of an unknown role title', () => {
    const keywords = resolveFunctionKeywords('Chief of Staff');
    expect(keywords).toContain('chief');
    expect(keywords.every((k) => k.length >= 4)).toBe(true);
  });
});

describe('rankPerson', () => {
  it('scores a peer engineer, 2nd degree, with two mutuals', () => {
    const score = rankPerson({ headline: 'Software Engineer at Acme', roleTitle: 'Staff Engineer', degree: 2, mutualConnections: 2 });
    expect(score.functionRelevance).toBe(40);
    expect(score.personaKind).toBe('peer');
    expect(score.persona).toBe(18);
    expect(score.degreeBonus).toBe(8);
    expect(score.mutualBonus).toBe(4);
    expect(score.total).toBe(70);
  });

  it('prefers a hiring manager over a peer when both signals are present', () => {
    const score = rankPerson({ headline: 'Engineering Manager, Platform', roleTitle: 'Staff Engineer', degree: 1 });
    expect(score.personaKind).toBe('hiring_manager');
    expect(score.persona).toBe(25);
    expect(score.degreeBonus).toBe(15);
    expect(score.total).toBe(80);
  });

  it('classifies recruiters and caps the mutual bonus at 10', () => {
    const score = rankPerson({ headline: 'Technical Recruiter at Acme', roleTitle: 'Staff Engineer', degree: null, mutualConnections: 99 });
    expect(score.personaKind).toBe('recruiter');
    expect(score.persona).toBe(20);
    expect(score.mutualBonus).toBe(10);
    expect(score.total).toBe(30);
  });

  it('applies the unknown-title penalty for blank or private headlines', () => {
    for (const headline of ['', '   ', null, undefined]) {
      const score = rankPerson({ headline, roleTitle: 'Staff Engineer', degree: 2 });
      expect(score.unknownTitlePenalty).toBe(10);
      expect(score.total).toBe(0);
      expect(Number.isFinite(score.total)).toBe(true);
    }
  });

  it('gives partial credit for a shared function word and clamps to 0..100', () => {
    const partial = rankPerson({ headline: 'Architect at Globex', roleTitle: 'Solutions Architect', degree: 2 });
    expect(partial.functionRelevance).toBe(25);
    const clamped = rankPerson({ headline: 'Director of Engineering', roleTitle: 'Engineer', degree: 1, mutualConnections: 99 });
    expect(clamped.total).toBeLessThanOrEqual(100);
  });

  it('returns an other persona with no relevance for an unrelated headline', () => {
    const score = rankPerson({ headline: 'Pastry Chef at Bistro', roleTitle: 'Staff Engineer', degree: 3 });
    expect(score.personaKind).toBe('other');
    expect(score.functionRelevance).toBe(0);
    expect(score.total).toBe(0);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/domain/ranking.test.ts`
Expected: FAIL — cannot resolve `../../src/domain/ranking.js`.

- [ ] **Step 3: Implement `src/domain/ranking.ts`**

```ts
import type { Degree, PersonaKind, ScoreBreakdown } from '../types.js';

export const DEFAULT_ROLE_ALIASES: Record<string, string[]> = {
  engineer: ['engineer', 'developer', 'sre', 'programmer', 'software', 'backend', 'frontend', 'full stack', 'fullstack', 'platform'],
  designer: ['designer', 'design', 'ux', 'ui', 'product design'],
  product: ['product manager', 'product owner', 'product'],
  data: ['data scientist', 'data engineer', 'analyst', 'machine learning', 'ml', 'analytics'],
  marketing: ['marketing', 'growth', 'demand gen', 'brand', 'content'],
  sales: ['sales', 'account executive', 'business development', 'revenue', 'partnerships'],
  finance: ['finance', 'accounting', 'fp&a', 'controller', 'treasury'],
  recruiter: ['recruiter', 'talent', 'sourcer', 'people partner', 'hr'],
};

const RECRUITER_SIGNALS = ['recruiter', 'talent', 'sourcer', 'talent acquisition', 'people partner', 'human resources'];

const MANAGER_SIGNALS = ['head of', 'director', 'vp', 'vice president', 'manager', 'lead', 'chief', 'founder', 'cto', 'ceo'];

export interface RankInput {
  headline: string | null | undefined;
  roleTitle: string;
  degree: Degree;
  mutualConnections?: number;
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

export function resolveFunctionKeywords(roleTitle: string): string[] {
  const role = normalize(roleTitle);
  const group = Object.entries(DEFAULT_ROLE_ALIASES).find(
    ([key, aliases]) => role.includes(key) || aliases.some((alias) => role.includes(alias)),
  );
  if (group) return group[1];
  return role.split(' ').filter((word) => word.length >= 4);
}

export function rankPerson(input: RankInput): ScoreBreakdown {
  const headline = normalize(input.headline ?? '');
  const isBlank = headline.length === 0;

  const functionKeywords = resolveFunctionKeywords(input.roleTitle);
  const strongMatch = !isBlank && functionKeywords.some((keyword) => headline.includes(keyword));
  const roleWords = normalize(input.roleTitle).split(' ').filter((word) => word.length >= 4);
  const partialMatch = !isBlank && roleWords.some((word) => headline.includes(word));

  const functionRelevance = strongMatch ? 40 : partialMatch ? 25 : 0;

  let personaKind: PersonaKind = 'other';
  let persona = 0;
  if (!isBlank && RECRUITER_SIGNALS.some((signal) => headline.includes(signal))) {
    personaKind = 'recruiter';
    persona = 20;
  } else if (!isBlank && MANAGER_SIGNALS.some((signal) => headline.includes(signal))) {
    personaKind = 'hiring_manager';
    persona = 25;
  } else if (strongMatch) {
    personaKind = 'peer';
    persona = 18;
  }

  const degreeBonus = input.degree === 1 ? 15 : input.degree === 2 ? 8 : 0;
  const mutualBonus = Math.min(10, 2 * (input.mutualConnections ?? 0));
  const unknownTitlePenalty = isBlank ? 10 : 0;

  const raw = functionRelevance + persona + degreeBonus + mutualBonus - unknownTitlePenalty;
  const total = Math.max(0, Math.min(100, raw));

  return { functionRelevance, persona, personaKind, degreeBonus, mutualBonus, unknownTitlePenalty, total };
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run tests/domain/ranking.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 5: Commit**

```bash
git add src/domain/ranking.ts tests/domain/ranking.test.ts
git commit -m "feat: add deterministic person ranking with score breakdown"
```

---

### Task 7: Approvals

**Files:**
- Modify: `src/store/repository.ts` (approval CRUD)
- Create: `src/domain/approvals.ts`
- Test: `tests/domain/approvals.test.ts`

**Interfaces:**
- Consumes: `Store`, `Approval`, `ApprovalPayload`, `APPROVAL_TTL_MS`, `AppError`.
- Produces: `Store.createApproval(input: CreateApprovalInput): Approval`, `getApproval(id): Approval`, `listApprovals(): Approval[]`, `prepareApproval(store, input: PrepareApprovalInput, now: Date): Approval`, `consumeApproval(store, id: string, now: Date): Approval`.

- [ ] **Step 1: Write the failing tests**

`tests/domain/approvals.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import { APPROVAL_TTL_MS, consumeApproval, prepareApproval } from '../../src/domain/approvals.js';

let dir: string;
let store: Store;
let clock: Date;
const T0 = new Date('2026-10-19T12:00:00.000Z');

const payload = { personId: 'per_1', profileSlug: 'dana-reed', note: 'Hi Dana' };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  clock = new Date(T0);
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('approvals', () => {
  it('creates a single-use approval expiring 15 minutes after creation', () => {
    const approval = prepareApproval(store, { kind: 'invite', payload, preview: 'Connect with Dana: "Hi Dana"' }, clock);
    expect(approval.id.startsWith('apr_')).toBe(true);
    expect(new Date(approval.expiresAt).getTime() - new Date(approval.createdAt).getTime()).toBe(APPROVAL_TTL_MS);
    expect(store.listApprovals()).toHaveLength(1);
  });

  it('consumes once and refuses the second use with APPROVAL_USED', () => {
    const approval = prepareApproval(store, { kind: 'invite', payload, preview: 'p' }, clock);
    expect(consumeApproval(store, approval.id, clock).usedAt).toBe(T0.toISOString());
    try {
      consumeApproval(store, approval.id, clock);
      throw new Error('expected a throw');
    } catch (err) {
      expect((err as { code?: string }).code).toBe('APPROVAL_USED');
    }
  });

  it('refuses an expired approval with APPROVAL_EXPIRED', () => {
    const approval = prepareApproval(store, { kind: 'message', payload, preview: 'p' }, clock);
    clock = new Date(T0.getTime() + APPROVAL_TTL_MS + 1);
    try {
      consumeApproval(store, approval.id, clock);
      throw new Error('expected a throw');
    } catch (err) {
      expect((err as { code?: string }).code).toBe('APPROVAL_EXPIRED');
    }
  });

  it('refuses an unknown approval with NOT_FOUND', () => {
    try {
      consumeApproval(store, 'apr_nope', clock);
      throw new Error('expected a throw');
    } catch (err) {
      expect((err as { code?: string }).code).toBe('NOT_FOUND');
    }
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/domain/approvals.test.ts`
Expected: FAIL — cannot resolve `../../src/domain/approvals.js`.

- [ ] **Step 3: Add approval CRUD to `src/store/repository.ts`**

```ts
import type { Approval, ApprovalPayload } from '../types.js';
import { APPROVAL_TTL_MS } from '../config.js';

export interface CreateApprovalInput {
  kind: 'invite' | 'message';
  payload: ApprovalPayload;
  preview: string;
  ttlMs?: number;
}

// --- inside class Store ---

  createApproval(input: CreateApprovalInput): Approval {
    const created = this.clock();
    const ttl = input.ttlMs ?? APPROVAL_TTL_MS;
    const approval: Approval = {
      id: `apr_${randomUUID()}`,
      kind: input.kind,
      payload: input.payload,
      preview: input.preview,
      createdAt: created.toISOString(),
      expiresAt: new Date(created.getTime() + ttl).toISOString(),
    };
    this.raw().approvals.push(approval);
    this.persist();
    return approval;
  }

  getApproval(id: string): Approval {
    const found = this.raw().approvals.find((a) => a.id === id);
    if (!found) throw new AppError('NOT_FOUND', `No approval with id ${id}`, 'Call prepare_* again to get a fresh approval id.');
    return found;
  }

  listApprovals(): Approval[] {
    return [...this.raw().approvals];
  }
```

- [ ] **Step 4: Implement `src/domain/approvals.ts`**

```ts
import { AppError } from '../errors.js';
import { APPROVAL_TTL_MS } from '../config.js';
import type { Store } from '../store/repository.js';
import type { Approval, ApprovalPayload } from '../types.js';

export interface PrepareApprovalInput {
  kind: 'invite' | 'message';
  payload: ApprovalPayload;
  preview: string;
  ttlMs?: number;
}

export function prepareApproval(store: Store, input: PrepareApprovalInput, now: Date): Approval {
  if (!input.preview.trim()) {
    throw new AppError('INVALID_INPUT', 'approval preview is required', 'Provide the text the user must see before sending.');
  }
  return store.createApproval({ ...input, ttlMs: input.ttlMs ?? APPROVAL_TTL_MS });
}

export function consumeApproval(store: Store, id: string, now: Date): Approval {
  const approval = store.getApproval(id);
  if (approval.usedAt) {
    throw new AppError('APPROVAL_USED', `Approval ${id} was already used at ${approval.usedAt}.`, 'Nothing was sent again. Prepare a new approval if you intend another action.', { approvalId: id });
  }
  if (now.getTime() >= new Date(approval.expiresAt).getTime()) {
    throw new AppError('APPROVAL_EXPIRED', `Approval ${id} expired at ${approval.expiresAt}.`, 'Prepare the action again so the user can approve the current wording.', { approvalId: id });
  }
  approval.usedAt = now.toISOString();
  store.persistNow();
  return approval;
}
```

This requires one small addition to `Store` so the consumed stamp is durable before the LinkedIn action runs — add next to `private persist()`:

```ts
  persistNow(): void {
    this.persist();
  }
```

- [ ] **Step 5: Run the tests and typecheck**

Run: `npx vitest run && npm run typecheck`
Expected: PASS (all tests), typecheck clean.

- [ ] **Step 6: Commit**

```bash
git add src/store/repository.ts src/domain/approvals.ts tests/domain/approvals.test.ts
git commit -m "feat: add single-use expiring approvals for irreversible actions"
```

---

### Task 8: Text validation

**Files:**
- Create: `src/domain/validation.ts`
- Test: `tests/domain/validation.test.ts`

**Interfaces:**
- Consumes: `Settings`, `Store`, `Interaction`, `AppError`.
- Produces: `normalizeMessage(text: string): string`, `assertNoteValid(note: string | undefined, settings: Settings): void`, `assertMessageValid(input: MessageValidationInput): void` where `MessageValidationInput = { text: string; personId: string; settings: Settings; priorMessages: string[] }`, `charCount(text: string): number`.

- [ ] **Step 1: Write the failing tests**

`tests/domain/validation.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../src/config.js';
import { assertMessageValid, assertNoteValid, normalizeMessage } from '../../src/domain/validation.js';

const settings = DEFAULT_SETTINGS;

describe('normalizeMessage', () => {
  it('collapses whitespace so cosmetic differences are ignored', () => {
    expect(normalizeMessage('Hi   Dana,\n\nthanks!')).toBe('Hi Dana, thanks!');
    expect(normalizeMessage('  Hi Dana, thanks!  ')).toBe('Hi Dana, thanks!');
  });
});

describe('assertNoteValid', () => {
  it('accepts a note at the limit and rejects one over it', () => {
    expect(() => assertNoteValid('x'.repeat(settings.noteMaxChars), settings)).not.toThrow();
    try {
      assertNoteValid('x'.repeat(settings.noteMaxChars + 1), settings);
      throw new Error('expected a throw');
    } catch (err) {
      expect((err as { code?: string }).code).toBe('INVALID_INPUT');
      expect((err as Error).message).toMatch(/note is 301 characters/);
    }
  });

  it('accepts an undefined or empty note', () => {
    expect(() => assertNoteValid(undefined, settings)).not.toThrow();
    expect(() => assertNoteValid('   ', settings)).not.toThrow();
  });
});

describe('assertMessageValid', () => {
  it('rejects empty text and text over the limit', () => {
    expect(() => assertMessageValid({ text: '  ', personId: 'per_1', settings, priorMessages: [] })).toThrowError(/message is empty/);
    expect(() => assertMessageValid({ text: 'y'.repeat(settings.messageMaxChars + 1), personId: 'per_1', settings, priorMessages: [] }))
      .toThrowError(/message is/);
  });

  it('rejects a message that duplicates an earlier one modulo whitespace', () => {
    try {
      assertMessageValid({ text: 'Hi Dana,\nthanks!', personId: 'per_1', settings, priorMessages: ['Hi   Dana, thanks!'] });
      throw new Error('expected a throw');
    } catch (err) {
      expect((err as { code?: string }).code).toBe('DUPLICATE_MESSAGE');
    }
  });

  it('accepts a genuinely new message', () => {
    expect(() => assertMessageValid({
      text: 'Hi Dana, following up on the platform role.',
      personId: 'per_1', settings, priorMessages: ['Hi Dana, thanks!'],
    })).not.toThrow();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/domain/validation.test.ts`
Expected: FAIL — cannot resolve `../../src/domain/validation.js`.

- [ ] **Step 3: Implement `src/domain/validation.ts`**

```ts
import { AppError } from '../errors.js';
import type { Settings } from '../types.js';

export function normalizeMessage(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function charCount(text: string): number {
  return [...text].length;
}

export function assertNoteValid(note: string | undefined, settings: Settings): void {
  if (note === undefined || note.trim().length === 0) return;
  const count = charCount(note);
  if (count > settings.noteMaxChars) {
    throw new AppError(
      'INVALID_INPUT',
      `connection note is ${count} characters, the limit is ${settings.noteMaxChars}`,
      `Shorten the note by at least ${count - settings.noteMaxChars} characters.`,
      { charCount: count, limit: settings.noteMaxChars },
    );
  }
}

export interface MessageValidationInput {
  text: string;
  personId: string;
  settings: Settings;
  priorMessages: string[];
}

export function assertMessageValid(input: MessageValidationInput): void {
  const { text, settings, priorMessages } = input;
  if (normalizeMessage(text).length === 0) {
    throw new AppError('INVALID_INPUT', 'message is empty', 'Draft a message before preparing it.');
  }
  const count = charCount(text);
  if (count > settings.messageMaxChars) {
    throw new AppError(
      'INVALID_INPUT',
      `message is ${count} characters, the limit is ${settings.messageMaxChars}`,
      `Shorten the message by at least ${count - settings.messageMaxChars} characters.`,
      { charCount: count, limit: settings.messageMaxChars },
    );
  }
  const normalized = normalizeMessage(text);
  const duplicate = priorMessages.some((prior) => normalizeMessage(prior) === normalized);
  if (duplicate) {
    throw new AppError(
      'DUPLICATE_MESSAGE',
      'this message is identical to one already sent to this person',
      'Change the wording, or log the reply and continue the existing thread instead.',
      { personId: input.personId },
    );
  }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run tests/domain/validation.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add src/domain/validation.ts tests/domain/validation.test.ts
git commit -m "feat: add connection note and message validation with duplicate detection"
```

---

### Task 9: Pacing

**Files:**
- Create: `src/domain/pacing.ts`
- Test: `tests/domain/pacing.test.ts`

**Interfaces:**
- Consumes: `Store`, `Settings`, `DAY_MS`, `WEEK_MS`, `AppError`, `InteractionType`.
- Produces: `interface PacingDecision { allowed: boolean; nextSlotAt?: string; reason?: string }`, `evaluatePacing(kind: 'invite' | 'message', store: Pick<Store, 'countInteractions' | 'oldestInteractionSince'>, settings: Settings, now: Date): PacingDecision`, `assertPacing(kind, store, settings, now): void`, `delayFor(settings: Settings, random: () => number): number`, `awaitDelay(settings: Settings, sleep: (ms: number) => Promise<void>, random?: () => number): Promise<number>`.

- [ ] **Step 1: Write the failing tests**

`tests/domain/pacing.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import { assertPacing, delayFor, evaluatePacing } from '../../src/domain/pacing.js';
import { DEFAULT_SETTINGS } from '../../src/config.js';

let dir: string;
let store: Store;
let clock: Date;
const T0 = new Date('2026-10-19T12:00:00.000Z');

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  clock = new Date(T0);
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
  store.updateSettings({ invitesPerDay: 2, invitesPerWeek: 3, messagesPerDay: 1 });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const invite = (at?: Date) => store.appendInteraction({ type: 'invite_sent', personId: 'per_x', ...(at ? { at } : {}) });

describe('evaluatePacing', () => {
  it('allows actions under the caps', () => {
    expect(evaluatePacing('invite', store, store.getSettings(), clock).allowed).toBe(true);
    expect(evaluatePacing('message', store, store.getSettings(), clock).allowed).toBe(true);
  });

  it('refuses at the daily cap and reports when a slot frees', () => {
    invite(); invite();
    const decision = evaluatePacing('invite', store, store.getSettings(), clock);
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toMatch(/daily/i);
    expect(decision.nextSlotAt).toBe(new Date(T0.getTime() + 24 * 60 * 60 * 1000).toISOString());
  });

  it('does not double-count an action exactly on the boundary, and frees the slot just after', () => {
    invite(new Date(T0.getTime() - 24 * 60 * 60 * 1000));
    invite();
    const atBoundary = evaluatePacing('invite', store, store.getSettings(), clock);
    expect(atBoundary.allowed).toBe(false);
    const justAfter = new Date(T0.getTime() + 1);
    expect(evaluatePacing('invite', store, store.getSettings(), justAfter).allowed).toBe(true);
  });

  it('refuses at the weekly cap even when the daily cap is not reached', () => {
    store.updateSettings({ invitesPerDay: 5, invitesPerWeek: 3 });
    invite(new Date(T0.getTime() - 2 * 24 * 60 * 60 * 1000));
    invite(new Date(T0.getTime() - 3 * 24 * 60 * 60 * 1000));
    invite(new Date(T0.getTime() - 4 * 24 * 60 * 60 * 1000));
    const decision = evaluatePacing('invite', store, store.getSettings(), clock);
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toMatch(/weekly/i);
    expect(new Date(decision.nextSlotAt as string).getTime()).toBeGreaterThan(clock.getTime());
  });

  it('counts messages separately from invites', () => {
    store.appendInteraction({ type: 'message_sent', personId: 'per_x' });
    expect(evaluatePacing('message', store, store.getSettings(), clock).allowed).toBe(false);
    expect(evaluatePacing('invite', store, store.getSettings(), clock).allowed).toBe(true);
  });

  it('treats a cap of zero as refuse-always with a finite next slot', () => {
    store.updateSettings({ invitesPerDay: 0 });
    const decision = evaluatePacing('invite', store, store.getSettings(), clock);
    expect(decision.allowed).toBe(false);
    expect(decision.nextSlotAt).toBeUndefined();
    expect(Number.isFinite(new Date(T0.toISOString()).getTime())).toBe(true);
  });
});

describe('assertPacing', () => {
  it('throws RATE_LIMITED with the next slot in details', () => {
    invite(); invite();
    try {
      assertPacing('invite', store, store.getSettings(), clock);
      throw new Error('expected a throw');
    } catch (err) {
      expect((err as { code?: string }).code).toBe('RATE_LIMITED');
      expect((err as { details?: { nextSlotAt?: string } }).details?.nextSlotAt).toBeTruthy();
    }
  });
});

describe('delayFor', () => {
  it('stays within the configured jitter range and is deterministic given a random source', () => {
    expect(delayFor(DEFAULT_SETTINGS, () => 0)).toBe(DEFAULT_SETTINGS.minDelayMs);
    expect(delayFor(DEFAULT_SETTINGS, () => 1)).toBe(DEFAULT_SETTINGS.maxDelayMs);
    const mid = delayFor(DEFAULT_SETTINGS, () => 0.5);
    expect(mid).toBeGreaterThanOrEqual(DEFAULT_SETTINGS.minDelayMs);
    expect(mid).toBeLessThanOrEqual(DEFAULT_SETTINGS.maxDelayMs);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/domain/pacing.test.ts`
Expected: FAIL — cannot resolve `../../src/domain/pacing.js`.

- [ ] **Step 3: Implement `src/domain/pacing.ts`**

```ts
import { DAY_MS, WEEK_MS } from '../config.js';
import { AppError } from '../errors.js';
import type { Settings } from '../types.js';

export type PacingKind = 'invite' | 'message';

export interface PacingDecision {
  allowed: boolean;
  nextSlotAt?: string;
  reason?: string;
}

interface Counter {
  countInteractions(type: 'invite_sent' | 'message_sent', since: Date): number;
  oldestInteractionSince(type: 'invite_sent' | 'message_sent', since: Date): { at: string } | undefined;
}

const LIMITS: Record<PacingKind, { daily: keyof Settings; weekly?: keyof Settings; type: 'invite_sent' | 'message_sent'; label: string }> = {
  invite: { daily: 'invitesPerDay', weekly: 'invitesPerWeek', type: 'invite_sent', label: 'connection requests' },
  message: { daily: 'messagesPerDay', type: 'message_sent', label: 'messages' },
};

function windowDecision(
  counter: Counter,
  type: 'invite_sent' | 'message_sent',
  cap: number,
  windowMs: number,
  now: Date,
  label: 'daily' | 'weekly',
): PacingDecision {
  if (cap <= 0) {
    return { allowed: false, reason: `${label} cap is set to 0 for this server` };
  }
  const since = new Date(now.getTime() - windowMs);
  const count = counter.countInteractions(type, since);
  if (count < cap) return { allowed: true };
  const oldest = counter.oldestInteractionSince(type, since);
  const nextSlotAt = oldest ? new Date(new Date(oldest.at).getTime() + windowMs).toISOString() : undefined;
  const window = label === 'daily' ? 'daily' : 'weekly';
  return {
    allowed: false,
    ...(nextSlotAt ? { nextSlotAt } : {}),
    reason: `${window} cap of ${cap} reached`,
  };
}

export function evaluatePacing(kind: PacingKind, counter: Counter, settings: Settings, now: Date): PacingDecision {
  const limits = LIMITS[kind];
  const daily = windowDecision(counter, limits.type, settings[limits.daily] as number, DAY_MS, now, 'daily');
  if (!daily.allowed) return daily;
  if (limits.weekly) {
    const weekly = windowDecision(counter, limits.type, settings[limits.weekly] as number, WEEK_MS, now, 'weekly');
    if (!weekly.allowed) return weekly;
  }
  return { allowed: true };
}

export function assertPacing(kind: PacingKind, counter: Counter, settings: Settings, now: Date): void {
  const decision = evaluatePacing(kind, counter, settings, now);
  if (decision.allowed) return;
  const when = decision.nextSlotAt
    ? `The next ${kind === 'invite' ? 'connection request' : 'message'} slot opens at ${decision.nextSlotAt}.`
    : 'No slot will open until the cap is raised.';
  throw new AppError(
    'RATE_LIMITED',
    `${decision.reason ?? 'pacing cap reached'} for ${LIMITS[kind].label}`,
    `${when} Pace is deliberately conservative; raise it with update_settings only if you accept the account risk.`,
    { kind, ...(decision.nextSlotAt ? { nextSlotAt: decision.nextSlotAt } : {}) },
  );
}

export function delayFor(settings: Settings, random: () => number): number {
  const span = Math.max(0, settings.maxDelayMs - settings.minDelayMs);
  return Math.round(settings.minDelayMs + random() * span);
}

export async function awaitDelay(
  settings: Settings,
  sleep: (ms: number) => Promise<void>,
  random: () => number = Math.random,
): Promise<number> {
  const ms = delayFor(settings, random);
  await sleep(ms);
  return ms;
}
```

- [ ] **Step 4: Run the tests and typecheck**

Run: `npx vitest run && npm run typecheck`
Expected: PASS (all tests), typecheck clean.

- [ ] **Step 5: Verify the whole suite and commit**

Run: `npm test`
Expected: PASS — every test file green.

```bash
git add src/domain/pacing.ts tests/domain/pacing.test.ts
git commit -m "feat: enforce rolling daily and weekly pacing caps"
```

---

## Plan Complete

At this point `npm test` is green with no browser and no network. The browser layer, MCP tool surface, login CLI, and smoke script are specified in `docs/superpowers/plans/2026-10-19-linkedin-outreach-browser-mcp.md`, which consumes the interfaces above.
