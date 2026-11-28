import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { MutableDeps } from '../deps.js';
import { buildServer } from '../mcp/build-server.js';
import { appendAudit } from './audit.js';
import { clientsPath, identifyClient } from './clients.js';
import { attachExtensionRoute, createExtensionBridge, type ExtensionBridge } from './extension-route.js';

const MAX_BODY_BYTES = 1024 * 1024;
const LOOPBACK_PEERS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export interface McpHttpServerOptions {
  deps: MutableDeps;
  port: number;
  allowedHosts: string[];
  allowedTailscaleLogins?: string[];
  /** Pre-created so activation can use the same bridge before this server starts. */
  extensionBridge?: ExtensionBridge;
}

/** Strict `Bearer <token>`: exact scheme case, exactly one space, non-empty token without whitespace. */
function bearerToken(header: string | undefined): string | null {
  if (header === undefined) return null;
  const match = /^Bearer ([^\s]+)$/.exec(header);
  return match?.[1] ?? null;
}

function hostAllowed(header: string | undefined, allowed: ReadonlySet<string>): boolean {
  if (!header) return false;
  const host = header.toLowerCase();
  let name: string;
  if (host.startsWith('[')) {
    // Bracketed IPv6: nothing but an optional :port may follow the closing bracket.
    const m = /^(\[[^\]]*\])(?::\d+)?$/.exec(host);
    if (m === null) return false;
    name = m[1] as string;
  } else {
    name = host.replace(/:\d*$/, '');
  }
  return LOOPBACK_HOSTS.has(name) || allowed.has(host) || allowed.has(name);
}

