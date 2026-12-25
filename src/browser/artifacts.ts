import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../errors.js';
import { errorText } from '../util.js';

export interface PageLike {
  screenshot(options: { path: string; fullPage: boolean }): Promise<unknown>;
  content(): Promise<string>;
  /** Optional structured page state. Kept separate from the full HTML dump for fast triage. */
  diagnostics?(): Promise<unknown>;
}

export interface CaptureOptions {
  /** Injected clock for deterministic artifact directory names in tests. */
  now?: () => Date;
}

const defaultNow = (): Date => new Date();

export async function captureArtifacts(
  page: PageLike,
  dir: string,
  step: string,
  opts: CaptureOptions = {},
): Promise<string> {
  const stamp = (opts.now ?? defaultNow)().toISOString().replace(/[:.]/g, '-');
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
  if (page.diagnostics !== undefined) {
    try {
      fs.writeFileSync(path.join(target, 'diagnostics.json'), JSON.stringify(await page.diagnostics(), null, 2));
    } catch {
      // Same: diagnostics are best-effort.
    }
  }
  return target;
}

export async function withArtifacts<T>(
  page: PageLike,
  dir: string,
  step: string,
  fn: () => Promise<T>,
  opts: CaptureOptions = {},
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof AppError || (err && typeof err === 'object' && 'code' in err)) throw err;
    const artifactPath = await captureArtifacts(page, dir, step, opts);
    const message = errorText(err);
    throw new AppError(
      'SELECTOR_FAILED',
      `LinkedIn page did not behave as expected during ${step}: ${message}`,
      `Open ${artifactPath} to inspect the screenshot and HTML, then adjust the selector in src/browser/linkedin.ts. Nothing was sent.`,
      { artifactPath, step },
    );
  }
}
