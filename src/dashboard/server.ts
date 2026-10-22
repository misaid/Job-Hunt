import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppError } from '../errors.js';
import type { Config } from '../config.js';
import { mediaAbsPath } from '../media/paths.js';
import { createStateReader } from './state-reader.js';
import {
  summaryPayload, jobsPayload, peoplePayload, campaignsPayload, campaignPayload, perfPayload,
  variantsPayload, settingsPayload, personDetailPayload,
} from './api.js';

export const DEFAULT_DASHBOARD_PORT = 8787;
export const DASHBOARD_TOKEN_COOKIE = 'lmcp_dashboard';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');

export function resolveDashboardPort(env: NodeJS.ProcessEnv = process.env, fallback = DEFAULT_DASHBOARD_PORT): number {
  const raw = env.LINKEDIN_MCP_DASHBOARD_PORT?.trim();
  if (!raw) return fallback;
  const port = Number(raw);
  if (!Number.isInteger(port)) {
    throw new AppError('INVALID_INPUT', `LINKEDIN_MCP_DASHBOARD_PORT must be a port number, got "${raw}"`, 'Use an integer between 1 and 65535, or unset it to use 8787.');
  }
  if (port < 1 || port > 65535) {
    throw new AppError('INVALID_INPUT', `LINKEDIN_MCP_DASHBOARD_PORT must be between 1 and 65535, got ${port}`, 'Use an integer between 1 and 65535, or unset it to use 8787.');
  }
  return port;
}

export interface DashboardServer {
  server: http.Server;
  port: number;
  url: string;
  close: () => Promise<void>;
}

function contentTypeFor(file: string): string {
  if (file.endsWith('.html')) return 'text/html; charset=utf-8';
  if (file.endsWith('.css')) return 'text/css; charset=utf-8';
  if (file.endsWith('.js')) return 'text/javascript; charset=utf-8';
  if (file.endsWith('.png')) return 'image/png';
  if (file.endsWith('.svg')) return 'image/svg+xml';
  return 'application/octet-stream';
}

function cookieToken(header: string | undefined): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === DASHBOARD_TOKEN_COOKIE) return rest.join('=') || null;
  }
  return null;
}

function sameToken(provided: string | null, expected: string): boolean {
  if (provided === null) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function startDashboardServer(opts: {
  config: Config;
  token: string;
  port?: number;
  now?: () => Date;
  webDir?: string;
}): Promise<DashboardServer> {
  const host = '127.0.0.1';
  const port = opts.port ?? resolveDashboardPort();
  const now = opts.now ?? ((): Date => new Date());
  const reader = createStateReader(opts.config.statePath);

  const json = (res: http.ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  const sendFile = (res: http.ServerResponse, file: string, extra: http.OutgoingHttpHeaders = {}): void => {
    let body: Buffer;
    try {
      body = fs.readFileSync(file);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    res.writeHead(200, { ...extra, 'content-type': contentTypeFor(file) });
    res.end(body);
  };

  const webDir = opts.webDir ?? path.join(REPO_ROOT, 'dist', 'web');

  const handle = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    try {
      const url = new URL(req.url ?? '/', `http://${host}`);
      const provided = url.searchParams.get('t') ?? cookieToken(req.headers.cookie);

      if (url.pathname === '/' || url.pathname === '/index.html') {
        const extra = sameToken(provided, opts.token)
          ? { 'set-cookie': `${DASHBOARD_TOKEN_COOKIE}=${opts.token}; Path=/; HttpOnly; SameSite=Strict` }
          : {};
        sendFile(res, path.join(webDir, 'index.html'), extra);
        return;
      }
      if (url.pathname.startsWith('/assets/')) {
        const name = url.pathname.slice('/assets/'.length).replace(/[^A-Za-z0-9._-]/g, '');
        sendFile(res, path.join(webDir, 'assets', name));
        return;
      }

      if (!sameToken(provided, opts.token)) {
        json(res, 401, { error: 'missing or invalid dashboard token' });
        return;
      }

      const state = reader.read();
      if (url.pathname === '/api/summary') { json(res, 200, summaryPayload(state, now())); return; }
      if (url.pathname === '/api/jobs') { json(res, 200, jobsPayload(state)); return; }
      if (url.pathname === '/api/people') { json(res, 200, peoplePayload(state)); return; }
      if (url.pathname === '/api/campaigns') { json(res, 200, campaignsPayload(state)); return; }
      if (url.pathname === '/api/perf') {
        const groupBy = url.searchParams.get('groupBy');
        json(res, 200, perfPayload(state, groupBy === 'company' || groupBy === 'day' ? groupBy : 'variant', now()));
        return;
      }
      if (url.pathname === '/api/variants') { json(res, 200, variantsPayload(state)); return; }
      if (url.pathname === '/api/settings') { json(res, 200, settingsPayload(state, now())); return; }

      const detail = /^\/api\/campaign\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
      if (detail) {
        const payload = campaignPayload(state, detail[1] as string);
        if (payload === null) { json(res, 404, { error: 'no such campaign' }); return; }
        json(res, 200, payload);
        return;
      }

      const personDetail = /^\/api\/person\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
      if (personDetail) {
        const payload = personDetailPayload(state, personDetail[1] as string);
        if (payload === null) { json(res, 404, { error: 'no such person' }); return; }
        json(res, 200, payload);
        return;
      }

      const media = /^\/media\/(person|company)\/([A-Za-z0-9._-]+)$/.exec(url.pathname);
      if (media) {
        const kind = media[1] as 'person' | 'company';
        const key = media[2] as string;
        const record = state.media.find((candidate) => candidate.kind === kind && candidate.key === key);
        if (!record) { json(res, 404, { error: 'no media captured for that key' }); return; }
        sendFile(res, mediaAbsPath(opts.config.dataDir, record.file), { 'cache-control': 'private, no-cache' });
        return;
      }

      json(res, 404, { error: 'unknown route' });
    } catch (err) {
      json(res, 500, { error: err instanceof Error ? err.message : 'dashboard error' });
    }
  };

  const server = http.createServer((req, res) => { void handle(req, res); });

  await new Promise<void>((resolve, reject) => {
    server.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        reject(new AppError(
          'INVALID_INPUT',
          `Dashboard port ${port} is already in use`,
          `Set LINKEDIN_MCP_DASHBOARD_PORT to a free port, or stop whatever is listening on ${port}.`,
        ));
        return;
      }
      reject(err);
    });
    server.listen(port, host, () => resolve());
  });

  const address = server.address();
  const actualPort = typeof address === 'object' && address !== null ? address.port : port;
  return {
    server,
    port: actualPort,
    url: `http://${host}:${actualPort}/?t=${opts.token}`,
    close: () => new Promise<void>((resolve) => { server.close(() => resolve()); }),
  };
}
