import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerHealthTools } from '../../src/tools/health.js';
import type { Deps } from '../../src/deps.js';

function depsWith(overlay: { closed: boolean; complete: boolean; remaining: number; recipients: string[]; drafts: string[] }): Deps {
  return {
    store: {} as never,
    browser: { closeOverlay: async () => overlay } as never,
    media: { capture: async () => undefined },
    config: {} as never,
    now: () => new Date('2026-10-28T12:00:00Z'),
    sleep: async () => undefined,
    random: () => 0.5,
  };
}

async function callCloseOverlay(deps: Deps) {
  const server = new McpServer({ name: 'test-server', version: '0.0.0' });
  registerHealthTools(server, deps);
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  const result = await client.callTool({ name: 'close_overlay', arguments: {} });
  await client.close();
  await server.close();
  return result;
}

describe('close_overlay', () => {
  it('is listed as a tool and returns the overlay state', async () => {
    const result = await callCloseOverlay(depsWith({ closed: true, complete: true, remaining: 0, recipients: [], drafts: [] }));
    expect(result.isError).toBeFalsy();
    const text = (result.content[0] as { type: 'text'; text: string } | undefined)?.text ?? '{}';
    expect(JSON.parse(text)).toEqual({
      ok: true,
      data: { closed: true, complete: true, remaining: 0, recipients: [], drafts: [] },
    });
  });

  it('surfaces a conversation that could not be closed', async () => {
    const result = await callCloseOverlay(depsWith({
      closed: false, complete: true, remaining: 1, recipients: ['Mason Bullock'], drafts: [],
    }));
    const text = (result.content[0] as { type: 'text'; text: string } | undefined)?.text ?? '{}';
    expect(JSON.parse(text).data).toEqual({
      closed: false, complete: true, remaining: 1, recipients: ['Mason Bullock'], drafts: [],
    });
  });
});
