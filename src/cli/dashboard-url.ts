import fs from 'node:fs';
import { loadConfig } from '../config.js';
import { DEFAULT_DASHBOARD_PORT, resolveDashboardPort } from '../dashboard/port.js';
import { dashboardTokenPath } from '../dashboard/token.js';
import type { CliIo } from './io.js';

const OPENER_WAIT_MS = 2000;

/** The dashboard URL with its access token, or null when the service has not created a token yet. */
export function dashboardUrl(dataDir: string, port: number = DEFAULT_DASHBOARD_PORT): string | null {
  let token: string;
  try {
    token = fs.readFileSync(dashboardTokenPath(dataDir), 'utf8').trim();
  } catch {
    return null;
  }
  if (token.length === 0) return null;
  return `http://127.0.0.1:${port}/?t=${encodeURIComponent(token)}`;
}

export async function openCommand(_args: string[], io: CliIo): Promise<number> {
  const url = dashboardUrl(loadConfig(io.env).dataDir, resolveDashboardPort(io.env));
  if (url === null) {
    io.err('No dashboard token yet. Start the service first with `jobhunt service start` (or `jobhunt service install`), then run `jobhunt open` again.');
    return 1;
  }
  io.out(url);
  const opener = io.platform === 'darwin' ? 'open' : io.platform === 'linux' ? 'xdg-open' : null;
  if (opener !== null) {
    // run() resolves when the child's stdio closes, which a freshly launched browser can hold open;
    // wait briefly for a quick failure, then move on. The URL is already printed.
    const launched = Promise.resolve().then(() => io.run(opener, [url])).then(() => undefined, () => undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, OPENER_WAIT_MS);
      timer.unref?.();
    });
    await Promise.race([launched, timeout]);
    clearTimeout(timer);
  }
  return 0;
}
