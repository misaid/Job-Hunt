import { chromium, type BrowserContext, type Page } from 'playwright';
import { AppError } from '../../src/errors.js';
import type { SessionInfo } from '../../src/types.js';
import { LINKEDIN } from '../../src/browser/linkedin.js';
import { errorText, sleep } from '../../src/util.js';

/**
 * Dev-only Playwright session for scripts that capture real LinkedIn pages (scripts/capture-fixture.ts).
 * The service itself never launches a browser; it drives the user's own Chrome through the extension bridge.
 */

const MAX_AGE_MS = 5 * 60 * 1000;
const SIGN_IN_POLL_MS = 2_000;

const SIGN_IN_HINT = 'run the script again with --headed, sign in to LinkedIn in the window that opens, and wait for "Session stored."';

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
      args: headless ? ['--headless', '--disable-gpu', '--no-sandbox'] : ['--disable-gpu'],
      viewport: { width: 1280, height: 900 },
      locale: 'en-US',
      timeout: 30_000,
    });
    const page = context.pages()[0] ?? (await context.newPage());
    return { context, page, close: () => context.close() };
  } catch (err) {
    const message = errorText(err);
    throw new AppError(
      'SESSION_EXPIRED',
      `Could not open the browser profile: ${message}`,
      'Close any other browser using this profile and retry. If the profile is corrupt, move it aside and sign in again with --headed. If Chromium is missing, run `npx playwright install chromium`.',
    );
  }
}

export function hasSessionCookie(cookies: Array<{ name: string; value: string }>): boolean {
  const session = cookies.find((cookie) => cookie.name === 'li_at');
  return Boolean(session && session.value.length >= 100);
}

/** Opens the LinkedIn login page and waits until the profile holds a session cookie, or the timeout passes. */
export async function waitForSignIn(handle: SessionHandle, timeoutMs: number): Promise<void> {
  await handle.page.goto(LINKEDIN.login, { waitUntil: 'domcontentloaded' });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const cookies = await handle.context.cookies(LINKEDIN.base);
    if (hasSessionCookie(cookies.map(({ name, value }) => ({ name, value })))) return;
    await sleep(SIGN_IN_POLL_MS);
  }
  throw new Error('Timed out waiting for a LinkedIn sign-in. Run the script again with --headed and complete the sign-in.');
}

async function readSessionInfo(handle: SessionHandle): Promise<SessionInfo> {
  const cookies = await handle.context.cookies(LINKEDIN.base);
  if (!hasSessionCookie(cookies.map(({ name, value }) => ({ name, value })))) {
    throw new AppError(
      'SESSION_EXPIRED',
      'LinkedIn session cookie is missing; no session cookie was found in the browser profile.',
      `To sign in, ${SIGN_IN_HINT}`,
    );
  }
  await handle.page.goto(LINKEDIN.feed, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  if (handle.page.url().includes('/login') || handle.page.url().includes('/authwall')) {
    throw new AppError(
      'SESSION_EXPIRED',
      'LinkedIn redirected to the login wall.',
      `To refresh the session, ${SIGN_IN_HINT}`,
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
