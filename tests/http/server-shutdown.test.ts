import { once } from 'node:events';
import { beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { loadConfig } from '../../src/config.js';
import { buildStandbyDeps, type Deps } from '../../src/deps.js';
import { loadOrCreateClientTokens } from '../../src/http/clients.js';
import { startMcpHttpServer } from '../../src/http/server.js';
import { resetRuntimeForTests } from '../../src/runtime/runtime.js';
import { useTempDir } from '../helpers/temp.js';

const tmp = useTempDir();
let deps: Deps;

beforeEach(() => {
  resetRuntimeForTests();
  deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: tmp.dir }));
});

describe('MCP HTTP server shutdown', () => {
  it('closes while an extension WebSocket is connected', async () => {
    const token = loadOrCreateClientTokens(tmp.dir).claude!;
    const server = await startMcpHttpServer({ deps, port: 0, allowedHosts: [] });
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/extension`, ['bearer', token]);
    await once(ws, 'open');

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('server.close hung on the extension socket')), 1_000);
    });
    try {
      await Promise.race([server.close(), timeout]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      ws.terminate();
    }
    expect(ws.readyState).toBeGreaterThanOrEqual(WebSocket.CLOSING);
  });
});
