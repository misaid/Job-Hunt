# LinkedIn Outreach MCP — Browser and MCP Surface Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put a real browser and a real MCP server on top of the tested core: persistent-session login, page adapters, and the full tool surface Claude calls.

**Architecture:** A thin Playwright adapter implements a `Browser` interface; all HTML interpretation lives in pure parser functions tested against fixtures. Tool handlers are plain async functions taking an injected `Deps` (store, browser, clock, sleep), so every tool is testable with a stub browser and a temp-dir store. Only `src/index.ts` knows about the MCP SDK transport.

**Tech Stack:** TypeScript (ESM, Node >= 22), `playwright` (Chromium), `@modelcontextprotocol/sdk`, `zod`, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-19-linkedin-outreach-mcp-design.md`
**Depends on:** `docs/superpowers/plans/2026-10-19-linkedin-outreach-core.md` (all core interfaces below come from there).

## Global Constraints

- Everything in the core plan's Global Constraints still applies.
- Add runtime dependencies: `playwright`, `@modelcontextprotocol/sdk`, `zod`. Pin them in `package-lock.json`; do not use `latest` ranges in `dependencies`.
- Only `src/browser/playwright.ts` imports `playwright`. Only `src/index.ts` imports the MCP SDK. Everything else must be testable without either.
- Parser functions are pure: HTML string or parsed object in, typed result out. No network, no `page`.
- No stealth/anti-detection flags. The browser is a normal persistent Chromium profile. The design accepts LinkedIn's ToS risk; it does not try to evade detection.
- Every write tool follows: validate store preconditions → `assertPacing` → `awaitDelay` → `consumeApproval` → `browser.*` → record outcome. Approval is consumed **before** the LinkedIn action so a crash mid-send cannot lead to a retry sending twice.
- `AMBIGUOUS_WRITE` means "we clicked, we cannot prove what happened": target → `unknown`, and the user is told to check LinkedIn manually. Never retry it.
- All tool handlers return plain data; the registration wrapper is the only thing that serializes `{ok, data}` / `{ok: false, error}`.
- Commit style is conventional commits. Every task ends with a commit.

## Review Focus

1. A LinkedIn search that returns zero results is a valid response, not a crash: parsers return `[]` and the tool returns an empty ranked list (Task 3).
2. A missing `li_at` cookie or a redirect to the login wall must surface as `SESSION_EXPIRED` with the `npm run login` remedy, and a second launch against a locked profile must fail fast instead of hanging (Task 1).
3. A send whose confirmation cannot be read must mark the target `unknown`, log the ambiguity as an error, and never be retried automatically (Task 5 and Task 7).
4. `check_accepted_connections` must not message a stranger: a target flips to `connected` only when the profile reports a 1st-degree relationship (Task 5 and Task 7).
5. A tool handler that throws must still return a serialisable tool result, never crash the stdio server (Task 6).
6. `get_outreach_context` for a person with no campaign must return usable context (campaign `null`) instead of throwing (Task 7).
7. A person found in a search but never attached to a campaign must still be stored and noteable (Task 7).

---

### Task 1: Playwright session and login CLI

**Files:**
- Modify: `package.json` (add deps and scripts)
- Modify: `src/types.ts` (add `InviteOutcome`, `MessageOutcome`)
- Create: `src/browser/linkedin.ts` (URLs and selector constants)
- Create: `src/browser/session.ts`
- Create: `src/login.ts`
- Test: `tests/browser/session.test.ts`

**Interfaces:**
- Consumes: `Config`, `AppError`, `SessionInfo`.
- Produces: `interface SessionHandle { context: BrowserContext; page: Page; close(): Promise<void> }`, `launchSession(profileDir: string, headless: boolean): Promise<SessionHandle>`, `hasSessionCookie(cookies: Array<{name: string; value: string}>): boolean`, `readSessionInfo(handle: SessionHandle): Promise<SessionInfo>`, `ensureSession(handle: SessionHandle, opts?: {maxAgeMs?: number}): Promise<SessionInfo>`, `LINKEDIN: {base, feed, searchPeople(company, firstDegreeOnly), profile(slug), invitationManager}`, `InviteOutcome`, `MessageOutcome`.

- [ ] **Step 1: Add dependencies and scripts**

Run:

```bash
npm install playwright @modelcontextprotocol/sdk zod
```

Add to `package.json` `scripts`:

```json
"login": "tsx src/login.ts",
"mcp": "tsx src/index.ts",
"smoke": "tsx scripts/smoke.ts"
```

Add `playwright install chromium` to the README step later; do not put it in `postinstall` (it downloads ~150 MB and fails in CI).

- [ ] **Step 2: Add outcome types to `src/types.ts`**

```ts
export interface InviteOutcome {
  status: 'sent' | 'ambiguous' | 'already_pending' | 'already_connected';
}

export interface MessageOutcome {
  status: 'sent' | 'ambiguous';
}
```

- [ ] **Step 3: Write the failing tests for session detection**

`tests/browser/session.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { ensureSession, hasSessionCookie } from '../../src/browser/session.js';
import type { SessionHandle } from '../../src/browser/session.js';

const cookie = (name: string, value = 'x'.repeat(120)) => ({ name, value });

describe('hasSessionCookie', () => {
  it('requires a non-trivial li_at value', () => {
    expect(hasSessionCookie([cookie('li_at')])).toBe(true);
    expect(hasSessionCookie([])).toBe(false);
    expect(hasSessionCookie([{ name: 'li_at', value: '' }])).toBe(false);
    expect(hasSessionCookie([{ name: 'li_at', value: 'short' }])).toBe(false);
    expect(hasSessionCookie([cookie('JSESSIONID')])).toBe(false);
  });
});

describe('ensureSession', () => {
  const fakeHandle = (url: string, cookies: Array<{ name: string; value: string }>): SessionHandle => ({
    context: { cookies: async () => cookies } as never,
    page: { goto: async () => null, url: () => url } as never,
    close: async () => undefined,
  });

  it('returns valid info for a feed URL with the session cookie', async () => {
    const info = await ensureSession(fakeHandle('https://www.linkedin.com/feed/', [cookie('li_at')]));
    expect(info.valid).toBe(true);
    expect(info.capturedAt).toBeTruthy();
  });

  it('throws SESSION_EXPIRED when LinkedIn redirects to the login wall', async () => {
    try {
      await ensureSession(fakeHandle('https://www.linkedin.com/login', [cookie('li_at')]));
      throw new Error('expected a throw');
    } catch (err) {
      expect((err as { code?: string }).code).toBe('SESSION_EXPIRED');
    }
  });

  it('throws SESSION_EXPIRED when the cookie is missing', async () => {
    try {
      await ensureSession(fakeHandle('https://www.linkedin.com/feed/', []));
      throw new Error('expected a throw');
    } catch (err) {
      expect((err as { code?: string }).code).toBe('SESSION_EXPIRED');
      expect((err as Error).message).toMatch(/no session cookie/i);
    }
  });

  it('caches a positive check for maxAgeMs', async () => {
    let navigations = 0;
    const handle = fakeHandle('https://www.linkedin.com/feed/', [cookie('li_at')]);
    handle.page.goto = (async () => { navigations += 1; return null; }) as never;
    await ensureSession(handle);
    await ensureSession(handle);
    expect(navigations).toBe(1);
  });
});
```

- [ ] **Step 4: Run the tests to verify they fail**

Run: `npx vitest run tests/browser/session.test.ts`
Expected: FAIL — cannot resolve `../../src/browser/session.js`.

- [ ] **Step 5: Implement `src/browser/linkedin.ts`**

```ts
export const LINKEDIN = {
  base: 'https://www.linkedin.com',
  feed: 'https://www.linkedin.com/feed/',
  login: 'https://www.linkedin.com/login',
  profile: (slug: string) => `https://www.linkedin.com/in/${encodeURIComponent(slug)}/`,
  searchPeople: (company: string, firstDegreeOnly: boolean) =>
    `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(company)}` +
    `&origin=FACETED_SEARCH${firstDegreeOnly ? '&network=%5B%22F%22%5D' : ''}`,
  invitationManager: 'https://www.linkedin.com/mynetwork/invitation-manager/',
} as const;
```

- [ ] **Step 6: Implement `src/browser/session.ts`**

```ts
import { chromium, type BrowserContext, type Page } from 'playwright';
import { AppError } from '../errors.js';
import type { SessionInfo } from '../types.js';
import { LINKEDIN } from './linkedin.js';

const MAX_AGE_MS = 5 * 60 * 1000;

export interface SessionHandle {
  context: BrowserContext;
  page: Page;
  close: () => Promise<void>;
  lastCheck?: number;
  cachedInfo?: SessionInfo;
}

export async function launchSession(profileDir: string, headless: boolean): Promise<SessionHandle> {
  try {
    const context = await chromium.launchPersistentContext(profileDir, {
      headless,
      viewport: { width: 1280, height: 900 },
      locale: 'en-US',
      timeout: 30_000,
    });
    const page = context.pages()[0] ?? (await context.newPage());
    return { context, page, close: () => context.close() };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new AppError(
      'SESSION_EXPIRED',
      `Could not open the browser profile: ${message}`,
      'Close any other running LinkedIn MCP server or browser using this profile, then retry. If the profile is corrupt, move it aside and run `npm run login`.',
    );
  }
}

export function hasSessionCookie(cookies: Array<{ name: string; value: string }>): boolean {
  const session = cookies.find((cookie) => cookie.name === 'li_at');
  return Boolean(session && session.value.length >= 100);
}