let corruptLogged = false;
/** One stderr line per process when clients.json is unreadable, so a wall of 401s can be diagnosed. */
function noteIfCorrupt(dataDir: string): void {
  if (corruptLogged) return;
  try {
    JSON.parse(fs.readFileSync(clientsPath(dataDir), 'utf8'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
    corruptLogged = true;
    console.error(`clients.json at ${clientsPath(dataDir)} is unreadable or corrupt; every request is refused (401) until it is fixed or moved aside.`);
  }
}

class BodyTooLarge extends Error {}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new BodyTooLarge());
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function reply(res: http.ServerResponse, status: number, message: string, headers: Record<string, string> = {}): void {
  if (res.headersSent) return;
  res.writeHead(status, { 'content-type': 'application/json', connection: 'close', ...headers });
  res.end(JSON.stringify({ error: message }));
}

/** Per-id error flags for a JSON-RPC response (single or batch), plus whether any message was an error or a tool result with isError. */
function responseOutcomes(body: string): { byId: Map<string, boolean>; anyError: boolean } {
  const byId = new Map<string, boolean>();
  let anyError = false;
  try {
    const parsed: unknown = JSON.parse(body);
    for (const m of Array.isArray(parsed) ? parsed : [parsed]) {
      const msg = m as { id?: unknown; error?: unknown; result?: { isError?: unknown } } | null;
      if (!msg) continue;
      const failed = msg.error !== undefined || msg.result?.isError === true;
      if (failed) anyError = true;
      if (msg.id !== undefined) byId.set(JSON.stringify(msg.id), failed);
    }
  } catch {
    // Not JSON (empty 202, or an error page): the status code decides.
  }
  return { byId, anyError };
}

export async function startMcpHttpServer(opts: McpHttpServerOptions): Promise<{ url: string; port: number; extensionBridge: ExtensionBridge; close(): Promise<void> }> {
  const { deps } = opts;
  const dataDir = deps.config.dataDir;
  const allowedHosts = new Set(opts.allowedHosts.map((h) => h.toLowerCase()));
  const logins = new Set((opts.allowedTailscaleLogins ?? []).map((l) => l.toLowerCase()));

  const handler = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    if (!LOOPBACK_PEERS.has(req.socket.remoteAddress ?? '')) return reply(res, 403, 'Forbidden');
    if (!hostAllowed(req.headers.host, allowedHosts)) return reply(res, 403, 'Forbidden host');
    if (logins.size > 0) {
      const login = req.headers['tailscale-user-login'];
      if (typeof login !== 'string' || !logins.has(login.toLowerCase())) return reply(res, 403, 'Forbidden user');
    }
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/mcp') return reply(res, 404, 'Not found');
    if (req.method !== 'POST') return reply(res, 405, 'Method not allowed', { allow: 'POST' });

    const presented = bearerToken(req.headers.authorization);
    const client = presented === null ? null : identifyClient(dataDir, presented);
    if (client === null) {
      if (presented !== null) noteIfCorrupt(dataDir);
      return reply(res, 401, 'Unauthorized', { 'www-authenticate': 'Bearer realm="linkedin-outreach"' });
    }

    // From here on the client is authenticated: every exit path is audited, whatever fails below.
    let items: { method: string; tool?: string; id?: unknown }[] = [{ method: 'invalid' }];
    let batchSeen = false;
    let mcp: ReturnType<typeof buildServer> | null = null;
    let transport: StreamableHTTPServerTransport | null = null;
    const captured: Buffer[] = [];
    const origWrite = res.write.bind(res) as (...a: unknown[]) => boolean;
    const origEnd = res.end.bind(res) as (...a: unknown[]) => http.ServerResponse;
    const keep = (chunk: unknown): void => {
      if (typeof chunk === 'string') captured.push(Buffer.from(chunk));
      else if (chunk instanceof Uint8Array) captured.push(Buffer.from(chunk));
    };
    res.write = ((chunk: unknown, ...rest: unknown[]) => { keep(chunk); return origWrite(chunk, ...rest); }) as typeof res.write;
    res.end = ((chunk?: unknown, ...rest: unknown[]) => { keep(chunk); return origEnd(chunk, ...rest); }) as typeof res.end;
    let closed = false;
    res.on('close', () => {
      if (closed) return;
      closed = true;
      const statusFailed = res.statusCode >= 400;
      const outcomes = responseOutcomes(Buffer.concat(captured).toString('utf8'));
      const at = new Date().toISOString();
      for (const item of items) {
        // A batch element is matched to its response by id; an element with no response of its own (or a single call) falls back to the whole reply.
        const own = batchSeen && item.id !== undefined ? outcomes.byId.get(JSON.stringify(item.id)) : undefined;
        const failed = statusFailed || (own ?? (!batchSeen && outcomes.anyError));
        appendAudit(dataDir, { at, client, method: item.method, ...(item.tool ? { tool: item.tool } : {}), outcome: failed ? 'error' : 'ok' });
      }
      void transport?.close().catch(() => undefined);
      void mcp?.close().catch(() => undefined);
    });

    let raw: string;
    try {
      raw = await readBody(req);
    } catch (err) {
      return reply(res, err instanceof BodyTooLarge ? 413 : 400, err instanceof BodyTooLarge ? 'Payload too large' : 'Bad request');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      batchSeen = Array.isArray(parsed);
      const described = list.map((m) => {
        const msg = m as { id?: unknown; method?: unknown; params?: { name?: unknown } } | null;
        const method = typeof msg?.method === 'string' ? msg.method : 'invalid';
        const tool = method === 'tools/call' && typeof msg?.params?.name === 'string' ? msg.params.name : undefined;
        return { method, ...(tool ? { tool } : {}), ...(msg?.id !== undefined ? { id: msg.id } : {}) };
      });
      if (described.length > 0) items = described;
    } catch {
      parsed = undefined;
    }

    try {
      mcp = buildServer(deps, { client });
      transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      await mcp.connect(transport);
      await transport.handleRequest(req, res, parsed);
    } catch (err) {
      console.error(`mcp request failed: ${err instanceof Error ? err.message : String(err)}`);
      reply(res, 500, 'Internal error');
    }
  };

  const server = http.createServer((req, res) => {
    handler(req, res).catch((err) => {
      console.error(`mcp http handler failed: ${err instanceof Error ? err.message : String(err)}`);
      reply(res, 500, 'Internal error');
    });
  });
  const extensionBridge = attachExtensionRoute(server, dataDir, opts.extensionBridge ?? createExtensionBridge());
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, '127.0.0.1', () => {
      // Startup errors reject above; afterwards a late error must be logged, not swallowed by a stale listener.
      server.removeListener('error', reject);
      resolve();
    });
  });
  server.on('error', (err) => { console.error(`mcp http server error: ${err.message}`); });
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    port,
    extensionBridge,
    close: () => new Promise<void>((resolve) => {
      // Upgraded sockets are not tracked by closeAllConnections; release the
      // bridge first or server.close() can wait forever on an open WebSocket.
      extensionBridge.close();
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  };
}
