import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { AppError } from '../../src/errors.js';
import { definitionsTokensEst, noteUsageClient, registeredToolCount, registerTool, type ToolContent } from '../../src/mcp/register.js';
import { buildServer } from '../../src/mcp/build-server.js';
import { buildStandbyDeps, type Deps } from '../../src/deps.js';
import { loadConfig } from '../../src/config.js';
import * as usageLog from '../../src/usage/log.js';
import { estimateTokens, readUsage, type UsageEvent } from '../../src/usage/log.js';
import { resetUsageSessionsForTests } from '../../src/usage/session.js';

vi.mock('../../src/usage/log.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/usage/log.js')>();
  return { ...actual, pruneUsage: vi.fn(actual.pruneUsage) };
});

type Handler = (input: unknown) => Promise<ToolContent>;
const SINCE = '2000-01-01T00:00:00.000Z';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-hook-'));
  resetUsageSessionsForTests();
  vi.mocked(usageLog.pruneUsage).mockClear();
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function fakeServer(): { server: McpServer; handlers: Map<string, Handler> } {
  const handlers = new Map<string, Handler>();
  const server = {
    registerTool: (name: string, _cfg: unknown, handler: Handler) => {
      handlers.set(name, handler);
      return { remove() {}, enable() {}, disable() {}, enabled: true };
    },
  } as unknown as McpServer;
  return { server, handlers };
}

function depsFor(dataDir: string): Deps {
  return {
    store: {} as never,
    browser: {} as never,
    config: { dataDir } as never,
    now: () => new Date('2026-10-19T12:00:00Z'),
    sleep: async () => undefined,
    random: () => 0.5,
  };
}

describe('registerTool usage hook', () => {
  it('a successful call records mcp_tool with sentTokensEst and returnedTokensEst computed from the sizes', async () => {
    const { server, handlers } = fakeServer();
    registerTool(server, depsFor(dir), 'echo', 'Echo.', z.object({ value: z.string() }), async (_d, input) => ({ echoed: input.value }));
    const input = { value: 'héllo wörld' };
    const result = await handlers.get('echo')!(input);
    const text = result.content[0]!.text;

    const events = readUsage(dir, SINCE);
    expect(events).toHaveLength(1);
    const event = events[0] as Extract<UsageEvent, { kind: 'mcp_tool' }>;
    const argJson = JSON.stringify(input);
    expect(event).toMatchObject({
      kind: 'mcp_tool',
      outcome: 'ok',
      tool: 'echo',
      argBytes: Buffer.byteLength(argJson),
      resultBytes: Buffer.byteLength(text),
      sentTokensEst: estimateTokens(argJson.length),
      returnedTokensEst: estimateTokens(text.length),
      at: '2026-10-19T12:00:00.000Z',
    });
    expect(event.argBytes).toBeGreaterThan(argJson.length); // multi-byte chars: bytes differ from chars
    expect(event.durationMs).toBeGreaterThanOrEqual(0);
    expect(event.errorCode).toBeUndefined();
  });

  it('a failing tool records outcome error and errorCode', async () => {
    const { server, handlers } = fakeServer();
    registerTool(server, depsFor(dir), 'boom', 'Boom.', z.object({}), async () => {
      throw new AppError('NOT_FOUND', 'no such person', 'pick another');
    });
    const result = await handlers.get('boom')!({});
    expect(result.isError).toBe(true);
    const event = readUsage(dir, SINCE)[0] as Extract<UsageEvent, { kind: 'mcp_tool' }>;
    expect(event).toMatchObject({ kind: 'mcp_tool', outcome: 'error', errorCode: 'NOT_FOUND', tool: 'boom' });
  });

  it('a tool whose input and result contain the string SECRET-123 leaves the log without it', async () => {
    const { server, handlers } = fakeServer();
    registerTool(server, depsFor(dir), 'leaky', 'Leaky.', z.object({ note: z.string() }), async (_d, input) => ({ seen: input.note, name: 'SECRET-123' }));
    registerTool(server, depsFor(dir), 'leaky_fail', 'Leaky fail.', z.object({ note: z.string() }), async (_d, input) => {
      throw new AppError('INVALID_INPUT', `bad ${input.note}`, 'SECRET-123 remedy');
    });
    await handlers.get('leaky')!({ note: 'SECRET-123' });
    await handlers.get('leaky_fail')!({ note: 'SECRET-123' });
    const raw = fs.readFileSync(path.join(dir, 'usage.log'), 'utf8');
    expect(raw.trim().split('\n')).toHaveLength(2);
    expect(raw).not.toContain('SECRET-123');
    expect(raw).not.toContain('SECRET');
  });

  it("a failing log write does not change the tool's result", async () => {
    const asFile = path.join(dir, 'not-a-dir');
    fs.writeFileSync(asFile, 'x');
    const { server, handlers } = fakeServer();
    registerTool(server, depsFor(asFile), 'echo', 'Echo.', z.object({ value: z.string() }), async (_d, input) => ({ echoed: input.value }));
    const result = await handlers.get('echo')!({ value: 'hi' });
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0]!.text)).toEqual({ ok: true, data: { echoed: 'hi' } });
  });

  it('a test double without .server still records mcp_tool events', async () => {
    const { server, handlers } = fakeServer();
    expect((server as { server?: unknown }).server).toBeUndefined();
    registerTool(server, depsFor(dir), 'echo', 'Echo.', z.object({}), async () => ({}));
    await handlers.get('echo')!({});
    expect(readUsage(dir, SINCE)).toHaveLength(1);
  });

  it('links a Proxy view and the real server through the public .server, without any private table', async () => {
    const real = { server: {}, registerTool: () => ({ enabled: true }) } as unknown as McpServer;
    const view = new Proxy(real, {}) as McpServer;
    noteUsageClient(real, 'muse', new Set(['hidden']));
    const deps = depsFor(dir);
    registerTool(view, deps, 'shown', 'Shown.', z.object({}), async () => ({}));
    registerTool(view, deps, 'hidden', 'Hidden.', z.object({}), async () => ({}));
    expect(registeredToolCount(real)).toBe(1);
    expect(definitionsTokensEst(real)).toBeGreaterThan(0);
    const handlers = new Map<string, Handler>();
    const capture = { server: real.server, registerTool: (n: string, _c: unknown, h: Handler) => { handlers.set(n, h); return {}; } } as unknown as McpServer;
    noteUsageClient(capture, 'muse');
    registerTool(capture, deps, 'shown', 'Shown.', z.object({}), async () => ({}));
    await handlers.get('shown')!({});
    expect(readUsage(dir, SINCE)[0]).toMatchObject({ kind: 'mcp_tool', client: 'muse' });
  });

  it('works when deps carry no config at all', async () => {
    const { server, handlers } = fakeServer();
    const deps = { ...depsFor(dir), config: undefined } as unknown as Deps;
    registerTool(server, deps, 'echo', 'Echo.', z.object({}), async () => ({ ok: 1 }));
    const result = await handlers.get('echo')!({});
    expect(JSON.parse(result.content[0]!.text)).toEqual({ ok: true, data: { ok: 1 } });
  });

  it('definitionsTokensEst grows with each registered tool', () => {
    const { server } = fakeServer();
    const deps = depsFor(dir);
    expect(definitionsTokensEst(server)).toBe(0);
    registerTool(server, deps, 'one', 'The first tool.', z.object({ a: z.string() }), async () => ({}));
    const one = definitionsTokensEst(server);
    expect(one).toBeGreaterThan(0);
    registerTool(server, deps, 'two', 'The second tool, with a longer description.', z.object({ b: z.number(), c: z.string().optional() }), async () => ({}));
    expect(definitionsTokensEst(server)).toBeGreaterThan(one);
  });
});

