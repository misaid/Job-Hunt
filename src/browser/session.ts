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
      args: headless ? ['--headless', '--disable-gpu', '--no-sandbox'] : ['--disable-gpu'],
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
