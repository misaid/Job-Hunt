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
