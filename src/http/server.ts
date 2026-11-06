import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { MutableDeps } from '../deps.js';
import { buildServer } from '../mcp/build-server.js';
import type { RuntimeToolHooks } from '../tools/runtime.js';
import { appendAudit } from './audit.js';
import { clientsPath, identifyClient } from './clients.js';

const MAX_BODY_BYTES = 1024 * 1024;
const LOOPBACK_PEERS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export interface McpHttpServerOptions {
  deps: MutableDeps;
  port: number;
  allowedHosts: string[];
  allowedTailscaleLogins?: string[];
  runtime?: RuntimeToolHooks;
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
  const name = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.replace(/:\d*$/, '');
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

/** True when a JSON-RPC response (single or batch) carries an error or a tool result with isError. */
function responseIsError(body: string): boolean {
  try {
    const parsed: unknown = JSON.parse(body);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    return items.some((m) => {
      const msg = m as { error?: unknown; result?: { isError?: unknown } } | null;
      return !!msg && (msg.error !== undefined || msg.result?.isError === true);
    });
  } catch {
    return false;
  }
}

export async function startMcpHttpServer(opts: McpHttpServerOptions): Promise<{ url: string; port: number; close(): Promise<void> }> {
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

    let raw: string;
    try {
      raw = await readBody(req);
    } catch (err) {
      return reply(res, err instanceof BodyTooLarge ? 413 : 400, err instanceof BodyTooLarge ? 'Payload too large' : 'Bad request');
    }
    let parsed: unknown;
    let method = 'invalid';
    let tool: string | undefined;
    try {
      parsed = JSON.parse(raw);
      const first = (Array.isArray(parsed) ? parsed[0] : parsed) as { method?: unknown; params?: { name?: unknown } } | undefined;
      if (typeof first?.method === 'string') method = first.method;
      if (method === 'tools/call' && typeof first?.params?.name === 'string') tool = first.params.name;
    } catch {
      parsed = undefined;
    }

    // Capture the response body so the audit outcome can reflect a JSON-RPC or tool error.
    const captured: Buffer[] = [];
    const origWrite = res.write.bind(res) as (...a: unknown[]) => boolean;
    const origEnd = res.end.bind(res) as (...a: unknown[]) => http.ServerResponse;
    const keep = (chunk: unknown): void => {
      if (typeof chunk === 'string') captured.push(Buffer.from(chunk));
      else if (chunk instanceof Uint8Array) captured.push(Buffer.from(chunk));
    };
    res.write = ((chunk: unknown, ...rest: unknown[]) => { keep(chunk); return origWrite(chunk, ...rest); }) as typeof res.write;
    res.end = ((chunk?: unknown, ...rest: unknown[]) => { keep(chunk); return origEnd(chunk, ...rest); }) as typeof res.end;

    const mcp = buildServer(deps, { client, runtime: opts.runtime });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    let closed = false;
    res.on('close', () => {
      if (closed) return;
      closed = true;
      const failed = res.statusCode >= 400 || responseIsError(Buffer.concat(captured).toString('utf8'));
      appendAudit(dataDir, { at: new Date().toISOString(), client, method, ...(tool ? { tool } : {}), outcome: failed ? 'error' : 'ok' });
      void transport.close().catch(() => undefined);
      void mcp.close().catch(() => undefined);
    });
    try {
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
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, '127.0.0.1', () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    port,
    close: () => new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  };
}