export async function readSessionInfo(handle: SessionHandle): Promise<SessionInfo> {
  const cookies = await handle.context.cookies(LINKEDIN.base);
  if (!hasSessionCookie(cookies.map(({ name, value }) => ({ name, value })))) {
    throw new AppError(
      'SESSION_EXPIRED',
      'LinkedIn session cookie is missing; no session cookie was found in the browser profile.',
      'Run `npm run login`, sign in in the window that opens, then retry.',
    );
  }
  await handle.page.goto(LINKEDIN.feed, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  if (handle.page.url().includes('/login') || handle.page.url().includes('/authwall')) {
    throw new AppError(
      'SESSION_EXPIRED',
      'LinkedIn redirected to the login wall.',
      'Run `npm run login` to refresh the session, then retry.',
    );
  }
  return { valid: true, capturedAt: new Date().toISOString() };
}

export async function ensureSession(handle: SessionHandle, opts: { maxAgeMs?: number } = {}): Promise<SessionInfo> {
  const maxAge = opts.maxAgeMs ?? MAX_AGE_MS;
  if (handle.cachedInfo?.valid && handle.lastCheck !== undefined && Date.now() - handle.lastCheck < maxAge) {
    return handle.cachedInfo;
  }
  const info = await readSessionInfo(handle);
  handle.cachedInfo = info;
  handle.lastCheck = Date.now();
  return info;
}
```

- [ ] **Step 7: Write `src/login.ts`**

```ts
import { loadConfig } from './config.js';
import { launchSession, hasSessionCookie } from './browser/session.js';
import { LINKEDIN } from './browser/linkedin.js';

const POLL_MS = 2_000;

async function main(): Promise<void> {
  const config = loadConfig();
  console.error(`Opening Chromium with profile ${config.profileDir}`);
  console.error('Sign in to LinkedIn in the window. This command exits automatically once the session is stored.');
  const handle = await launchSession(config.profileDir, false);
  const deadline = Date.now() + config.loginTimeoutMs;
  try {
    await handle.page.goto(LINKEDIN.login, { waitUntil: 'domcontentloaded' });
    while (Date.now() < deadline) {
      const cookies = await handle.context.cookies(LINKEDIN.base);
      if (hasSessionCookie(cookies.map(({ name, value }) => ({ name, value })))) {
        console.log('Session stored. You can close the browser window and start the MCP server.');
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    throw new Error('Timed out waiting for a LinkedIn login. Run `npm run login` again and complete the sign-in.');
  } finally {
    await handle.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
```

- [ ] **Step 8: Run the tests and typecheck**

Run: `npx vitest run tests/browser/session.test.ts && npm run typecheck`
Expected: PASS (5 tests), typecheck clean.

- [ ] **Step 9: Commit**

```bash
git add package.json package-lock.json src/types.ts src/browser/linkedin.ts src/browser/session.ts src/login.ts tests/browser/session.test.ts
git commit -m "feat: add persistent browser session and interactive login command"
```

---

### Task 2: Failure artifacts and retry wrapper

**Files:**
- Create: `src/browser/artifacts.ts`
- Create: `src/browser/retry.ts`
- Test: `tests/browser/artifacts.test.ts`, `tests/browser/retry.test.ts`

**Interfaces:**
- Consumes: `AppError`, `Page` type from Playwright (type-only import).
- Produces: `captureArtifacts(page: PageLike, dir: string, step: string): Promise<string>`, `withArtifacts<T>(page: PageLike, dir: string, step: string, fn: () => Promise<T>): Promise<T>`, `withRetry<T>(fn: () => Promise<T>, opts?: RetryOptions): Promise<T>`, `interface PageLike { screenshot(opts: {path: string; fullPage: boolean}): Promise<unknown>; content(): Promise<string> }`, `interface RetryOptions { attempts?: number; baseDelayMs?: number; sleep?: (ms: number) => Promise<void>; isRetryable?: (err: unknown) => boolean }`.

- [ ] **Step 1: Write the failing tests**

`tests/browser/artifacts.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { withArtifacts } from '../../src/browser/artifacts.js';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const fakePage = () => ({
  screenshot: async ({ path: target }: { path: string }) => fs.writeFileSync(target, 'png'),
  content: async () => '<html><body>broken</body></html>',
});

describe('withArtifacts', () => {
  it('passes results through untouched on success', async () => {
    expect(await withArtifacts(fakePage(), dir, 'search', async () => 42)).toBe(42);
  });

  it('writes screenshot and HTML, then throws SELECTOR_FAILED with the path', async () => {
    try {
      await withArtifacts(fakePage(), dir, 'search', async () => { throw new Error('no such element'); });
      throw new Error('expected a throw');
    } catch (err) {
      expect((err as { code?: string }).code).toBe('SELECTOR_FAILED');
      const artifactPath = (err as { details?: { artifactPath?: string } }).details?.artifactPath;
      expect(artifactPath).toBeTruthy();
      expect(fs.existsSync(path.join(artifactPath as string, 'page.png'))).toBe(true);
      expect(fs.readFileSync(path.join(artifactPath as string, 'page.html'), 'utf8')).toContain('broken');
    }
  });

  it('does not swallow AppErrors that already carry a code', async () => {
    const original = Object.assign(new Error('rate limited'), { code: 'RATE_LIMITED' });
    try {
      await withArtifacts(fakePage(), dir, 'search', async () => { throw original; });
      throw new Error('expected a throw');
    } catch (err) {
      expect(err).toBe(original);
    }
  });
});
```

`tests/browser/retry.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest';
import { withRetry } from '../../src/browser/retry.js';

const sleep = async () => undefined;

describe('withRetry', () => {
  it('retries network errors twice then succeeds', async () => {
    let calls = 0;
    const result = await withRetry(async () => {
      calls += 1;
      if (calls < 3) throw Object.assign(new Error('net::ERR_CONNECTION_RESET'), { name: 'Error' });
      return 'ok';
    }, { sleep });
    expect(result).toBe('ok');
    expect(calls).toBe(3);
  });

  it('does not retry non-retryable errors', async () => {
    const fn = vi.fn(async () => { throw Object.assign(new Error('bad selector'), { code: 'SELECTOR_FAILED' }); });
    await expect(withRetry(fn, { sleep })).rejects.toThrow('bad selector');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('does not retry unknown mutations: only provided isRetryable decides', async () => {
    const fn = vi.fn(async () => { throw new Error('Timeout 30000ms exceeded'); });
    await expect(withRetry(fn, { sleep, isRetryable: () => false })).rejects.toThrow('Timeout');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('gives up after the attempt limit and rethrows the last error', async () => {
    const fn = vi.fn(async () => { throw new Error('net::ERR_TIMED_OUT'); });
    await expect(withRetry(fn, { attempts: 3, sleep })).rejects.toThrow('net::ERR_TIMED_OUT');
    expect(fn).toHaveBeenCalledTimes(3);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/browser/artifacts.test.ts tests/browser/retry.test.ts`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement `src/browser/artifacts.ts`**

```ts
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../errors.js';

export interface PageLike {
  screenshot(options: { path: string; fullPage: boolean }): Promise<unknown>;
  content(): Promise<string>;
}

export interface CaptureOptions {
  /** Injected clock for deterministic artifact directory names in tests. */
  now?: () => Date;
}

export async function captureArtifacts(page: PageLike, dir: string, step: string, opts: CaptureOptions = {}): Promise<string> {
  const stamp = (opts.now ?? (() => new Date()))().toISOString().replace(/[:.]/g, '-');
  const target = path.join(dir, `${stamp}-${step}`);
  try {
    fs.mkdirSync(target, { recursive: true, mode: 0o700 });
  } catch {
    // Diagnostics are best-effort: an unwritable artifact directory must not mask the original error.
    return target;
  }
  try {
    await page.screenshot({ path: path.join(target, 'page.png'), fullPage: true });
  } catch {
    // A screenshot failure must not mask the original error.
  }
  try {
    fs.writeFileSync(path.join(target, 'page.html'), await page.content());
  } catch {
    // Same: diagnostics are best-effort.
  }
  return target;
}

export async function withArtifacts<T>(
  page: PageLike,
  dir: string,
  step: string,
  fn: () => Promise<T>,
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof AppError || (err && typeof err === 'object' && 'code' in err)) throw err;
    const artifactPath = await captureArtifacts(page, dir, step);
    const message = err instanceof Error ? err.message : String(err);
    throw new AppError(
      'SELECTOR_FAILED',
      `LinkedIn page did not behave as expected during ${step}: ${message}`,
      `Open ${artifactPath} to inspect the screenshot and HTML, then adjust the selector in src/browser/linkedin.ts. Nothing was sent.`,
      { artifactPath, step },
    );
  }
}
```

- [ ] **Step 4: Implement `src/browser/retry.ts`**

```ts
export interface RetryOptions {
  attempts?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  isRetryable?: (err: unknown) => boolean;
}

function defaultRetryable(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if ('code' in err && typeof (err as { code?: unknown }).code === 'string') return false;
  return /net::|ERR_|ECONNRESET|ETIMEDOUT|socket hang up|Target closed/i.test(err.message);
}

export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const attempts = opts.attempts ?? 3;
  const baseDelayMs = opts.baseDelayMs ?? 500;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const isRetryable = opts.isRetryable ?? defaultRetryable;
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt === attempts || !isRetryable(err)) break;
      await sleep(baseDelayMs * 2 ** (attempt - 1));
    }
  }
  throw lastError;
}
```

- [ ] **Step 5: Run the tests and typecheck**

Run: `npx vitest run tests/browser && npm run typecheck`
Expected: PASS, typecheck clean.

- [ ] **Step 6: Commit**

```bash
git add src/browser/artifacts.ts src/browser/retry.ts tests/browser/artifacts.test.ts tests/browser/retry.test.ts
git commit -m "feat: capture failure artifacts and retry only transient browser errors"
```

---

### Task 2b: Append-only action log

**Files:**
- Create: `src/tools/log.ts`
- Test: `tests/tools/log.test.ts`

**Interfaces:**
- Consumes: `Config` (type-only).
- Produces: `interface ActionLogEntry { at: string; tool: string; outcome: 'ok' | 'error'; code?: string; personId?: string; campaignId?: string; approvalId?: string; detail?: string }`, `actionLogPath(config: Config): string`, `appendActionLog(file: string, entry: ActionLogEntry): void`, `readActionLog(file: string): ActionLogEntry[]`.

The spec's storage layout promises a `logs/` directory that survives independently of `state.json`. `state.json` already records every action as an interaction, but it is rewritten wholesale on each persist; this JSONL file is the durable, greppable record a human can read after an ambiguous write. Task 7 appends one line per attempted write.

- [ ] **Step 1: Write the failing tests**

`tests/tools/log.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { actionLogPath, appendActionLog, readActionLog } from '../../src/tools/log.js';

let dir: string;
let file: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  file = path.join(dir, 'logs', 'actions.jsonl');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('action log', () => {
  it('derives the log path from the config data dir', () => {
    expect(actionLogPath({ dataDir: dir } as never)).toBe(path.join(dir, 'logs', 'actions.jsonl'));
  });

  it('creates the logs directory and appends one JSON object per line, private to the user', () => {
    appendActionLog(file, { at: '2026-10-19T12:00:00.000Z', tool: 'send_connection_request', outcome: 'ok', personId: 'per_1' });
    appendActionLog(file, { at: '2026-10-19T12:01:00.000Z', tool: 'send_message', outcome: 'error', code: 'AMBIGUOUS_WRITE' });
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    const entries = readActionLog(file);
    expect(entries).toHaveLength(2);
    expect(entries[0]?.tool).toBe('send_connection_request');
    expect(entries[1]?.code).toBe('AMBIGUOUS_WRITE');
  });

  it('returns an empty list when nothing has been logged yet', () => {
    expect(readActionLog(file)).toEqual([]);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/tools/log.test.ts`
Expected: FAIL — cannot resolve `../../src/tools/log.js`.

- [ ] **Step 3: Implement `src/tools/log.ts`**

```ts
import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../config.js';

export interface ActionLogEntry {
  at: string;
  tool: string;
  outcome: 'ok' | 'error';
  code?: string;
  personId?: string;
  campaignId?: string;
  approvalId?: string;
  detail?: string;
}

export function actionLogPath(config: Config): string {
  return path.join(config.dataDir, 'logs', 'actions.jsonl');
}

export function appendActionLog(file: string, entry: ActionLogEntry): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
}

export function readActionLog(file: string): ActionLogEntry[] {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as ActionLogEntry);
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run tests/tools/log.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/tools/log.ts tests/tools/log.test.ts
git commit -m "feat: append an inspectable JSONL action log for each write"
```

---

### Task 3: Pure HTML parsers

**Files:**
- Create: `src/browser/parsers.ts`
- Create: `scripts/capture-fixture.ts`
- Test: `tests/browser/parsers.test.ts`, `tests/fixtures/search.html`, `tests/fixtures/profile.html`

**Interfaces:**
- Consumes: `RawPerson`, `RawProfile`, `Relationship`, `Degree`.
- Produces: `extractJsonBlobs(html: string): unknown[]`, `parseSearchHtml(html: string): RawPerson[]`, `parseProfileHtml(html: string, slug: string): RawProfile`, `mapSearchEntity(value: unknown): RawPerson | null`, `normalizeDegree(value: unknown): Degree`.

- [ ] **Step 1: Create sanitized fixtures**

`tests/fixtures/search.html` — a minimal page carrying the same shape LinkedIn embeds (a JSON blob in a `<code>` element plus rendered fallback):

```html
<!doctype html>
<html><body>
<code id="bpr-guid-1" style="display:none">{"included":[{"$type":"com.linkedin.voyager.dash.identity.profile.Profile","publicIdentifier":"dana-reed","firstName":"Dana","lastName":"Reed","headline":{"text":"Staff Engineer at Acme"},"locationName":"Berlin, Germany","distance":{"distanceValue":2},"entityUrn":"urn:li:fsd_profile:ACoAA1"},{"$type":"com.linkedin.voyager.dash.identity.profile.Profile","publicIdentifier":"sam-okafor","firstName":"Sam","lastName":"Okafor","headline":{"text":"Technical Recruiter at Acme"},"locationName":"London, UK","distance":{"distanceValue":3},"entityUrn":"urn:li:fsd_profile:ACoAA2"}]}</code>
</body></html>
```

`tests/fixtures/profile.html`:

```html
<!doctype html>
<html><body>
<code id="bpr-guid-2" style="display:none">{"included":[{"$type":"com.linkedin.voyager.dash.identity.profile.Profile","publicIdentifier":"dana-reed","firstName":"Dana","lastName":"Reed","headline":{"text":"Staff Engineer at Acme"},"locationName":"Berlin, Germany","distance":{"distanceValue":1},"entityUrn":"urn:li:fsd_profile:ACoAA1"}]}</code>
<section><span>12 mutual connections</span><span>1st</span><button aria-label="Message">Message</button></section>
</body></html>
```

After implementing, capture real pages with `scripts/capture-fixture.ts` (below), sanitize names/URLs, and add them as additional fixtures. The synthetic fixtures keep tests runnable before login exists.

- [ ] **Step 2: Write the failing tests**

`tests/browser/parsers.test.ts`:

```ts
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractJsonBlobs, parseProfileHtml, parseSearchHtml } from '../../src/browser/parsers.js';

const fixture = (name: string) => fs.readFileSync(path.join('tests', 'fixtures', name), 'utf8');

describe('extractJsonBlobs', () => {
  it('parses JSON from code and script tags and ignores non-JSON', () => {
    const blobs = extractJsonBlobs('<code>{"a":1}</code><script>not json</script><script type="application/ld+json">{"b":2}</script>');
    expect(blobs).toContainEqual({ a: 1 });
    expect(blobs).toContainEqual({ b: 2 });
  });

  it('returns an empty array for a page with no JSON at all', () => {
    expect(extractJsonBlobs('<html><body>No results found</body></html>')).toEqual([]);
  });

  it('does not throw on malformed JSON', () => {
    expect(extractJsonBlobs('<code>{"a":</code>')).toEqual([]);
  });
});

describe('parseSearchHtml', () => {
  it('extracts people with headline, degree, and profile URL', () => {
    const people = parseSearchHtml(fixture('search.html'));
    expect(people).toHaveLength(2);
    expect(people[0]).toMatchObject({
      profileSlug: 'dana-reed', name: 'Dana Reed', headline: 'Staff Engineer at Acme',
      company: 'Acme', degree: 2, profileUrl: 'https://www.linkedin.com/in/dana-reed/',
    });
  });

  it('returns an empty list for an empty result page', () => {
    expect(parseSearchHtml('<html><body><p>No results found</p></body></html>')).toEqual([]);
  });

  it('deduplicates the same slug appearing twice in embedded data', () => {
    const html = '<code>{"a":{"publicIdentifier":"dana-reed","firstName":"Dana","lastName":"Reed","headline":"Staff Engineer at Acme","distance":{"distanceValue":2}}}</code>';
    expect(parseSearchHtml(html)).toHaveLength(1);
  });
});

describe('parseProfileHtml', () => {
  it('reads relationship, degree, mutual connections, and headline', () => {
    const profile = parseProfileHtml(fixture('profile.html'), 'dana-reed');
    expect(profile).toMatchObject({
      profileSlug: 'dana-reed', name: 'Dana Reed', relationship: 'connected', degree: 1,
      mutualConnections: 12, company: 'Acme',
    });
  });

  it('falls back to the given slug and an unknown relationship', () => {
    const profile = parseProfileHtml('<html><body>nothing</body></html>', 'ghost-user');
    expect(profile.profileSlug).toBe('ghost-user');
    expect(profile.relationship).toBe('none');
    expect(profile.name).toBe('ghost-user');
  });

  it('never infers a degree from text inside embedded data', () => {
    const html = '<html><body><code>{"headline":"1st Engineer at Acme"}</code><span>Dana Reed</span></body></html>';
    const profile = parseProfileHtml(html, 'dana-reed');
    expect(profile.degree).toBeNull();
    expect(profile.relationship).not.toBe('connected');
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npx vitest run tests/browser/parsers.test.ts`
Expected: FAIL — cannot resolve `../../src/browser/parsers.js`.

- [ ] **Step 4: Implement `src/browser/parsers.ts`**

```ts
import type { Degree, RawPerson, RawProfile, Relationship } from '../types.js';

const ENTITY_TYPES = ['com.linkedin.voyager.dash.identity.profile.Profile', 'com.linkedin.voyager.identity.shared.MiniProfile'];

function unescapeHtml(text: string): string {
  return text
    .replace(/&quot;/g, '"').replace(/&#34;/g, '"')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

export function extractJsonBlobs(html: string): unknown[] {
  const blobs: unknown[] = [];
  const candidates = [
    ...html.matchAll(/<code[^>]*>([\s\S]*?)<\/code>/gi),
    ...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi),
  ];
  for (const match of candidates) {
    const text = unescapeHtml(match[1] ?? '').trim();
    if (!text.startsWith('{') && !text.startsWith('[')) continue;
    try { blobs.push(JSON.parse(text)); } catch { /* not JSON, skip */ }
  }
  return blobs;
}

function walk(value: unknown, visit: (obj: Record<string, unknown>) => void): void {
  if (Array.isArray(value)) { for (const item of value) walk(item, visit); return; }
  if (value && typeof value === 'object') {
    visit(value as Record<string, unknown>);
    for (const child of Object.values(value as Record<string, unknown>)) walk(child, visit);
  }
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'text' in value && typeof (value as { text: unknown }).text === 'string') {
    return (value as { text: string }).text;
  }
  return '';
}

export function normalizeDegree(value: unknown): Degree {
  const numeric = typeof value === 'number' ? value : Number(value);
  return numeric === 1 || numeric === 2 || numeric === 3 ? (numeric as Degree) : null;
}

function companyFromHeadline(headline: string): string {
  const match = headline.match(/\bat\s+(.+)$/i);
  return match ? (match[1] ?? '').trim() : '';
}

export function mapSearchEntity(value: unknown): RawPerson | null {
  if (!value || typeof value !== 'object') return null;
  const obj = value as Record<string, unknown>;
  const slug = typeof obj.publicIdentifier === 'string' ? obj.publicIdentifier : '';
  if (!slug) return null;
  const type = typeof obj.$type === 'string' ? obj.$type : '';
  if (type && !ENTITY_TYPES.includes(type) && !type.endsWith('Profile')) return null;
  const first = textOf(obj.firstName);
  const last = textOf(obj.lastName);
  const headline = textOf(obj.headline);
  const distance = obj.distance && typeof obj.distance === 'object'
    ? (obj.distance as { distanceValue?: unknown }).distanceValue
    : undefined;
  return {
    profileSlug: slug,
    name: [first, last].filter(Boolean).join(' ') || slug,
    headline,
    company: companyFromHeadline(headline),
    profileUrl: `https://www.linkedin.com/in/${slug}/`,
    degree: normalizeDegree(distance),
    ...(typeof obj.locationName === 'string' ? { location: obj.locationName } : {}),
  };
}

export function parseSearchHtml(html: string): RawPerson[] {
  const seen = new Set<string>();
  const people: RawPerson[] = [];
  for (const blob of extractJsonBlobs(html)) {
    walk(blob, (obj) => {
      const person = mapSearchEntity(obj);
      if (person && !seen.has(person.profileSlug)) {
        seen.add(person.profileSlug);
        people.push(person);
      }
    });
  }
  return people;
}

function relationshipFromText(text: string): Relationship {
  if (/\bPending\b/i.test(text)) return 'pending';
  return 'none';
}

export function parseProfileHtml(html: string, slug: string): RawProfile {
  const people: RawPerson[] = [];
  for (const blob of extractJsonBlobs(html)) {
    walk(blob, (obj) => {
      const person = mapSearchEntity(obj);
      if (person?.profileSlug === slug) people.push(person);
    });
  }
  const base = people[0];
  const text = html
    .replace(/<(code|script)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');
  const mutual = text.match(/(\d+)\s+mutual connections?/i);
  const degree = base?.degree ?? normalizeDegree(text.match(/\b([123])(?:st|nd|rd)\b/)?.[1]);
  const relationship = degree === 1 ? 'connected' : relationshipFromText(text);
  return {
    profileSlug: slug,
    name: base?.name ?? slug,
    headline: base?.headline ?? '',
    company: base?.company ?? '',
    degree: degree ?? null,
    relationship,
    ...(base?.location ? { location: base.location } : {}),
    ...(mutual ? { mutualConnections: Number(mutual[1]) } : {}),
  };
}
```

- [ ] **Step 5: Create `scripts/capture-fixture.ts`** (read-only debugging aid)

```ts
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { launchSession, ensureSession } from '../src/browser/session.js';
import { LINKEDIN } from '../src/browser/linkedin.js';

async function main(): Promise<void> {
  const [, , kind, argument] = process.argv;
  if (!kind || !argument) {
    console.error('usage: tsx scripts/capture-fixture.ts <search|profile> <company|slug>');
    process.exitCode = 1;
    return;
  }
  const config = loadConfig();
  const handle = await launchSession(config.profileDir, true);
  try {
    await ensureSession(handle);
    const url = kind === 'search' ? LINKEDIN.searchPeople(argument, false) : LINKEDIN.profile(argument);
    await handle.page.goto(url, { waitUntil: 'domcontentloaded' });
    await handle.page.waitForTimeout(4000);
    const out = path.join('tests', 'fixtures', 'raw', `${kind}-captured.html`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, await handle.page.content());
    console.log(`Saved ${out}. This directory is gitignored because it holds real profile data.`);
    console.log(`Sanitize a copy by hand, then save it as tests/fixtures/${kind}.html and commit only that file.`);
  } finally {
    await handle.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
```

- [ ] **Step 6: Run the parser tests and typecheck**

Run: `npx vitest run tests/browser/parsers.test.ts && npm run typecheck`
Expected: PASS (8 tests), typecheck clean.

- [ ] **Step 7: Commit**

```bash
git add src/browser/parsers.ts scripts/capture-fixture.ts tests/browser/parsers.test.ts tests/fixtures
git commit -m "feat: add pure LinkedIn page parsers with fixture coverage"
```

---

### Task 4: Browser adapter — reads

**Files:**
- Create: `src/browser/adapter.ts`
- Test: `tests/browser/adapter-reads.test.ts`

**Interfaces:**
- Consumes: `SessionHandle`, `ensureSession`, `withArtifacts`, `withRetry`, `parseSearchHtml`, `parseProfileHtml`, `LINKEDIN`, `RawPerson`, `RawProfile`, `Relationship`, `Degree`, `SessionInfo`.
- Produces: `interface Browser` (the full interface below), `interface SearchInput`, `class PlaywrightBrowser implements Browser` with `constructor(session: SessionHandle, artifactsDir: string)`.

```ts
export interface SearchInput {
  company: string;
  firstDegreeOnly?: boolean;
  limit?: number;
}

export interface Browser {
  info(): Promise<SessionInfo>;
  ensure(): Promise<SessionInfo>;
  searchPeople(input: SearchInput): Promise<RawPerson[]>;
  listConnections(company: string): Promise<RawPerson[]>;
  getProfile(slug: string): Promise<RawProfile>;
  checkRelationship(slugs: string[]): Promise<Array<{ slug: string; relationship: Relationship; degree: Degree }>>;
  sendInvite(slug: string, note?: string): Promise<InviteOutcome>;
  sendMessage(slug: string, text: string): Promise<MessageOutcome>;
}
```

- [ ] **Step 1: Write the failing tests**

`tests/browser/adapter-reads.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { PlaywrightBrowser } from '../../src/browser/adapter.js';
import type { SessionHandle } from '../../src/browser/session.js';
import { parseProfileHtml } from '../../src/browser/parsers.js';
import fs from 'node:fs';
import path from 'node:path';

const searchHtml = fs.readFileSync(path.join('tests', 'fixtures', 'search.html'), 'utf8');
const profileHtml = fs.readFileSync(path.join('tests', 'fixtures', 'profile.html'), 'utf8');

function fakeSession(html: string, urls: string[] = []) {
  const navigations: string[] = [];
  const page = {
    goto: async (url: string) => { navigations.push(url); urls.push(url); return null; },
    content: async () => html,
    url: () => urls[urls.length - 1] ?? 'https://www.linkedin.com/feed/',
    waitForTimeout: async () => undefined,
    waitForSelector: async () => ({}),
    evaluate: async () => [],
    screenshot: async () => undefined,
  };
  const handle: SessionHandle = {
    context: { cookies: async () => [{ name: 'li_at', value: 'x'.repeat(120) }] } as never,
    page: page as never,
    close: async () => undefined,
  };
  return { handle, navigations };
}

describe('PlaywrightBrowser reads', () => {
  it('searches people through the URL and parses the page', async () => {
    const { handle, navigations } = fakeSession(searchHtml);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    const people = await browser.searchPeople({ company: 'Acme Inc', limit: 10 });
    expect(people).toHaveLength(2);
    expect(navigations.at(-1)).toContain('keywords=Acme%20Inc');
  });

  it('honours the limit and firstDegreeOnly filter', async () => {
    const { handle, navigations } = fakeSession(searchHtml);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    const people = await browser.searchPeople({ company: 'Acme', limit: 1, firstDegreeOnly: true });
    expect(people).toHaveLength(1);
    expect(navigations.at(-1)).toContain('network=%5B%22F%22%5D');
  });

  it('refuses to read with a dead session instead of returning empty results', async () => {
    const { handle } = fakeSession(searchHtml);
    (handle.context as unknown as { cookies: () => Promise<unknown[]> }).cookies = async () => [];
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    await expect(browser.searchPeople({ company: 'Acme' })).rejects.toThrow(/session cookie/i);
  });

  it('reads a profile and maps relationship for the checked slug', async () => {
    const { handle } = fakeSession(profileHtml);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    const profile = await browser.getProfile('dana-reed');
    expect(profile.relationship).toBe(parseProfileHtml(profileHtml, 'dana-reed').relationship);
    expect(profile.mutualConnections).toBe(12);
  });

  it('reports relationship per slug and tolerates an empty list', async () => {
    const { handle } = fakeSession(profileHtml);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    expect(await browser.checkRelationship([])).toEqual([]);
    const [state] = await browser.checkRelationship(['dana-reed']);
    expect(state).toMatchObject({ slug: 'dana-reed', relationship: 'connected', degree: 1 });
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/browser/adapter-reads.test.ts`
Expected: FAIL — cannot resolve `../../src/browser/adapter.js`.

- [ ] **Step 3: Implement the read half of `src/browser/adapter.ts`**

```ts
import type { Degree, InviteOutcome, MessageOutcome, RawPerson, RawProfile, Relationship, SessionInfo } from '../types.js';
import { ensureSession, type SessionHandle } from './session.js';
import { LINKEDIN } from './linkedin.js';
import { withArtifacts } from './artifacts.js';
import { withRetry } from './retry.js';
import { parseProfileHtml, parseSearchHtml } from './parsers.js';

export interface SearchInput {
  company: string;
  firstDegreeOnly?: boolean;
  limit?: number;
}

export interface Browser {
  info(): Promise<SessionInfo>;
  ensure(): Promise<SessionInfo>;
  searchPeople(input: SearchInput): Promise<RawPerson[]>;
  listConnections(company: string): Promise<RawPerson[]>;
  getProfile(slug: string): Promise<RawProfile>;
  checkRelationship(slugs: string[]): Promise<Array<{ slug: string; relationship: Relationship; degree: Degree }>>;
  sendInvite(slug: string, note?: string): Promise<InviteOutcome>;
  sendMessage(slug: string, text: string): Promise<MessageOutcome>;
}

export class PlaywrightBrowser implements Browser {
  constructor(private readonly session: SessionHandle, private readonly artifactsDir: string) {}

  info(): Promise<SessionInfo> {
    return ensureSession(this.session);
  }

  ensure(): Promise<SessionInfo> {
    return ensureSession(this.session);
  }

  private async navigate(url: string, step: string): Promise<string> {
    await ensureSession(this.session);
    return withArtifacts(this.session.page, this.artifactsDir, step, () =>
      withRetry(async () => {
        await this.session.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        await this.session.page.waitForTimeout(2_000);
        return this.session.page.content();
      }),
    );
  }

  async searchPeople(input: SearchInput): Promise<RawPerson[]> {
    const html = await this.navigate(LINKEDIN.searchPeople(input.company, input.firstDegreeOnly ?? false), 'search');
    const people = parseSearchHtml(html);
    return input.limit === undefined ? people : people.slice(0, input.limit);
  }

  listConnections(company: string): Promise<RawPerson[]> {
    return this.searchPeople({ company, firstDegreeOnly: true });
  }

  async getProfile(slug: string): Promise<RawProfile> {
    const html = await this.navigate(LINKEDIN.profile(slug), 'profile');
    return parseProfileHtml(html, slug);
  }

  async checkRelationship(slugs: string[]): Promise<Array<{ slug: string; relationship: Relationship; degree: Degree }>> {
    const results: Array<{ slug: string; relationship: Relationship; degree: Degree }> = [];
    for (const slug of slugs) {
      const profile = await this.getProfile(slug);
      results.push({ slug, relationship: profile.relationship, degree: profile.degree });
    }
    return results;
  }

  // sendInvite / sendMessage are added in Task 5.
  sendInvite(): Promise<InviteOutcome> { throw new Error('not implemented'); }
  sendMessage(): Promise<MessageOutcome> { throw new Error('not implemented'); }
}
```

- [ ] **Step 4: Run the tests and typecheck**

Run: `npx vitest run tests/browser/adapter-reads.test.ts && npm run typecheck`
Expected: PASS (5 tests), typecheck clean.

- [ ] **Step 5: Commit**

```bash
git add src/browser/adapter.ts tests/browser/adapter-reads.test.ts
git commit -m "feat: add browser adapter for LinkedIn reads"
```

---

### Task 5: Browser adapter — writes

**Files:**
- Modify: `src/browser/adapter.ts`
- Modify: `src/browser/linkedin.ts` (selector map)
- Test: `tests/browser/adapter-writes.test.ts`

**Interfaces:**
- Consumes: `PlaywrightBrowser`, `InviteOutcome`, `MessageOutcome`.
- Produces: working `sendInvite(slug, note?)` and `sendMessage(slug, text)`; `SELECTORS` constants.

- [ ] **Step 1: Add selectors to `src/browser/linkedin.ts`**

```ts
export const SELECTORS = {
  connectButton: /connect/i,
  pendingBadge: /pending/i,
  addNoteButton: /add a note/i,
  noteTextarea: 'textarea[name="message"], div[role="dialog"] textarea',
  sendButton: /^send$/i,
  messageButton: /^message$/i,
  messageEditor: 'div[contenteditable="true"][role="textbox"], div.msg-form__contenteditable[contenteditable="true"]',
  dialog: 'div[role="dialog"]',
  toast: '[role="alert"], .artdeco-toast-item',
} as const;
```

- [ ] **Step 2: Write the failing tests**

`tests/browser/adapter-writes.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PlaywrightBrowser } from '../../src/browser/adapter.js';
import type { SessionHandle } from '../../src/browser/session.js';

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

type Outcome = 'send' | 'pending-before' | 'connected-before' | 'no-confirmation' | 'no-composer';

function fakeSession(outcome: Outcome) {
  const clicks: string[] = [];
  let confirmed = false;
  const locator = {
    first: () => locator,
    click: async () => { clicks.push('click'); if (outcome === 'send') confirmed = true; },
    fill: async () => undefined,
    waitFor: async () => { if (outcome === 'no-composer' || (!confirmed && outcome === 'no-confirmation')) throw new Error('timeout'); },
    count: async () => (outcome === 'pending-before' || outcome === 'connected-before' ? 0 : 1),
    isVisible: async () => outcome !== 'pending-before' && outcome !== 'connected-before',
    getByText: () => locator,
  };
  const page = {
    goto: async () => null,
    url: () => 'https://www.linkedin.com/in/dana-reed/',
    content: async () => (outcome === 'pending-before' ? '<span>Pending</span>' : outcome === 'connected-before' ? '<span>1st</span><button>Message</button>' : '<html></html>'),
    waitForTimeout: async () => undefined,
    waitForSelector: async () => ({}),
    getByRole: () => locator,
    getByText: () => locator,
    locator: () => locator,
    screenshot: async () => undefined,
    keyboard: { press: async () => undefined },
  };
  const handle: SessionHandle = {
    context: { cookies: async () => [{ name: 'li_at', value: 'x'.repeat(120) }] } as never,
    page: page as never,
    close: async () => undefined,
  };
  return { handle, clicks };
}

describe('PlaywrightBrowser writes', () => {
  it('reports already_pending without clicking when the profile is pending', async () => {
    const { handle, clicks } = fakeSession('pending-before');
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    await expect(browser.sendInvite('dana-reed')).resolves.toEqual({ status: 'already_pending' });
    expect(clicks).toHaveLength(0);
  });

  it('reports already_connected when the profile is 1st degree', async () => {
    const { handle, clicks } = fakeSession('connected-before');
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    await expect(browser.sendInvite('dana-reed')).resolves.toEqual({ status: 'already_connected' });
    expect(clicks).toHaveLength(0);
  });

  it('reports sent when the send click is confirmed', async () => {
    const { handle } = fakeSession('send');
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendInvite('dana-reed', 'Hi Dana')).resolves.toEqual({ status: 'sent' });
  });

  it('sends without a note when none is given', async () => {
    const { handle } = fakeSession('send');
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendInvite('dana-reed')).resolves.toEqual({ status: 'sent' });
  });

  it('reports ambiguous when the click happens without readable confirmation', async () => {
    const { handle, clicks } = fakeSession('no-confirmation');
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendInvite('dana-reed', 'Hi Dana')).resolves.toEqual({ status: 'ambiguous' });
    expect(clicks.length).toBeGreaterThan(0);
  });

  it('raises a typed failure instead of ambiguous when the composer never opens', async () => {
    const { handle } = fakeSession('no-composer');
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendMessage('dana-reed', 'Hello')).rejects.toMatchObject({ code: 'SELECTOR_FAILED' });
  });

  it('sends a message and reports sent', async () => {
    const { handle } = fakeSession('send');
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendMessage('dana-reed', 'Hello')).resolves.toEqual({ status: 'sent' });
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npx vitest run tests/browser/adapter-writes.test.ts`
Expected: FAIL — `sendInvite` throws `not implemented`.

- [ ] **Step 4: Replace the two stubs in `src/browser/adapter.ts`**

```ts
import { SELECTORS } from './linkedin.js';

  async sendInvite(slug: string, note?: string): Promise<InviteOutcome> {
    await this.navigate(LINKEDIN.profile(slug), 'invite-precheck');
    const html = await this.session.page.content();
    const { relationship } = parseProfileHtml(html, slug);
    if (relationship === 'connected') return { status: 'already_connected' };
    if (relationship === 'pending') return { status: 'already_pending' };

    await withArtifacts(this.session.page, this.artifactsDir, 'invite', async () => {
      const connect = this.session.page.getByRole('button', { name: SELECTORS.connectButton }).first();
      await connect.click({ timeout: 10_000 });
      if (note && note.trim().length > 0) {
        const addNote = this.session.page.getByRole('button', { name: SELECTORS.addNoteButton }).first();
        if (await addNote.isVisible().catch(() => false)) await addNote.click({ timeout: 5_000 });
        const textarea = this.session.page.locator(SELECTORS.noteTextarea).first();
        await textarea.fill(note);
      }
      await this.session.page.getByRole('button', { name: SELECTORS.sendButton }).first().click({ timeout: 10_000 });
    });

    const confirmed = await withArtifacts(this.session.page, this.artifactsDir, 'invite-confirm', async () => {
      await this.session.page.getByText(SELECTORS.pendingBadge).first().waitFor({ timeout: 10_000 });
      return true;
    }).catch(() => false);

    return { status: confirmed ? 'sent' : 'ambiguous' };
  }

  async sendMessage(slug: string, text: string): Promise<MessageOutcome> {
    await this.navigate(LINKEDIN.profile(slug), 'message-precheck');

    await withArtifacts(this.session.page, this.artifactsDir, 'message', async () => {
      await this.session.page.getByRole('button', { name: SELECTORS.messageButton }).first().click({ timeout: 10_000 });
      const editor = this.session.page.locator(SELECTORS.messageEditor).first();
      await editor.waitFor({ timeout: 15_000 });
      await editor.fill(text);
      await this.session.page.getByRole('button', { name: SELECTORS.sendButton }).first().click({ timeout: 10_000 });
    });

    const confirmed = await withArtifacts(this.session.page, this.artifactsDir, 'message-confirm', async () => {
      await this.session.page.getByText(text.slice(0, 40)).first().waitFor({ timeout: 15_000 });
      return true;
    }).catch(() => false);

    return { status: confirmed ? 'sent' : 'ambiguous' };
  }
```

`sendMessage` must never be called unless the store says the person is connected; that precondition lives in the tool layer (Task 7), because the adapter does not own policy.

- [ ] **Step 5: Run the tests and typecheck**

Run: `npx vitest run tests/browser && npm run typecheck`
Expected: PASS (all browser tests), typecheck clean.

- [ ] **Step 6: Commit**

```bash
git add src/browser/adapter.ts src/browser/linkedin.ts tests/browser/adapter-writes.test.ts
git commit -m "feat: add connection request and message sending with ambiguity reporting"
```

---

### Task 6: MCP wiring and dependency container

**Files:**
- Create: `src/deps.ts`, `src/mcp/register.ts`, `src/index.ts`
- Test: `tests/mcp/register.test.ts`, `tests/deps.test.ts`

**Interfaces:**
- Consumes: `Store`, `StateFile`, `PlaywrightBrowser`, `Browser`, `Config`, `loadConfig`, `toToolResult`, `ok`.
- Produces: `interface Deps { store: Store; browser: Browser; config: Config; now: () => Date; sleep: (ms: number) => Promise<void>; random: () => number }`, `buildDeps(config?: Config): Promise<Deps>`, `closeDeps(deps): Promise<void>`, `runTool<T>(fn: () => Promise<T>): Promise<{content: Array<{type: 'text'; text: string}>; isError?: boolean}>`, `registerTool(server, deps, name, description, schema, handler)`.

- [ ] **Step 1: Check the installed SDK's registration signature**

Run: `node -e "console.log(require('@modelcontextprotocol/sdk/package.json').version)"` and open `node_modules/@modelcontextprotocol/sdk/README.md`. Confirm the `McpServer` + `registerTool(name, {description, inputSchema}, handler)` signature. If the installed major differs, follow its README and keep the same shape (`runTool` and the handler functions are SDK-agnostic).

- [ ] **Step 2: Write the failing test**

`tests/mcp/register.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { AppError } from '../../src/errors.js';
import { registerTool, runTool } from '../../src/mcp/register.js';
import type { Deps } from '../../src/deps.js';

describe('runTool', () => {
  it('wraps success as ok JSON text content', async () => {
    const result = await runTool(async () => ({ value: 1 }));
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0]?.text ?? '{}')).toEqual({ ok: true, data: { value: 1 } });
  });

  it('wraps an AppError as an error result without throwing', async () => {
    const result = await runTool(async () => { throw new AppError('SESSION_EXPIRED', 'expired', 'run login'); });
    expect(result.isError).toBe(true);
    const body = JSON.parse(result.content[0]?.text ?? '{}');
    expect(body.error.code).toBe('SESSION_EXPIRED');
    expect(body.error.remedy).toBe('run login');
  });

  it('never propagates an unexpected throw', async () => {
    const result = await runTool(async () => { throw new Error('kaboom'); });
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0]?.text ?? '{}').error.message).toBe('kaboom');
  });

  it('still returns an error result when the thrown value cannot be stringified', async () => {
    const weird = Object.create(null) as object;
    const result = await runTool(async () => { throw weird; });
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0]?.text ?? '{}').error.code).toBe('INVALID_INPUT');
  });
});

// The three tests below drive the seam through the real SDK over an in-memory
// transport (no sockets, no browser): they prove that the installed MCP version
// accepts the zod input schema, the `ToolContent` result shape, and that a
// throwing handler reaches the client as an error result rather than a protocol
// failure.
function stubDeps(): Deps {
  return {
    store: {} as never,
    browser: {} as never,
    config: {} as never,
    now: () => new Date('2026-10-19T12:00:00Z'),
    sleep: async () => undefined,
    random: () => 0.5,
  };
}

describe('registerTool', () => {
  it('registers a tool the SDK can list and call', async () => {
    const server = new McpServer({ name: 'test-server', version: '0.0.0' });
    registerTool(server, stubDeps(), 'echo', 'Echo the value back.', z.object({ value: z.string() }), async (_deps, input) => ({
      echoed: input.value,
    }));

    const client = new Client({ name: 'test-client', version: '0.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

    const listed = await client.listTools();
    expect(listed.tools.map((tool) => tool.name)).toEqual(['echo']);
    expect(listed.tools[0]?.description).toBe('Echo the value back.');
    expect(listed.tools[0]?.inputSchema).toMatchObject({ type: 'object' });

    const called = await client.callTool({ name: 'echo', arguments: { value: 'hello' } });
    expect(called.isError).toBeFalsy();
    const text = (called.content[0] as { type: 'text'; text: string } | undefined)?.text ?? '{}';
    expect(JSON.parse(text)).toEqual({ ok: true, data: { echoed: 'hello' } });

    await client.close();
    await server.close();
  });

  it('registers a tool that takes no arguments', async () => {
    const server = new McpServer({ name: 'test-server', version: '0.0.0' });
    registerTool(server, stubDeps(), 'list_things', 'List things.', z.object({}), async () => ({ things: [] }));

    const client = new Client({ name: 'test-client', version: '0.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

    const listed = await client.listTools();
    expect(listed.tools[0]?.inputSchema).toMatchObject({ type: 'object' });

    const called = await client.callTool({ name: 'list_things', arguments: {} });
    expect(called.isError).toBeFalsy();
    const text = (called.content[0] as { type: 'text'; text: string } | undefined)?.text ?? '{}';
    expect(JSON.parse(text)).toEqual({ ok: true, data: { things: [] } });

    await client.close();
    await server.close();
  });

  it('reports a throwing handler as an error result over the wire', async () => {
    const server = new McpServer({ name: 'test-server', version: '0.0.0' });
    registerTool(server, stubDeps(), 'boom', 'Always fails.', z.object({}), async () => {
      throw new AppError('NOT_FOUND', 'nothing here', 'pick another id');
    });

    const client = new Client({ name: 'test-client', version: '0.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

    const called = await client.callTool({ name: 'boom', arguments: {} });
    expect(called.isError).toBe(true);
    const text = (called.content[0] as { type: 'text'; text: string } | undefined)?.text ?? '{}';
    expect(JSON.parse(text)).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: 'nothing here', remedy: 'pick another id' },
    });

    await client.close();
    await server.close();
  });
});
```

`tests/deps.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest';
import { closeDeps, type BuiltDeps } from '../src/deps.js';

describe('closeDeps', () => {
  it('closes the session it built and leaves the browser alone', async () => {
    const close = vi.fn(async () => undefined);
    const browser = { ensure: vi.fn() };
    const deps = { session: { close }, browser } as unknown as BuiltDeps;
    await closeDeps(deps);
    expect(close).toHaveBeenCalledTimes(1);
    expect(browser.ensure).not.toHaveBeenCalled();
  });

  it('propagates a failure to close so the caller can report it', async () => {
    const close = vi.fn(async () => { throw new Error('browser already gone'); });
    const deps = { session: { close }, browser: {} } as unknown as BuiltDeps;
    await expect(closeDeps(deps)).rejects.toThrow('browser already gone');
  });
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `npx vitest run tests/mcp/register.test.ts`
Expected: FAIL — cannot resolve `../../src/mcp/register.js`.

- [ ] **Step 4: Implement `src/mcp/register.ts`**

```ts
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { z } from 'zod';
import { toToolResult, ok, type ToolError } from '../errors.js';
import type { Deps } from '../deps.js';

// A type alias, not an interface: the SDK's result type carries a string index
// signature, and only type aliases get the implicit index signature it needs.
export type ToolContent = {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
};

export async function runTool<T>(fn: () => Promise<T>): Promise<ToolContent> {
  try {
    return { content: [{ type: 'text', text: JSON.stringify(ok(await fn())) }] };
  } catch (err) {
    return { content: [{ type: 'text', text: stringifyToolResult(err) }], isError: true };
  }
}

const FALLBACK_ERROR: ToolError = {
  code: 'INVALID_INPUT',
  message: 'An unexpected error could not be described.',
  remedy: 'Report this as a bug if it repeats; no LinkedIn action was taken.',
};

/**
 * `toToolResult` itself calls `String(err)`, which throws for a null-prototype
 * object. Error shaping must never be the thing that escapes the tool boundary.
 */
function stringifyToolResult(err: unknown): string {
  try {
    return JSON.stringify(toToolResult(err));
  } catch {
    return JSON.stringify({ ok: false, error: FALLBACK_ERROR });
  }
}

export function registerTool<Shape extends z.ZodRawShape, Out>(
  server: McpServer,
  deps: Deps,
  name: string,
  description: string,
  schema: z.ZodObject<Shape>,
  handler: (deps: Deps, input: z.infer<z.ZodObject<Shape>>) => Promise<Out>,
): void {
  // The SDK's `registerTool` is generic over its input schema type and infers it
  // from the argument. Left to inference it picks this function's `Shape` type
  // parameter instead of the schema, so the schema type is stated explicitly.
  server.registerTool<never, z.ZodObject<Shape>>(name, { description, inputSchema: schema }, async (input) =>
    runTool(() => handler(deps, input as z.infer<z.ZodObject<Shape>>)),
  );
}
```

- [ ] **Step 5: Implement `src/deps.ts`**

```ts
import { loadConfig, type Config } from './config.js';
import { StateFile } from './store/state.js';
import { Store } from './store/repository.js';
import { launchSession, type SessionHandle } from './browser/session.js';
import { PlaywrightBrowser, type Browser } from './browser/adapter.js';

export interface Deps {
  store: Store;
  browser: Browser;
  config: Config;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
}

export interface BuiltDeps extends Deps {
  session: SessionHandle;
}

export async function buildDeps(config: Config = loadConfig()): Promise<BuiltDeps> {
  const session = await launchSession(config.profileDir, true);
  const now = (): Date => new Date();
  const store = new Store({ stateFile: new StateFile(config.statePath), now });
  return {
    store,
    browser: new PlaywrightBrowser(session, config.artifactsDir),
    config,
    now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    random: Math.random,
    session,
  };
}

export async function closeDeps(deps: BuiltDeps): Promise<void> {
  await deps.session.close();
}
```

- [ ] **Step 6: Implement `src/index.ts`** (registers every tool; tool modules come in Tasks 7 and 8)

```ts
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { AppError } from './errors.js';
import { buildDeps, closeDeps } from './deps.js';
import { registerCampaignTools } from './tools/campaigns.js';
import { registerDiscoveryTools } from './tools/discovery.js';
import { registerActionTools } from './tools/actions.js';
import { registerStatsTools } from './tools/stats.js';

async function main(): Promise<void> {
  const deps = await buildDeps();
  const server = new McpServer({ name: 'linkedin-outreach', version: '0.1.0' });
  registerCampaignTools(server, deps);
  registerDiscoveryTools(server, deps);
  registerActionTools(server, deps);
  registerStatsTools(server, deps);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  const shutdown = async () => {
    try {
      await closeDeps(deps);
    } catch (err) {
      console.error(`Shutdown problem: ${safeMessage(err)}`);
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

/** `String(err)` itself throws for a null-prototype object; reporting must not. */
function safeMessage(err: unknown): string {
  if (err instanceof AppError) return `${err.message} ${err.remedy}`;
  if (err instanceof Error) return err.message;
  try {
    return String(err);
  } catch {
    return 'an error that could not be described';
  }
}

main().catch((err) => {
  console.error(safeMessage(err));
  process.exit(1);
});
```

- [ ] **Step 7: Run the test and typecheck (index will not compile until Tasks 7-8 add the modules; typecheck is expected to fail on missing tool modules at this point, so run the test only)**

Run: `npx vitest run tests/mcp/register.test.ts tests/deps.test.ts`
Expected: PASS (9 tests).

- [ ] **Step 8: Commit**

```bash
git add src/deps.ts src/mcp/register.ts src/index.ts tests/mcp/register.test.ts tests/deps.test.ts package.json package-lock.json
git commit -m "feat: add MCP dependency container and error-safe tool registration"
```

---

### Task 7: Campaign, discovery, context, and action tools

**Files:**
- Create: `src/tools/shared.ts`, `src/tools/campaigns.ts`, `src/tools/discovery.ts`, `src/tools/actions.ts`
- Test: `tests/tools/campaigns.test.ts`, `tests/tools/discovery.test.ts`, `tests/tools/actions.test.ts`

**Interfaces:**
- Consumes: `Deps`, `Store`, `rankPerson`, `evaluatePacing`, `assertPacing`, `awaitDelay`, `assertNoteValid`, `assertMessageValid`, `prepareApproval`, `consumeApproval`, `AppError`, `Browser`.
- Produces (handlers, each `(deps, input) => Promise<data>` and a matching `register*Tools(server, deps)`):

`campaigns.ts`: `createCampaign`, `listCampaigns`, `getCampaign`, `updateCampaign`
`discovery.ts`: `searchPeople`, `listTargets`, `listConnections`, `checkAcceptedConnections`, `getOutreachContext`, `setPersonNote`, `authStatus`
`actions.ts`: `prepareConnectionRequest`, `sendConnectionRequest`, `prepareMessage`, `sendMessage`

- [ ] **Step 1: Write the failing tests for campaigns**

`tests/tools/campaigns.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { createCampaign, getCampaign, listCampaigns, updateCampaign } from '../../src/tools/campaigns.js';

let dir: string;
let deps: Deps;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date('2026-10-19T12:00:00Z') });
  deps = {
    store,
    browser: { ensure: async () => ({ valid: true }) } as never,
    config: {} as never,
    now: () => new Date('2026-10-19T12:00:00Z'),
    sleep: async () => undefined,
    random: () => 0.5,
  };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('campaign tools', () => {
  it('creates and retrieves a campaign with counts', async () => {
    const created = await createCampaign(deps, { company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
    expect(created.id.startsWith('cmp_')).toBe(true);
    const fetched = await getCampaign(deps, { campaignId: created.id });
    expect(fetched.campaign.company).toBe('Acme');
    expect(fetched.targetCounts).toEqual({ new: 0, requested: 0, connected: 0, messaged: 0, replied: 0, skipped: 0, unknown: 0 });
  });

  it('lists and updates campaigns', async () => {
    const created = await createCampaign(deps, { company: 'Acme', roleTitle: 'SWE', jobDescription: 'x' });
    expect(await listCampaigns(deps, {})).toHaveLength(1);
    const updated = await updateCampaign(deps, { campaignId: created.id, status: 'paused' });
    expect(updated.status).toBe('paused');
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run tests/tools/campaigns.test.ts`
Expected: FAIL — cannot resolve `../../src/tools/campaigns.js`.

- [ ] **Step 3: Implement `src/tools/shared.ts`**

```ts
import type { Deps } from '../deps.js';
import type { Campaign, Person } from '../types.js';

export function publicPerson(person: Person): Person {
  return { ...person };
}

export function publicCampaign(campaign: Campaign): Campaign {
  return { ...campaign };
}

export function countTargets(deps: Deps, campaignId: string): Record<string, number> {
  const counts = { new: 0, requested: 0, connected: 0, messaged: 0, replied: 0, skipped: 0, unknown: 0 };
  for (const { target } of deps.store.listTargets({ campaignId })) counts[target.status] += 1;
  return counts;
}
```

- [ ] **Step 4: Implement `src/tools/campaigns.ts`**

```ts
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { countTargets } from './shared.js';

export async function createCampaign(deps: Deps, input: { company: string; roleTitle: string; jobDescription: string; companyUrl?: string; jobUrl?: string; appliedAt?: string }) {
  return deps.store.createCampaign(input);
}

export async function listCampaigns(deps: Deps, _input: Record<string, never>) {
  return deps.store.listCampaigns().map((campaign) => ({ ...campaign, targetCounts: countTargets(deps, campaign.id) }));
}

export async function getCampaign(deps: Deps, input: { campaignId: string }) {
  const campaign = deps.store.getCampaign(input.campaignId);
  return { campaign, targetCounts: countTargets(deps, campaign.id) };
}

export async function updateCampaign(deps: Deps, input: { campaignId: string; company?: string; roleTitle?: string; jobDescription?: string; jobUrl?: string; status?: 'active' | 'paused' | 'closed' }) {
  const { campaignId, ...patch } = input;
  return deps.store.updateCampaign(campaignId, patch);
}

export function registerCampaignTools(server: McpServer, deps: Deps): void {
  registerTool(server, deps, 'create_campaign', 'Start pursuing one job. Stores the full description for later message drafting.', z.object({
    company: z.string().min(1), roleTitle: z.string().min(1), jobDescription: z.string(),
    companyUrl: z.string().url().optional(), jobUrl: z.string().url().optional(), appliedAt: z.string().optional(),
  }), createCampaign);

  registerTool(server, deps, 'list_campaigns', 'List campaigns with target counts.', z.object({}), listCampaigns);
  registerTool(server, deps, 'get_campaign', 'Read one campaign and its target counts.', z.object({ campaignId: z.string() }), getCampaign);
  registerTool(server, deps, 'update_campaign', 'Update a campaign, including pausing or closing it.', z.object({
    campaignId: z.string(), company: z.string().optional(), roleTitle: z.string().optional(),
    jobDescription: z.string().optional(), jobUrl: z.string().optional(), status: z.enum(['active', 'paused', 'closed']).optional(),
  }), updateCampaign);
}
```

- [ ] **Step 5: Write the failing tests for discovery**

`tests/tools/discovery.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import type { RawPerson, RawProfile } from '../../src/types.js';
import { checkAcceptedConnections, getOutreachContext, searchPeople, setPersonNote } from '../../src/tools/discovery.js';

let dir: string;
let deps: Deps;
let people: RawPerson[];
let profiles: Record<string, RawProfile>;

const raw = (slug: string, headline: string, degree: 1 | 2 | 3): RawPerson => ({
  profileSlug: slug, name: slug, headline, company: 'Acme',
  profileUrl: `https://www.linkedin.com/in/${slug}/`, degree,
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  people = [raw('dana', 'Staff Engineer at Acme', 2), raw('sam', 'Technical Recruiter at Acme', 2)];
  profiles = {
    dana: { profileSlug: 'dana', name: 'dana', headline: 'Staff Engineer at Acme', company: 'Acme', relationship: 'connected', degree: 1 },
    sam: { profileSlug: 'sam', name: 'sam', headline: 'Technical Recruiter at Acme', company: 'Acme', relationship: 'none', degree: 2 },
  };
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date('2026-10-19T12:00:00Z') });
  deps = {
    store,
    browser: {
      ensure: async () => ({ valid: true }),
      searchPeople: async () => people,
      listConnections: async () => people.filter((p) => p.degree === 1),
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
});
```

- [ ] **Step 6: Implement `src/tools/discovery.ts`**

```ts
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { AppError } from '../errors.js';
import { rankPerson } from '../domain/ranking.js';
import { evaluatePacing } from '../domain/pacing.js';
import type { RawPerson } from '../types.js';

export async function authStatus(deps: Deps, _input: Record<string, never>) {
  // accountName is best-effort: it stays undefined when the navigation bar cannot be parsed.
  return deps.browser.info();
}

export async function searchPeople(
  deps: Deps,
  input: { campaignId?: string; company?: string; roleTitle?: string; keywords?: string[]; includeConnections?: boolean; includeSecondDegree?: boolean; limit?: number },
) {
  const campaign = input.campaignId ? deps.store.getCampaign(input.campaignId) : undefined;
  const company = (input.company ?? campaign?.company ?? '').trim();
  if (!company) throw new AppError('INVALID_INPUT', 'company is required when no campaignId is given', 'Pass the company you applied to, or a campaignId.');
  const roleTitle = campaign?.roleTitle ?? input.roleTitle ?? '';

  await deps.browser.ensure();
  const raw = await deps.browser.searchPeople({ company, firstDegreeOnly: false, limit: input.limit ?? 25 });
  const includeFirst = input.includeConnections ?? true;
  const includeSecond = input.includeSecondDegree ?? true;
  const filtered = raw.filter((person) => (person.degree === 1 ? includeFirst : person.degree === 2 ? includeSecond : false));
  const ranked = filtered.map((person: RawPerson) => {
    const stored = deps.store.upsertPerson(person);
    const score = rankPerson({ headline: person.headline, degree: person.degree, mutualConnections: stored.mutualConnections, roleTitle });
    if (campaign) deps.store.upsertTarget(campaign.id, stored.id, score.total, score);
    return { person: stored, score };
  }).sort((a, b) => b.score.total - a.score.total);

  deps.store.appendInteraction({ type: 'search', ...(campaign ? { campaignId: campaign.id } : {}), text: `search: ${company}` });
  return { company, campaignId: campaign?.id, roleTitle, people: ranked };
}

export async function listTargets(deps: Deps, input: { campaignId: string; status?: 'new' | 'requested' | 'connected' | 'messaged' | 'replied' | 'skipped' | 'unknown'; minScore?: number; limit?: number }) {
  deps.store.getCampaign(input.campaignId);
  return deps.store.listTargets({
    campaignId: input.campaignId,
    ...(input.status ? { status: input.status } : {}),
    ...(input.minScore !== undefined ? { minScore: input.minScore } : {}),
    ...(input.limit !== undefined ? { limit: input.limit } : {}),
  });
}

export async function listConnections(deps: Deps, input: { company: string }) {
  await deps.browser.ensure();
  const people = await deps.browser.listConnections(input.company);
  return people.map((person) => {
    const stored = deps.store.upsertPerson(person);
    return { person: stored, lastContactAt: deps.store.lastInteractionFor(stored.id)?.at };
  });
}

export async function checkAcceptedConnections(deps: Deps, input: { campaignId?: string; since?: string }) {
  // `unknown` targets are exactly the ones an ambiguous send left behind: the
  // user has checked LinkedIn, so re-visiting them is how a person gets unstuck.
  const targets = deps.store.listTargets({ status: ['requested', 'unknown'], ...(input.campaignId ? { campaignId: input.campaignId } : {}) })
    .filter((row) => {
      if (!input.since) return true;
      const invite = deps.store.lastInteractionFor(row.person.id, ['invite_sent']);
      return invite !== undefined && invite.at >= input.since;
    });
  if (targets.length === 0) return { newlyConnected: [], stillPending: [] };
  const states = await deps.browser.checkRelationship(targets.map((row) => row.person.profileSlug));
  const newlyConnected: Array<{ person: unknown; campaign: unknown; relationship: string }> = [];
  const stillPending: string[] = [];
  for (const state of states) {
    const row = targets.find((candidate) => candidate.person.profileSlug === state.slug);
    if (!row) continue;
    if (state.relationship === 'connected') {
      deps.store.setPersonRelationship(row.person.id, 'connected', 1);
      deps.store.updateTargetStatus(row.target.campaignId, row.person.id, 'connected');
      deps.store.appendInteraction({ type: 'accept_detected', campaignId: row.target.campaignId, personId: row.person.id });
      newlyConnected.push({
        person: deps.store.getPerson(row.person.id),
        campaign: deps.store.getCampaign(row.target.campaignId),
        relationship: 'connected',
      });
    } else {
      stillPending.push(state.slug);
    }
  }
  return { newlyConnected, stillPending };
}

export async function getOutreachContext(deps: Deps, input: { personId: string; campaignId?: string }) {
  const person = deps.store.getPerson(input.personId);
  const campaign = input.campaignId
    ? deps.store.getCampaign(input.campaignId)
    : deps.store.listCampaigns().find((candidate) => deps.store.getTarget(candidate.id, person.id));
  const target = campaign ? deps.store.getTarget(campaign.id, person.id) : undefined;
  const settings = deps.store.getSettings();
  const now = deps.now();
  return {
    person,
    campaign: campaign ?? null,
    target: target ?? null,
    priorMessages: deps.store.listInteractions({ personId: person.id, type: ['invite_sent', 'message_sent'] })
      .map((interaction) => ({ type: interaction.type, text: interaction.text, at: interaction.at, variant: interaction.variant })),
    variants: deps.store.listVariants(),
    limits: { noteMaxChars: settings.noteMaxChars, messageMaxChars: settings.messageMaxChars },
    relationship: person.relationship,
    pacing: {
      invite: evaluatePacing('invite', deps.store, settings, now),
      message: evaluatePacing('message', deps.store, settings, now),
    },
  };
}

export async function setPersonNote(deps: Deps, input: { personId: string; note: string }) {
  return deps.store.setPersonNote(input.personId, input.note);
}

export function registerDiscoveryTools(server: McpServer, deps: Deps): void {
  registerTool(server, deps, 'auth_status', 'Check whether the stored LinkedIn session is usable.', z.object({}), authStatus);
  registerTool(server, deps, 'search_people', 'Search LinkedIn for people at a company and rank them. Read-only.', z.object({
    campaignId: z.string().optional(), company: z.string().optional(), roleTitle: z.string().optional(),
    includeConnections: z.boolean().optional(), includeSecondDegree: z.boolean().optional(), limit: z.number().int().min(1).max(100).optional(),
  }), searchPeople);
  registerTool(server, deps, 'list_targets', 'List ranked targets for a campaign.', z.object({
    campaignId: z.string(), status: z.enum(['new', 'requested', 'connected', 'messaged', 'replied', 'skipped', 'unknown']).optional(),
    minScore: z.number().optional(), limit: z.number().int().min(1).optional(),
  }), listTargets);
  registerTool(server, deps, 'list_connections', 'List your existing 1st-degree connections at a company.', z.object({ company: z.string() }), listConnections);
  registerTool(server, deps, 'check_accepted_connections', 'Refresh pending invitations and report who accepted.', z.object({
    campaignId: z.string().optional(), since: z.string().optional(),
  }), checkAcceptedConnections);
  registerTool(server, deps, 'get_outreach_context', 'Everything needed to draft: person, campaign JD, prior messages, variants, limits, and pacing.', z.object({
    personId: z.string(), campaignId: z.string().optional(),
  }), getOutreachContext);
  registerTool(server, deps, 'set_person_note', 'Store a personalization hook about a person.', z.object({
    personId: z.string(), note: z.string(),
  }), setPersonNote);
}
```

- [ ] **Step 7: Run the discovery tests**

Run: `npx vitest run tests/tools/discovery.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 8: Write the failing tests for action tools**

`tests/tools/actions.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { prepareConnectionRequest, prepareMessage, sendConnectionRequest, sendMessage } from '../../src/tools/actions.js';
import { actionLogPath, readActionLog } from '../../src/tools/log.js';
import { AppError } from '../../src/errors.js';

let dir: string;
let deps: Deps;
let sent: string[];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  sent = [];
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date('2026-10-19T12:00:00Z') });
  deps = {
    store,
    browser: {
      ensure: async () => ({ valid: true }),
      sendInvite: async (slug: string, note?: string) => { sent.push(`invite:${slug}:${note ?? ''}`); return { status: 'sent' }; },
      sendMessage: async (slug: string, text: string) => { sent.push(`message:${slug}:${text}`); return { status: 'sent' }; },
    } as never,
    config: { dataDir: dir } as never,
    now: () => new Date('2026-10-19T12:00:00Z'),
    sleep: async () => undefined,
    random: () => 0.5,
  };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function seedPerson(relationship: 'none' | 'connected' = 'none') {
  const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
  const person = deps.store.upsertPerson({
    profileSlug: 'dana', name: 'Dana', headline: 'Staff Engineer at Acme', company: 'Acme',
    profileUrl: 'https://www.linkedin.com/in/dana/', degree: relationship === 'connected' ? 1 : 2,
  });
  if (relationship === 'connected') deps.store.setPersonRelationship(person.id, 'connected', 1);
  deps.store.upsertTarget(campaign.id, person.id, 70, {
    functionRelevance: 40, persona: 18, personaKind: 'peer', degreeBonus: 8, mutualBonus: 4, unknownTitlePenalty: 0, total: 70,
  });
  return { campaign, person };
}

describe('connection request tools', () => {
  it('prepares a preview and sends only with the approval id', async () => {
    const { campaign, person } = seedPerson();
    const prepared = await prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id, note: 'Hi Dana, saw the platform team.' });
    expect(prepared.preview).toContain('Hi Dana');
    expect(prepared.charCount).toBe(31);
    expect(sent).toEqual([]);
    const result = await sendConnectionRequest(deps, { approvalId: prepared.approvalId });
    expect(result.status).toBe('sent');
    expect(sent).toEqual(['invite:dana:Hi Dana, saw the platform team.']);
    expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('requested');
    expect(readActionLog(actionLogPath(deps.config))).toEqual([
      expect.objectContaining({ tool: 'send_connection_request', outcome: 'ok', personId: person.id, approvalId: prepared.approvalId, campaignId: campaign.id, detail: 'sent' }),
    ]);
  });

  it('refuses to prepare for an already-connected person', async () => {
    const { campaign, person } = seedPerson('connected');
    await expect(prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id })).rejects.toThrow(/already connected/i);
  });

  it('refuses a second approval for the same person while one is pending', async () => {
    const { campaign, person } = seedPerson();
    await prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id });
    await sendConnectionRequest(deps, { approvalId: deps.store.listApprovals()[0]?.id ?? '' });
    await expect(prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id })).rejects.toThrow(/pending/i);
  });

  it('marks the target unknown and throws AMBIGUOUS_WRITE when the send cannot be confirmed', async () => {
    const { campaign, person } = seedPerson();
    (deps.browser as unknown as { sendInvite: () => Promise<{ status: string }> }).sendInvite = async () => ({ status: 'ambiguous' });
    const prepared = await prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id, note: 'Hi' });
    await expect(sendConnectionRequest(deps, { approvalId: prepared.approvalId })).rejects.toThrow(/may or may not/);
    expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('unknown');
    expect(deps.store.listInteractions({ personId: person.id, type: 'invite_sent' })[0]?.outcome).toBe('error');
    expect(readActionLog(actionLogPath(deps.config))[0]).toMatchObject({ tool: 'send_connection_request', outcome: 'error', code: 'AMBIGUOUS_WRITE' });
  });

  it('records an unconfirmed attempt when the adapter throws after the approval is consumed', async () => {
    const { campaign, person } = seedPerson();
    const prepared = await prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id, note: 'Hi' });
    (deps.browser as unknown as { sendInvite: () => Promise<never> }).sendInvite = async () => { throw new Error('target closed'); };
    await expect(sendConnectionRequest(deps, { approvalId: prepared.approvalId })).rejects.toThrow(/could not be confirmed/);
    expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('unknown');
    expect(deps.store.listInteractions({ personId: person.id, type: 'invite_sent' })[0]).toMatchObject({ approvalId: prepared.approvalId, outcome: 'error' });
    expect(readActionLog(actionLogPath(deps.config))[0]).toMatchObject({ tool: 'send_connection_request', outcome: 'error' });
    await expect(sendConnectionRequest(deps, { approvalId: prepared.approvalId })).rejects.toThrow(/already used/i);
  });

  it('reports a dead session as SESSION_EXPIRED instead of wedging the target', async () => {
    const { campaign, person } = seedPerson();
    const prepared = await prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id, note: 'Hi' });
    (deps.browser as unknown as { sendInvite: () => Promise<never> }).sendInvite = async () => {
      throw new AppError('SESSION_EXPIRED', 'LinkedIn redirected to the login wall.', 'Run `npm run login`, then retry.');
    };
    await expect(sendConnectionRequest(deps, { approvalId: prepared.approvalId })).rejects.toThrow(/login wall/i);
    expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('new');
    expect(deps.store.listInteractions({ personId: person.id, type: 'invite_sent' })).toHaveLength(0);
    expect(readActionLog(actionLogPath(deps.config))).toEqual([]);
  });
});

describe('message tools', () => {
  it('refuses to prepare before the person is connected', async () => {
    const { campaign, person } = seedPerson();
    await expect(prepareMessage(deps, { personId: person.id, campaignId: campaign.id, text: 'Hello' })).rejects.toThrow(/not connected/i);
  });

  it('sends an approved message and records it', async () => {
    const { campaign, person } = seedPerson('connected');
    const prepared = await prepareMessage(deps, { personId: person.id, campaignId: campaign.id, text: 'Hi Dana, would you be open to a short chat?' });
    const result = await sendMessage(deps, { approvalId: prepared.approvalId });
    expect(result.status).toBe('sent');
    expect(sent[0]).toContain('message:dana:');
    expect(deps.store.messagesTo(person.id)).toHaveLength(1);
    expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('messaged');
    expect(readActionLog(actionLogPath(deps.config))[0]).toMatchObject({ tool: 'send_message', outcome: 'ok', personId: person.id });
  });

  it('rejects an approval id that was never issued', async () => {
    await expect(sendMessage(deps, { approvalId: 'apr_nope' })).rejects.toThrow(/No approval/);
  });

  it('records an unconfirmed attempt when the adapter throws after the approval is consumed', async () => {
    const { campaign, person } = seedPerson('connected');
    const prepared = await prepareMessage(deps, { personId: person.id, campaignId: campaign.id, text: 'Hello there' });
    (deps.browser as unknown as { sendMessage: () => Promise<never> }).sendMessage = async () => { throw new Error('target closed'); };
    await expect(sendMessage(deps, { approvalId: prepared.approvalId })).rejects.toThrow(/could not be confirmed/);
    expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('unknown');
    expect(deps.store.listInteractions({ personId: person.id, type: 'message_sent' })[0]).toMatchObject({ approvalId: prepared.approvalId, outcome: 'error' });
    expect(readActionLog(actionLogPath(deps.config))).toEqual([
      expect.objectContaining({ tool: 'send_message', outcome: 'error' }),
    ]);
    await expect(sendMessage(deps, { approvalId: prepared.approvalId })).rejects.toThrow(/already used/i);
  });
});
```

- [ ] **Step 9: Implement `src/tools/actions.ts`**

```ts
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { AppError } from '../errors.js';
import { assertPacing, awaitDelay } from '../domain/pacing.js';
import { assertMessageValid, assertNoteValid } from '../domain/validation.js';
import { consumeApproval, prepareApproval } from '../domain/approvals.js';
import { actionLogPath, appendActionLog } from './log.js';
import type { Approval, Person } from '../types.js';

/**
 * Some failures prove nothing was sent: the session is verified (and the profile
 * pre-check parsed) before any click. Treating those as "unconfirmed" would wedge
 * the person and hide the real remedy (`npm run login`).
 */
function isKnownNotSent(err: unknown): boolean {
  if (!(err instanceof AppError)) return false;
  if (err.code === 'SESSION_EXPIRED') return true;
  const step = err.details.step;
  return err.code === 'SELECTOR_FAILED' && typeof step === 'string' && step.endsWith('-precheck');
}

/**
 * A browser exception raised after the approval was consumed leaves the outcome
 * genuinely unknown: the click may or may not have landed. Record it so the user
 * can see what happened, and never retry automatically.
 */
function recordUnconfirmedWrite(
  deps: Deps,
  args: {
    tool: string;
    interaction: 'invite_sent' | 'message_sent';
    person: Person;
    approval: Approval;
    err: unknown;
    text?: string;
    campaignId?: string;
  },
): void {
  const { person, approval, campaignId } = args;
  if (campaignId) deps.store.updateTargetStatus(campaignId, person.id, 'unknown');
  deps.store.appendInteraction({
    type: args.interaction,
    personId: person.id,
    approvalId: approval.id,
    outcome: 'error',
    error: 'unconfirmed',
    ...(args.text ? { text: args.text } : {}),
    ...(campaignId ? { campaignId } : {}),
  });
  appendActionLog(actionLogPath(deps.config), {
    at: deps.now().toISOString(),
    tool: args.tool,
    outcome: 'error',
    code: args.err instanceof AppError ? args.err.code : 'AMBIGUOUS_WRITE',
    personId: person.id,
    approvalId: approval.id,
    ...(campaignId ? { campaignId } : {}),
    detail: 'the adapter threw after the approval was consumed',
  });
}

export async function prepareConnectionRequest(deps: Deps, input: { personId: string; campaignId?: string; note?: string }) {
  const person = deps.store.getPerson(input.personId);
  if (person.relationship === 'connected' || deps.store.inviteStateFor(person.id) === 'accepted') {
    throw new AppError('ALREADY_CONNECTED', 'this person is already a 1st-degree connection', 'Send a message instead of a connection request.');
  }
  if (person.relationship === 'pending' || deps.store.inviteStateFor(person.id) === 'pending') {
    throw new AppError('ALREADY_PENDING', 'a connection request is already pending with this person', 'Wait for them to accept; check with check_accepted_connections.');
  }
  const settings = deps.store.getSettings();
  assertNoteValid(input.note, settings);
  assertPacing('invite', deps.store, settings, deps.now());
  const preview = `Connect with ${person.name}${input.note ? `\n\nNote: ${input.note}` : ''}`;
  const approval = prepareApproval(deps.store, {
    kind: 'invite',
    payload: {
      personId: person.id,
      profileSlug: person.profileSlug,
      ...(input.campaignId ? { campaignId: input.campaignId } : {}),
      ...(input.note ? { note: input.note } : {}),
    },
    preview,
  }, deps.now());
  deps.store.appendInteraction({ type: 'invite_prepared', personId: person.id, approvalId: approval.id, ...(input.campaignId ? { campaignId: input.campaignId } : {}) });
  return {
    approvalId: approval.id,
    preview,
    charCount: [...(input.note ?? '')].length,
    expiresAt: approval.expiresAt,
  };
}

export async function sendConnectionRequest(deps: Deps, input: { approvalId: string }) {
  const approval = deps.store.getApproval(input.approvalId);
  if (approval.usedAt) {
    throw new AppError('APPROVAL_USED', `Approval ${approval.id} was already used at ${approval.usedAt}.`, 'Nothing was sent again. Prepare a new approval if you intend another action.', { approvalId: approval.id });
  }
  if (approval.kind !== 'invite') throw new AppError('INVALID_INPUT', 'this approval is not a connection request', 'Use send_message for message approvals.');
  const person = deps.store.getPerson(approval.payload.personId);
  if (person.relationship === 'connected') throw new AppError('ALREADY_CONNECTED', 'this person is already connected', 'No request was sent.');
  if (person.relationship === 'pending') throw new AppError('ALREADY_PENDING', 'a request is already pending', 'No request was sent.');
  assertPacing('invite', deps.store, deps.store.getSettings(), deps.now());
  await awaitDelay(deps.store.getSettings(), deps.sleep, deps.random);
  consumeApproval(deps.store, input.approvalId, deps.now());
  let outcome;
  try {
    outcome = await deps.browser.sendInvite(approval.payload.profileSlug, approval.payload.note);
  } catch (err) {
    if (isKnownNotSent(err)) throw err;
    recordUnconfirmedWrite(deps, { tool: 'send_connection_request', interaction: 'invite_sent', person, approval, err, ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}) });
    throw new AppError('AMBIGUOUS_WRITE', 'the connection request could not be confirmed', 'Check LinkedIn manually, then run check_accepted_connections. Do not retry this approval.', { personId: person.id, cause: err instanceof AppError ? err.code : 'unknown' });
  }
  if (outcome.status === 'ambiguous') {
    if (approval.payload.campaignId) deps.store.updateTargetStatus(approval.payload.campaignId, person.id, 'unknown');
    deps.store.appendInteraction({ type: 'invite_sent', personId: person.id, approvalId: approval.id, outcome: 'error', error: 'ambiguous' });
    appendActionLog(actionLogPath(deps.config), {
      at: deps.now().toISOString(), tool: 'send_connection_request', outcome: 'error', code: 'AMBIGUOUS_WRITE',
      personId: person.id, approvalId: approval.id,
      ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}), detail: 'ambiguous',
    });
    throw new AppError('AMBIGUOUS_WRITE', 'the connection request may or may not have been sent', 'Check LinkedIn manually, then run check_accepted_connections. Do not retry this approval.', { personId: person.id });
  }
  if (outcome.status === 'already_connected') deps.store.setPersonRelationship(person.id, 'connected', 1);
  if (outcome.status === 'already_pending') deps.store.setPersonRelationship(person.id, 'pending');
  if (outcome.status === 'sent') {
    deps.store.appendInteraction({ type: 'invite_sent', personId: person.id, approvalId: approval.id, ...(approval.payload.note ? { text: approval.payload.note } : {}), ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}) });
    deps.store.setPersonRelationship(person.id, 'pending');
    if (approval.payload.campaignId) deps.store.updateTargetStatus(approval.payload.campaignId, person.id, 'requested');
  }
  appendActionLog(actionLogPath(deps.config), {
    at: deps.now().toISOString(), tool: 'send_connection_request', outcome: 'ok',
    personId: person.id, approvalId: approval.id,
    ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}), detail: outcome.status,
  });
  return { status: outcome.status, person: deps.store.getPerson(person.id) };
}

export async function prepareMessage(deps: Deps, input: { personId: string; campaignId?: string; text: string; variantId?: string }) {
  const person = deps.store.getPerson(input.personId);
  if (person.relationship !== 'connected' && deps.store.inviteStateFor(person.id) !== 'accepted') {
    throw new AppError('NOT_CONNECTED', 'this person is not a 1st-degree connection', 'Send a connection request first, then wait for acceptance.');
  }
  const settings = deps.store.getSettings();
  assertMessageValid({
    text: input.text,
    personId: person.id,
    settings,
    priorMessages: deps.store.messagesTo(person.id).map((interaction) => interaction.text ?? ''),
  });
  assertPacing('message', deps.store, settings, deps.now());
  const variant = input.variantId
    ? deps.store.listVariants().find((candidate) => candidate.id === input.variantId)
    : undefined;
  if (input.variantId && !variant) throw new AppError('NOT_FOUND', `No variant with id ${input.variantId}`, 'Call list_variants for valid ids.');
  const approval = prepareApproval(deps.store, {
    kind: 'message',
    payload: {
      personId: person.id,
      profileSlug: person.profileSlug,
      text: input.text,
      ...(input.campaignId ? { campaignId: input.campaignId } : {}),
    },
    preview: `Message ${person.name} (${[...input.text].length} chars):\n\n${input.text}`,
  }, deps.now());
  deps.store.appendInteraction({
    type: 'message_prepared', personId: person.id, approvalId: approval.id,
    ...(input.campaignId ? { campaignId: input.campaignId } : {}),
    ...(variant ? { variant: variant.id } : {}),
  });
  return {
    approvalId: approval.id,
    preview: approval.preview,
    charCount: [...input.text].length,
    expiresAt: approval.expiresAt,
    variantId: variant?.id,
  };
}

export async function sendMessage(deps: Deps, input: { approvalId: string }) {
  const approval = deps.store.getApproval(input.approvalId);
  if (approval.usedAt) {
    throw new AppError('APPROVAL_USED', `Approval ${approval.id} was already used at ${approval.usedAt}.`, 'Nothing was sent again. Prepare a new approval if you intend another action.', { approvalId: approval.id });
  }
  if (approval.kind !== 'message' || !approval.payload.text) {
    throw new AppError('INVALID_INPUT', 'this approval is not a message', 'Use send_connection_request for invitation approvals.');
  }
  const person = deps.store.getPerson(approval.payload.personId);
  if (person.relationship !== 'connected' && deps.store.inviteStateFor(person.id) !== 'accepted') {
    throw new AppError('NOT_CONNECTED', 'this person is no longer a confirmed connection', 'Nothing was sent. Re-run check_accepted_connections before drafting.');
  }
  assertMessageValid({
    text: approval.payload.text,
    personId: person.id,
    settings: deps.store.getSettings(),
    priorMessages: deps.store.messagesTo(person.id).map((interaction) => interaction.text ?? ''),
  });
  assertPacing('message', deps.store, deps.store.getSettings(), deps.now());
  await awaitDelay(deps.store.getSettings(), deps.sleep, deps.random);
  consumeApproval(deps.store, input.approvalId, deps.now());
  const prepared = deps.store.listInteractions({ personId: person.id, type: 'message_prepared' })
    .find((interaction) => interaction.approvalId === approval.id);
  let outcome;
  try {
    outcome = await deps.browser.sendMessage(approval.payload.profileSlug, approval.payload.text);
  } catch (err) {
    if (isKnownNotSent(err)) throw err;
    recordUnconfirmedWrite(deps, { tool: 'send_message', interaction: 'message_sent', person, approval, err, text: approval.payload.text, ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}) });
    throw new AppError('AMBIGUOUS_WRITE', 'the message could not be confirmed', 'Check the LinkedIn thread manually, then run check_accepted_connections. Do not retry this approval.', { personId: person.id, cause: err instanceof AppError ? err.code : 'unknown' });
  }
  if (outcome.status === 'ambiguous') {
    if (approval.payload.campaignId) deps.store.updateTargetStatus(approval.payload.campaignId, person.id, 'unknown');
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, approvalId: approval.id, text: approval.payload.text, outcome: 'error', error: 'ambiguous' });
    appendActionLog(actionLogPath(deps.config), {
      at: deps.now().toISOString(), tool: 'send_message', outcome: 'error', code: 'AMBIGUOUS_WRITE',
      personId: person.id, approvalId: approval.id,
      ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}), detail: 'ambiguous',
    });
    throw new AppError('AMBIGUOUS_WRITE', 'the message may or may not have been sent', 'Check the LinkedIn thread manually, then run check_accepted_connections. Do not retry this approval.', { personId: person.id });
  }
  deps.store.appendInteraction({
    type: 'message_sent', personId: person.id, approvalId: approval.id, text: approval.payload.text,
    ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}),
    ...(prepared?.variant ? { variant: prepared.variant } : {}),
  });
  if (approval.payload.campaignId) deps.store.updateTargetStatus(approval.payload.campaignId, person.id, 'messaged', prepared?.variant);
  appendActionLog(actionLogPath(deps.config), {
    at: deps.now().toISOString(), tool: 'send_message', outcome: 'ok',
    personId: person.id, approvalId: approval.id,
    ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}), detail: outcome.status,
  });
  return { status: outcome.status, person: deps.store.getPerson(person.id) };
}

export function registerActionTools(server: McpServer, deps: Deps): void {
  registerTool(server, deps, 'prepare_connection_request', 'Validate and preview a connection request. Nothing is sent.', z.object({
    personId: z.string(), campaignId: z.string().optional(), note: z.string().optional(),
  }), prepareConnectionRequest);
  registerTool(server, deps, 'send_connection_request', 'Send the prepared connection request. Requires its approval id.', z.object({
    approvalId: z.string(),
  }), sendConnectionRequest);
  registerTool(server, deps, 'prepare_message', 'Validate and preview a message. Nothing is sent.', z.object({
    personId: z.string(), campaignId: z.string().optional(), text: z.string(), variantId: z.string().optional(),
  }), prepareMessage);
  registerTool(server, deps, 'send_message', 'Send the prepared message. Requires its approval id.', z.object({
    approvalId: z.string(),
  }), sendMessage);
}
```

- [ ] **Step 10: Run the action tests and typecheck**

Run: `npx vitest run tests/tools && npm run typecheck`
Expected: PASS (all tool tests), typecheck clean.

- [ ] **Step 11: Commit**

```bash
git add src/tools tests/tools
git commit -m "feat: add campaign, discovery, context, and prepared-action MCP tools"
```

---

### Task 8: Variants, replies, statistics, and settings tools

**Files:**
- Create: `src/tools/stats.ts`
- Test: `tests/tools/stats.test.ts`

**Interfaces:**
- Consumes: `Deps`, `Store`, `Variant`, `Settings`.
- Produces: `saveVariant`, `listVariants`, `logReply`, `getOutreachStats`, `getSettings`, `updateSettings`, `registerStatsTools(server, deps)`.

- [ ] **Step 1: Write the failing tests**

`tests/tools/stats.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { getOutreachStats, logReply, saveVariant, updateSettings } from '../../src/tools/stats.js';

let dir: string;
let deps: Deps;
let clock: Date;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  clock = new Date('2026-10-19T12:00:00Z');
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
  deps = {
    store, browser: {} as never, config: {} as never,
    now: () => clock, sleep: async () => undefined, random: () => 0.5,
  };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function seed() {
  const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
  const people = ['a', 'b', 'c'].map((slug) => deps.store.upsertPerson({
    profileSlug: slug, name: slug, headline: 'Staff Engineer at Acme', company: 'Acme',
    profileUrl: `https://www.linkedin.com/in/${slug}/`, degree: 2,
  }));
  for (const person of people) deps.store.upsertTarget(campaign.id, person.id, 50, {
    functionRelevance: 40, persona: 18, personaKind: 'peer', degreeBonus: 8, mutualBonus: 0, unknownTitlePenalty: 0, total: 66,
  });
  return { campaign, people };
}

describe('variants', () => {
  it('saves and lists variants', async () => {
    const variant = await saveVariant(deps, { name: 'advice-first', stage: 'first_message', template: 'Hi {{first_name}}' });
    expect(variant.id.startsWith('var_')).toBe(true);
    expect(deps.store.listVariants()).toHaveLength(1);
  });
});

describe('logReply', () => {
  it('marks the target replied and records a summary', async () => {
    const { campaign, people } = seed();
    const person = people[0]!;
    const reply = await logReply(deps, { personId: person.id, campaignId: campaign.id, summary: 'happy to chat', sentiment: 'positive' });
    expect(reply.target?.status).toBe('replied');
    expect(deps.store.lastInteractionFor(person.id)?.type).toBe('reply_logged');
  });
});

describe('getOutreachStats', () => {
  it('computes per-variant reply rates and per-day totals', async () => {
    const { campaign, people } = seed();
    const variant = deps.store.saveVariant({ name: 'advice-first', stage: 'first_message', template: 't' });
    for (const [index, person] of people.entries()) {
      deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, variant: variant.id, text: `msg ${index}` });
    }
    deps.store.appendInteraction({ type: 'reply_logged', personId: people[0]!.id, campaignId: campaign.id });
    const byVariant = await getOutreachStats(deps, { campaignId: campaign.id, groupBy: 'variant' });
    expect(byVariant.groups).toEqual([expect.objectContaining({ key: variant.id, sent: 3, replied: 1, replyRate: 33 })]);
    const byDay = await getOutreachStats(deps, { campaignId: campaign.id, groupBy: 'day' });
    expect(byDay.groups[0]).toMatchObject({ key: '2026-10-19', sent: 3 });
  });

  it('reports zeros rather than NaN for an empty campaign', async () => {
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'x' });
    const stats = await getOutreachStats(deps, { campaignId: campaign.id, groupBy: 'variant' });
    expect(stats.groups).toEqual([]);
    expect(Number.isNaN(stats.totals.replyRate)).toBe(false);
  });
});

describe('settings', () => {
  it('updates caps and rejects impossible delays', async () => {
    const updated = await updateSettings(deps, { invitesPerDay: 4 });
    expect(updated.invitesPerDay).toBe(4);
    await expect(updateSettings(deps, { minDelayMs: 9000, maxDelayMs: 1000 })).rejects.toThrow(/minDelayMs/);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run tests/tools/stats.test.ts`
Expected: FAIL — cannot resolve `../../src/tools/stats.js`.

- [ ] **Step 3: Implement `src/tools/stats.ts`**

```ts
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { AppError } from '../errors.js';

export async function saveVariant(deps: Deps, input: { id?: string; name: string; stage: 'connection_note' | 'first_message' | 'follow_up'; template: string }) {
  return deps.store.saveVariant(input);
}

export async function listVariants(deps: Deps, _input: Record<string, never>) {
  return deps.store.listVariants();
}

export async function logReply(deps: Deps, input: { personId: string; campaignId?: string; summary?: string; sentiment?: 'positive' | 'neutral' | 'negative' }) {
  const person = deps.store.getPerson(input.personId);
  const campaign = input.campaignId ? deps.store.getCampaign(input.campaignId) : undefined;
  deps.store.appendInteraction({
    type: 'reply_logged', personId: person.id,
    ...(campaign ? { campaignId: campaign.id } : {}),
    ...(input.summary ? { text: input.summary } : {}),
  });
  const target = campaign ? deps.store.getTarget(campaign.id, person.id) : undefined;
  if (campaign && target) deps.store.updateTargetStatus(campaign.id, person.id, 'replied');
  return { person: deps.store.getPerson(person.id), target: campaign && target ? deps.store.getTarget(campaign.id, person.id) : null, sentiment: input.sentiment ?? null };
}

interface Group { key: string; sent: number; accepted: number; replied: number; acceptRate: number; replyRate: number }

export async function getOutreachStats(deps: Deps, input: { campaignId?: string; groupBy: 'variant' | 'company' | 'day' }) {
  const interactions = deps.store.listInteractions(input.campaignId ? { campaignId: input.campaignId } : {});
  const campaigns = new Map(deps.store.listCampaigns().map((campaign) => [campaign.id, campaign]));
  const sentEvents = interactions.filter((interaction) => interaction.type === 'invite_sent' || interaction.type === 'message_sent');
  const groups = new Map<string, Group>();

  const keyFor = (interaction: typeof sentEvents[number]): string => {
    if (input.groupBy === 'day') return interaction.at.slice(0, 10);
    if (input.groupBy === 'company') return (interaction.campaignId ? campaigns.get(interaction.campaignId)?.company : undefined) ?? 'unassigned';
    return interaction.variant ?? 'none';
  };

  for (const event of sentEvents) {
    const key = keyFor(event);
    const group = groups.get(key) ?? { key, sent: 0, accepted: 0, replied: 0, acceptRate: 0, replyRate: 0 };
    group.sent += 1;
    const later = interactions.filter((candidate) =>
      candidate.personId === event.personId && candidate.at >= event.at &&
      (candidate.type === 'accept_detected' || candidate.type === 'reply_logged'));
    if (later.some((candidate) => candidate.type === 'accept_detected')) group.accepted += 1;
    if (later.some((candidate) => candidate.type === 'reply_logged')) group.replied += 1;
    groups.set(key, group);
  }

  const withRates = [...groups.values()].map((group) => ({
    ...group,
    acceptRate: group.sent === 0 ? 0 : Math.round((group.accepted / group.sent) * 100),
    replyRate: group.sent === 0 ? 0 : Math.round((group.replied / group.sent) * 100),
  })).sort((a, b) => b.sent - a.sent);

  const totals = withRates.reduce(
    (acc, group) => ({ sent: acc.sent + group.sent, accepted: acc.accepted + group.accepted, replied: acc.replied + group.replied }),
    { sent: 0, accepted: 0, replied: 0 },
  );
  return {
    groupBy: input.groupBy,
    groups: withRates,
    totals: {
      ...totals,
      acceptRate: totals.sent === 0 ? 0 : Math.round((totals.accepted / totals.sent) * 100),
      replyRate: totals.sent === 0 ? 0 : Math.round((totals.replied / totals.sent) * 100),
    },
  };
}

export async function getSettings(deps: Deps, _input: Record<string, never>) {
  return deps.store.getSettings();
}

export async function updateSettings(deps: Deps, input: Partial<{ invitesPerDay: number; invitesPerWeek: number; messagesPerDay: number; minDelayMs: number; maxDelayMs: number; noteMaxChars: number; messageMaxChars: number }>) {
  if (Object.keys(input).length === 0) throw new AppError('INVALID_INPUT', 'no settings were provided', 'Pass at least one setting to update.');
  return deps.store.updateSettings(input);
}

export function registerStatsTools(server: McpServer, deps: Deps): void {
  registerTool(server, deps, 'save_variant', 'Create or update a message variant for A/B testing.', z.object({
    id: z.string().optional(), name: z.string().min(1),
    stage: z.enum(['connection_note', 'first_message', 'follow_up']), template: z.string(),
  }), saveVariant);
  registerTool(server, deps, 'list_variants', 'List saved message variants.', z.object({}), listVariants);
  registerTool(server, deps, 'log_reply', 'Record that a person replied, with an optional summary.', z.object({
    personId: z.string(), campaignId: z.string().optional(), summary: z.string().optional(),
    sentiment: z.enum(['positive', 'neutral', 'negative']).optional(),
  }), logReply);
  registerTool(server, deps, 'get_outreach_stats', 'Accept and reply rates grouped by variant, company, or day.', z.object({
    campaignId: z.string().optional(), groupBy: z.enum(['variant', 'company', 'day']),
  }), getOutreachStats);
  registerTool(server, deps, 'get_settings', 'Read pacing caps and character limits.', z.object({}), getSettings);
  registerTool(server, deps, 'update_settings', 'Update pacing caps and character limits.', z.object({
    invitesPerDay: z.number().int().min(0).optional(), invitesPerWeek: z.number().int().min(0).optional(),
    messagesPerDay: z.number().int().min(0).optional(), minDelayMs: z.number().int().min(0).optional(),
    maxDelayMs: z.number().int().min(0).optional(), noteMaxChars: z.number().int().min(1).optional(),
    messageMaxChars: z.number().int().min(1).optional(),
  }), updateSettings);
}
```

- [ ] **Step 4: Run the tests and typecheck**

Run: `npx vitest run tests/tools && npm run typecheck`
Expected: PASS (all tool tests), typecheck clean.

- [ ] **Step 5: Commit**

```bash
git add src/tools/stats.ts tests/tools/stats.test.ts
git commit -m "feat: add variant, reply, statistics, and settings MCP tools"
```

---

### Task 9: Smoke script, README, and manual end-to-end check

**Files:**
- Create: `scripts/smoke.ts`, `README.md`
- Test: none (manual, gated behind an env var)

**Interfaces:**
- Consumes: everything above.
- Produces: `npm run smoke -- --company "Acme"`, and documentation a new user can follow to install, log in, connect a client, and run one campaign.

- [ ] **Step 1: Write `scripts/smoke.ts`** (read-only; never sends)

```ts
import { loadConfig } from '../src/config.js';
import { buildDeps, closeDeps } from '../src/deps.js';
import { rankPerson } from '../src/domain/ranking.js';

async function main(): Promise<void> {
  if (process.env.LINKEDIN_SMOKE !== '1') {
    console.error('Refusing to touch LinkedIn without LINKEDIN_SMOKE=1. This script is read-only.');
    process.exitCode = 1;
    return;
  }
  const flagIndex = process.argv.indexOf('--company');
  const company = flagIndex === -1 ? undefined : process.argv[flagIndex + 1];
  if (!company || company.startsWith('--')) {
    console.error('usage: LINKEDIN_SMOKE=1 npm run smoke -- --company "Acme"');
    process.exitCode = 1;
    return;
  }
  const deps = await buildDeps(loadConfig());
  try {
    await deps.browser.ensure();
    const people = await deps.browser.searchPeople({ company, limit: 5 });
    console.log(`${people.length} people found at ${company}:`);
    for (const person of people) {
      const score = rankPerson({ headline: person.headline, roleTitle: 'Engineer', degree: person.degree });
      console.log(`- ${person.name} | ${person.headline} | degree ${person.degree ?? '?'} | score ${score.total}`);
    }
    console.log('Read-only smoke run complete. Nothing was sent.');
  } finally {
    await closeDeps(deps);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
```

- [ ] **Step 2: Write `README.md`**

````markdown
# LinkedIn Outreach MCP

A local MCP server for job-hunting outreach on your own LinkedIn account. It finds
people at a target company, ranks them, prepares connection requests, and — after
someone accepts — hands your AI client the job context it needs to draft a specific
first message.

Nothing is sent without a prepared approval id. Nothing runs in the background.

## Requirements

- Node >= 22
- A LinkedIn account you are willing to use for this (automation is against
  LinkedIn's User Agreement; low volume and human approval reduce, but do not
  remove, the risk of restriction)

## Setup

```bash
npm install
npx playwright install chromium
npm run login        # sign in once in the window that opens
npm test             # unit tests, no network
```

The session lives in `~/.local/share/linkedin-mcp/profile/` (override with
`LINKEDIN_MCP_DATA_DIR`). `state.json`, screenshots, and logs live beside it.

## Connect your MCP client

Claude Desktop / Claude Code style config:

```json
{
  "mcpServers": {
    "linkedin-outreach": {
      "command": "npx",
      "args": ["tsx", "/absolute/path/to/linkedin-mcp/src/index.ts"],
      "env": {}
    }
  }
}
```

Or build once and point at `dist/index.js` with `node`.

## Typical session

1. "I applied to Staff Engineer at Acme. Here is the job description: ..."
   → `create_campaign`
2. "Find people there and rank them." → `search_people`
3. "Connect with Dana and Sam, mention the platform team." → two
   `prepare_connection_request` previews, then `send_connection_request` after you
   approve each one
4. Later: "Check if anybody accepted." → `check_accepted_connections`
5. "Draft an advice-first message for Dana." → `get_outreach_context`, then
   `prepare_message`, then `send_message` after approval

## Commands

| command | purpose |
|---|---|
| `npm run login` | one-time interactive sign-in; refreshes an expired session |
| `npm run mcp` | run the server over stdio (what the client launches) |
| `npm test` | unit and fixture tests, no network |
| `npm run typecheck` | strict TypeScript check |
| `LINKEDIN_SMOKE=1 npm run smoke -- --company "Acme"` | read-only live search, never sends |
| `npm run smoke` | refuses to run without the `LINKEDIN_SMOKE=1` env var by design |

## Safety model

- Reads are free to call. Writes require an approval id that expires in 15 minutes
  and can be used once.
- Pacing caps default to 10 invites/day, 40/week, 25 messages/day with 3–9s jitter.
- An ambiguous send marks the target `unknown` and is never retried automatically —
  check LinkedIn manually.
- Everything is stored locally. Nothing is sent anywhere except LinkedIn.
````

- [ ] **Step 3: Run the full suite and typecheck**

Run: `npm test && npm run typecheck`
Expected: PASS, clean.

- [ ] **Step 4: Manual end-to-end check (requires a real account)**

Do this once, in order, and stop at the first failure:

1. `npm run login` — complete sign-in; the command prints "Session stored."
2. `npm run mcp` in one terminal; it must not crash before the client connects.
3. In the client, call `auth_status` → `{ok: true}`.
4. Create a campaign with a real JD.
5. `search_people` → ranked people with score breakdowns.
6. `prepare_connection_request` → preview, char count, expiry. Do **not** send yet.
7. `send_connection_request` with that id → status `sent`; confirm on LinkedIn.
8. Call `send_connection_request` again with the same id → `APPROVAL_USED`.
9. `check_accepted_connections` → returns `stillPending` for that person.
10. `get_outreach_context` → includes the stored JD and prior note.
11. Set `invitesPerDay` to 0 via `update_settings`, then `prepare_connection_request`
    → `RATE_LIMITED`; then set it back to `10`.
12. Confirm `state.json` is mode `0600`, `logs/actions.jsonl` has one line for the send with
    `outcome: "ok"` (and one with `code: "AMBIGUOUS_WRITE"` if any step failed that way), and
    `screenshots/` only contains entries if a step actually failed.

- [ ] **Step 5: Commit**

```bash
git add scripts/smoke.ts README.md
git commit -m "docs: add read-only smoke script and setup documentation"
```

---

## Plan Complete

`npm test` covers the core and the tool surface; the manual checklist covers the only
part that cannot be tested without a live account. Execution order: core plan first,
then this one.
