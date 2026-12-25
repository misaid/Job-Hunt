import path from 'node:path';
import { afterEach } from 'vitest';
import { loadConfig, type Config } from '../../src/config.js';
import { startDashboardServer, type DashboardServer } from '../../src/dashboard/server.js';
import type { TempDir } from './temp.js';

export const TOKEN = 'tok';

type ServerOptions = Omit<Parameters<typeof startDashboardServer>[0], 'config' | 'token'> & { config?: Partial<Config> };

/**
 * Returns a function that starts a dashboard on a free port with its data in `tmp`, and closes every server it started after each test.
 * `base` options apply to every start; options passed to a call win over them.
 */
export function useDashboardServer(tmp: TempDir, base: ServerOptions = {}): (opts?: ServerOptions) => Promise<DashboardServer> {
  const running: DashboardServer[] = [];
  afterEach(async () => {
    await Promise.all(running.splice(0).map((s) => s.close()));
  });
  return async (opts = {}) => {
    const { config, ...rest } = { ...base, ...opts };
    const server = await startDashboardServer({
      config: { ...loadConfig({}), dataDir: tmp.dir, jobhuntDir: tmp.dir, profileDir: path.join(tmp.dir, 'profile'), requireHumanizer: false, dbPath: path.join(tmp.dir, 'state.db'), ...config },
      token: TOKEN,
      port: 0,
      ...rest,
    });
    running.push(server);
    return server;
  };
}

export const postJson = (s: DashboardServer, p: string, body: unknown = {}, headers: Record<string, string> = {}): Promise<Response> =>
  fetch(`http://127.0.0.1:${s.port}${p}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${s.port}`, 'x-dashboard-token': TOKEN, ...headers },
    body: JSON.stringify(body),
  });