describe('buildServer usage recording', () => {
  function realDeps(): Deps {
    return buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir } as NodeJS.ProcessEnv));
  }
  const sessions = (): Extract<UsageEvent, { kind: 'session' }>[] =>
    readUsage(dir, SINCE).filter((e): e is Extract<UsageEvent, { kind: 'session' }> => e.kind === 'session');

  it('records one session event with a positive definitions estimate for a real server', () => {
    const deps = realDeps();
    const server = buildServer(deps);
    const [session, ...rest] = sessions();
    expect(rest).toHaveLength(0);
    expect(session!.toolCount).toBeGreaterThan(10);
    expect(session!.definitionsTokensEst).toBeGreaterThan(0);
    expect(session!.client).toBeUndefined();
    expect(definitionsTokensEst(server)).toBe(session!.definitionsTokensEst);
    deps.store.close?.();
  });

  it('counts only the tools a denied-tool proxy actually registered, and names the client', () => {
    const deps = realDeps();
    buildServer(deps);
    const muse = buildServer(deps, { client: 'muse' });
    const [full, limited] = sessions();
    expect(limited!.client).toBe('muse');
    expect(limited!.toolCount).toBe(full!.toolCount - 10);
    expect(limited!.definitionsTokensEst).toBeGreaterThan(0);
    expect(limited!.definitionsTokensEst).toBeLessThan(full!.definitionsTokensEst);
    expect(definitionsTokensEst(muse)).toBe(limited!.definitionsTokensEst);
    deps.store.close?.();
  });

  it('building the server 3 times with the same dataDir records one session event and prunes once', () => {
    const deps = realDeps();
    buildServer(deps);
    buildServer(deps);
    buildServer(deps);
    expect(sessions()).toHaveLength(1);
    expect(usageLog.pruneUsage).toHaveBeenCalledTimes(1);
    deps.store.close?.();
  });

  it('a second client records a second session event, still without pruning again', () => {
    const deps = realDeps();
    buildServer(deps);
    buildServer(deps, { client: 'claude' });
    buildServer(deps, { client: 'claude' });
    expect(sessions().map((e) => e.client)).toEqual([undefined, 'claude']);
    expect(usageLog.pruneUsage).toHaveBeenCalledTimes(1);
    deps.store.close?.();
  });

  it('with a denied-tools client the session event is smaller and mcp_tool events carry the client', async () => {
    const deps = realDeps();
    buildServer(deps);
    const server = buildServer(deps, { client: 'muse' });
    const [full, limited] = sessions();
    expect(limited!.client).toBe('muse');
    expect(limited!.toolCount).toBeGreaterThan(0);
    expect(limited!.toolCount).toBeLessThan(full!.toolCount);
    expect(limited!.definitionsTokensEst).toBeGreaterThan(0);
    expect(limited!.definitionsTokensEst).toBeLessThan(full!.definitionsTokensEst);

    const mcp = new Client({ name: 't', version: '0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([mcp.connect(a), server.connect(b)]);
    await mcp.callTool({ name: 'mcp_status', arguments: {} });
    await mcp.close();
    await server.close();
    const calls = readUsage(dir, SINCE).filter((e) => e.kind === 'mcp_tool');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ tool: 'mcp_status', client: 'muse' });
    deps.store.close?.();
  });

  it('does not break when deps carry no config', () => {
    expect(() => buildServer({} as never)).not.toThrow();
  });
});
