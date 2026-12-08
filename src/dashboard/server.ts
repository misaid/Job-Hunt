import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { isPromptId, resetPrompt, savePrompt } from '../prompts/store.js';
import { promptInfo, promptsPayload } from './prompts-api.js';
import { mePayload } from './me.js';
import { handleChatRoute, type ChatHost } from './chat-api.js';
import { handleApplyRoute } from './apply-route.js';
import { AppError } from '../errors.js';
import type { DashboardActions } from './actions.js';
import { resolveDashboardPort } from './port.js';
import type { Config } from '../config.js';
import { mediaAbsPath } from '../media/paths.js';
import { createStateReader } from './state-reader.js';
import { Store } from '../store/repository.js';
import { StateFile, type StateStore } from '../store/state.js';
import { SqliteStateStore } from '../store/sqlite-state.js';
import { clearRung } from '../domain/today-clear.js';
import { snoozePerson, unsnoozePerson } from '../domain/snooze.js';
import type { ClearableRung } from '../shared/analytics-contract.js';
import type { BrowserQueueSnapshot } from '../runtime/browser-mutex.js';
import { readUsage, recordUsage } from '../usage/log.js';
import { usageSummary, usageToday } from '../usage/summary.js';
import type { UsageRange } from '../shared/api-contract.js';
import type { JobStatus, Settings } from '../types.js';
import {
  summaryPayload, jobsPayload, peoplePayload, campaignsPayload, campaignPayload, perfPayload,
  variantsPayload, settingsPayload, personDetailPayload, jobDetailPayload, notificationsPayload, scheduledPayload,
} from './api.js';

/** The stages the board can put a job in; `skipped` is the board's "cleared". */
const BOARD_STATUSES = new Set(['campaign_started', 'applied', 'phone_screen', 'onsite', 'offer', 'rejected', 'skipped']);

export { DEFAULT_DASHBOARD_PORT, resolveDashboardPort } from './port.js';
export const DASHBOARD_TOKEN_COOKIE = 'lmcp_dashboard';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');

/** Every writable setting. Rejecting unknown keys turns a typo into an error instead of a no-op. */
const SETTINGS_KEYS = new Set<keyof Settings>([
  'invitesPerDay', 'invitesPerWeek', 'messagesPerDay', 'minDelayMs', 'maxDelayMs',
  'noteMaxChars', 'messageMaxChars', 'quietHoursEnabled', 'quietHoursStartHour',
  'quietHoursEndHour', 'timezone', 'followUpAfterDays', 'maxInvitesPerCampaignPerDay',
  'maxMessagesPerCampaignPerDay', 'dailyGoalApplied', 'dailyGoalInvites', 'dailyGoalMessages',
]);

/**
 * A state-changing request must say where it came from, and it must be here. A browser always sends
 * `Origin` on a cross-site POST, so a missing one means a hand-rolled client, not a page the owner
 * has open: refuse it rather than guess. (Reads are exempt; see the caller.)
 */
export function requireSameOrigin(req: http.IncomingMessage, extraHosts?: string[]): boolean {
  const origin = req.headers.origin;
  if (origin === undefined) return false;
  if (origin === `http://${req.headers.host ?? ''}`) return true;
  // Behind a TLS-terminating proxy (Tailscale Serve) the page's origin is https://<configured host>, and the Host header must be that same host.
  const host = (req.headers.host ?? '').toLowerCase();
  const extras = normalizeHosts(extraHosts);
  return host !== '' && extras.has(host) && origin.toLowerCase() === `https://${host}`;
}

function normalizeHosts(hosts: string[] | undefined): Set<string> {
  return new Set((hosts ?? []).map((h) => h.trim().toLowerCase()).filter((h) => h.length > 0));
}

/**
 * The Host header must name this server: loopback and the port actually listening. A DNS-rebinding page
 * reaches 127.0.0.1 under its own hostname, so the hostname is the only thing that tells it apart.
 */
export function hostAllowed(hostHeader: string | undefined, port: number, extraHosts?: string[]): boolean {
  if (hostHeader === undefined) return false;
  if (extraHosts !== undefined && normalizeHosts(extraHosts).has(hostHeader.trim().toLowerCase())) return true;
  const match = /^(127\.0\.0\.1|localhost):(\d{1,5})$/i.exec(hostHeader.trim());
  return match !== null && Number(match[2]) === port;
}

/** Sent on every response, including errors and static files. Nothing here is loaded from another origin. */
export const SECURITY_HEADERS: Record<string, string> = {
  'content-security-policy': [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self' data:",
    "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
  ].join('; '),
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'cross-origin-resource-policy': 'same-origin',
};

const VALIDATION_CODES = new Set<string>([
  'INVALID_INPUT', 'UNRESOLVED_PLACEHOLDER', 'FORBIDDEN_CHARACTERS', 'DUPLICATE_MESSAGE', 'QUIET_HOURS', 'RATE_LIMITED', 'WRONG_RECIPIENT',
]);
const CONFLICT_CODES = new Set<string>([
  'IN_FLIGHT', 'APPROVAL_USED', 'APPROVAL_CANCELED', 'REVIEW_STALE', 'BROWSER_BUSY',
  'RECIPIENT_MISMATCH', 'AMBIGUOUS_WRITE', 'NOT_CONNECTED',
]);
const UNAVAILABLE_CODES = new Set<string>(['DRAFT_UNAVAILABLE', 'MCP_STANDBY', 'DASHBOARD_READONLY', 'SHUTTING_DOWN']);

/** The one place an action's AppError becomes an HTTP response. Later tasks only add codes here. */
export function actionErrorResponse(err: unknown): { status: number; body: { error: string; code?: string; remedy?: string } } {
  if (!(err instanceof AppError)) return { status: 500, body: { error: err instanceof Error ? err.message : 'dashboard error' } };
  const status = VALIDATION_CODES.has(err.code) ? 400
    : CONFLICT_CODES.has(err.code) ? 409
    : UNAVAILABLE_CODES.has(err.code) ? 503
    : err.code === 'NOT_FOUND' ? 404
    : 500;
  return { status, body: { error: err.message, code: err.code, remedy: err.remedy } };
}

const TextBody = z.object({ text: z.string() });
const ReviewBody = z.object({ text: z.string(), variantId: z.string().min(1).optional() });
/** A LinkedIn company page address, https only, on linkedin.com or www.linkedin.com. */
function isLinkedInCompanyUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (url.hostname === 'www.linkedin.com' || url.hostname === 'linkedin.com') && /^\/company\/[^/]+/.test(url.pathname);
  } catch {
    return false;
  }
}
const CompanyBody = z.object({
  companyId: z.union([z.string().regex(/^\d+$/), z.literal(''), z.null()]).optional(),
  companyUrl: z.union([z.string().max(300).refine(isLinkedInCompanyUrl), z.literal(''), z.null()]).optional(),
}).strict();
const VariantBody = z.object({ variantId: z.string().min(1), campaignId: z.string().min(1).optional() });
const PersonalizeBody = z.object({ variantId: z.string().min(1), text: z.string().max(4000).optional(), campaignId: z.string().min(1).optional() });
const SendBody = z.object({ personId: z.string().min(1), textHash: z.string().min(1) });
const ID = '([A-Za-z0-9_-]+)';
const ACTION_ROUTE = new RegExp(`^/api/(?:person/${ID}/(read-and-draft|draft-check|review|check-replies|check-accepted|variant-draft|personalize)|approval/${ID}/(send))$`);
const MAX_NOTE_LENGTH = 2000;
const NoteBody = z.object({ note: z.string().max(MAX_NOTE_LENGTH) });
/** A person's note: a local write, deliberately separate from ACTION_ROUTE (which needs the live MCP). */
/** The editable prompts: local writes to prompts.json, so they work with or without `opts.actions`. */
const PROMPTS_ROUTE = /^\/api\/prompts(?:\/([^/]+))?$/;
const PromptBody = z.object({ text: z.string() });
const NOTE_ROUTE = new RegExp(`^/api/person/${ID}/note$`);
/** The checks that are not about one person: every pending invite, or the whole inbox. */
const CHECK_ROUTE = /^\/api\/(check-accepted|check-inbox)$/;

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
  if (file.endsWith('.woff2')) return 'font/woff2';
  return 'application/octet-stream';
}

function headerToken(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first !== undefined && first !== '' ? first : null;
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
  /** Present only when the MCP embeds the dashboard; absent means the action routes answer 503. */
  actions?: DashboardActions;
  /** Present only when the MCP embeds the dashboard: lets the dashboard refuse new work while the MCP drains. */
  runtime?: { isShuttingDown(): boolean };
  /** Present only when the MCP embeds the dashboard: who holds the shared browser and who waits, for the status strip. */
  browserQueue?: () => BrowserQueueSnapshot;
  /** Extra Host values (e.g. a Tailscale Serve name) accepted when a TLS proxy fronts the dashboard. Absent: loopback only. */
  extraHosts?: string[];
  /**
   * The store the write routes use. The standalone dashboard passes `openStateStore(config)`. Absent:
   * state.db, unless only a legacy state.json exists (then that file); this default never migrates.
   */
  stateStore?: StateStore;
  /** Present only when the MCP embeds the dashboard: the chat agent's deps. Absent means every `/api/chat/*` route answers 503. */
  chat?: ChatHost;
}): Promise<DashboardServer> {
  const host = '127.0.0.1';
  const port = opts.port ?? resolveDashboardPort();
  const now = opts.now ?? ((): Date => new Date());
  const reader = createStateReader(opts.config.statePath, opts.config.dbPath);
  // Writes go through the same locked store the MCP server uses; the reader
  // above stays the cheap path for the read-only routes.
  const legacyOnly = !fs.existsSync(opts.config.dbPath) && fs.existsSync(opts.config.statePath);
  const stateStore = opts.stateStore ?? (legacyOnly
    ? new StateFile(opts.config.statePath)
    : new SqliteStateStore(opts.config.dbPath, now));
  const store = new Store({ stateFile: stateStore, now });

  // A write route marks its response here; `json` records the usage event once the answer is built.
  // Only the action name, status, duration, outcome and an optional variant id leave this function.
  const tracked = new WeakMap<http.ServerResponse, { action: string; startedAt: number; variantId?: string }>();
  const track = (res: http.ServerResponse, action: string): void => { tracked.set(res, { action, startedAt: Date.now() }); };
  const trackVariant = (res: http.ServerResponse, body: unknown): void => {
    const entry = tracked.get(res);
    const variantId = (body as { variantId?: unknown } | null)?.variantId;
    if (entry && typeof variantId === 'string' && variantId !== '') entry.variantId = variantId;
  };
  const recordAction = (res: http.ServerResponse, status: number): void => {
    const entry = tracked.get(res);
    if (!entry) return;
    tracked.delete(res);
    try {
      recordUsage(opts.config.dataDir, {
        kind: 'dashboard_action',
        action: entry.action,
        status,
        durationMs: Date.now() - entry.startedAt,
        outcome: status >= 200 && status < 300 ? 'ok' : 'error',
        ...(entry.variantId === undefined ? {} : { variantId: entry.variantId }),
      });
    } catch {
      // Usage tracking must never change a response.
    }
  };

  const json = (res: http.ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
    recordAction(res, status);
  };

  const readJsonBody = async (req: http.IncomingMessage): Promise<unknown> => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > 64 * 1024) {
        throw new AppError('INVALID_INPUT', 'request body is too large', 'Send a small JSON object.');
      }
      chunks.push(buffer);
    }
    const text = Buffer.concat(chunks).toString('utf8').trim();
    if (text === '') return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new AppError('INVALID_INPUT', 'request body is not valid JSON', 'Send {"rung":"accepted_not_messaged"}, {"rung":"replied_awaiting"}, or {"rung":"drafted_unsent"}.');
    }
    // Every route reads fields off the body: `null`, a number or an array would be a 500 downstream.
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new AppError('INVALID_INPUT', 'request body must be a JSON object', 'Send a JSON object such as {}.');
    }
    return parsed;
  };

  const COMPRESSIBLE = /^(text\/|application\/(javascript|json)|image\/svg)/;
  const compressed = new Map<string, { mtimeMs: number; gz: Buffer }>();
  const sendFile = (
    res: http.ServerResponse, file: string, extra: http.OutgoingHttpHeaders = {},
    acceptEncoding: string | string[] | undefined = undefined, immutable = false,
  ): void => {
    let body: Buffer;
    let mtimeMs = 0;
    try {
      body = fs.readFileSync(file);
      mtimeMs = fs.statSync(file).mtimeMs;
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    const type = contentTypeFor(file);
    const headers: http.OutgoingHttpHeaders = { ...extra, 'content-type': type, vary: 'Accept-Encoding' };
    if (immutable) headers['cache-control'] = 'public, max-age=31536000, immutable';
    const accepts = (Array.isArray(acceptEncoding) ? acceptEncoding.join(',') : acceptEncoding ?? '').toLowerCase();
    if (COMPRESSIBLE.test(type) && /\bgzip\b/.test(accepts) && body.length > 1024) {
      let entry = compressed.get(file);
      if (!entry || entry.mtimeMs !== mtimeMs) {
        entry = { mtimeMs, gz: zlib.gzipSync(body, { level: 9 }) };
        compressed.set(file, entry);
      }
      res.writeHead(200, { ...headers, 'content-encoding': 'gzip', 'content-length': entry.gz.length });
      res.end(entry.gz);
      return;
    }
    res.writeHead(200, headers);
    res.end(body);
  };

  /** The MCP began shutting down: no new reads, reviews or sends. */
  const draining = (): boolean => opts.runtime?.isShuttingDown() === true;
  const shuttingDown = (): AppError => new AppError(
    'SHUTTING_DOWN', 'this MCP is shutting down', 'Nothing new was started. Open the dashboard of the running session.',
  );
  const refuse = (res: http.ServerResponse, err: unknown): void => {
    const { status, body } = actionErrorResponse(err);
    json(res, status, body);
  };
  const webDir = opts.webDir ?? path.join(REPO_ROOT, 'dist', 'web');

  const handle = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    try {
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
      const listening = server.address();
      if (!hostAllowed(req.headers.host, typeof listening === 'object' && listening !== null ? listening.port : port, opts.extraHosts)) {
        json(res, 403, { error: 'unexpected Host header' });
        return;
      }
      const url = new URL(req.url ?? '/', `http://${host}`);
      const readOnly = req.method === 'GET' || req.method === 'HEAD';
      // The URL token is how a bookmark first signs in (the page then holds a cookie). It is a secret in a
      // URL, so it is honoured only for reads; anything that changes state needs the cookie or the header.
      const provided = (readOnly ? url.searchParams.get('t') : null)
        ?? headerToken(req.headers['x-dashboard-token'])
        ?? cookieToken(req.headers.cookie);

      if (url.pathname === '/' || url.pathname === '/index.html') {
        const extra = sameToken(provided, opts.token)
          ? { 'set-cookie': `${DASHBOARD_TOKEN_COOKIE}=${opts.token}; Path=/; HttpOnly; SameSite=Strict` }
          : {};
        sendFile(res, path.join(webDir, 'index.html'), { ...extra, 'cache-control': 'no-cache' }, req.headers['accept-encoding']);
        return;
      }
      if (url.pathname.startsWith('/assets/')) {
        const name = url.pathname.slice('/assets/'.length).replace(/[^A-Za-z0-9._-]/g, '');
        sendFile(res, path.join(webDir, 'assets', name), {}, req.headers['accept-encoding'], true);
        return;
      }

      if (!sameToken(provided, opts.token)) {
        json(res, 401, { error: 'missing or invalid dashboard token' });
        return;
      }

      if (!readOnly && url.pathname.startsWith('/api/') && !requireSameOrigin(req, opts.extraHosts)) {
        json(res, 403, { error: 'cross-origin request refused' });
        return;
      }

      if (url.pathname === '/api/runtime') {
        // Liveness, polled by the dashboard to notice that the MCP server stopped answering. `actions` says whether
        // the action routes can answer, so a view-only dashboard shows those buttons off before anyone clicks.
        if (req.method !== 'GET') { json(res, 405, { error: 'use GET' }); return; }
        json(res, 200, { ok: true, actions: opts.actions !== undefined });
        return;
      }

      if (url.pathname.startsWith('/api/apply/')) {
        if (await handleApplyRoute({ req, res, url, store, config: opts.config, json, readJsonBody, now })) return;
      }

      if (url.pathname === '/api/chat' || url.pathname.startsWith('/api/chat/')) {
        const listeningPort = typeof listening === 'object' && listening !== null ? listening.port : port;
        await handleChatRoute({
          req, res, url, chat: opts.chat, json, readJsonBody,
          sameOrigin: (r) => requireSameOrigin(r, opts.extraHosts),
          // Loopback only: the Host is 127.0.0.1 or localhost with this port, never a proxy name from extraHosts.
          isLoopback: (r) => hostAllowed(r.headers.host, listeningPort),
          isShuttingDown: draining,
        });
        return;
      }

      const actionRoute = ACTION_ROUTE.exec(url.pathname);
      const checkRoute = CHECK_ROUTE.exec(url.pathname);
      if (actionRoute || checkRoute) {
        if (req.method !== 'POST') { json(res, 405, { error: 'use POST' }); return; }
        // draft-check fires while the owner types: it is not an action worth a log line.
        const routeKind = checkRoute ? checkRoute[1] : (actionRoute?.[2] ?? actionRoute?.[4]);
        if (routeKind !== undefined && routeKind !== 'draft-check') track(res, routeKind);
        const actions = opts.actions;
        if (!actions) { json(res, 503, { error: 'start the MCP to use this', code: 'DASHBOARD_READONLY' }); return; }
        try {
          const body = await readJsonBody(req);
          if (routeKind === 'variant-draft' || routeKind === 'personalize' || routeKind === 'review') trackVariant(res, body);
          const kind = checkRoute ? checkRoute[1] : (actionRoute?.[2] ?? actionRoute?.[4]);
          // Checked after the body is read, right before the action: nothing new starts while draining.
          // A courtesy draft-check touches no browser and no approval, so it still answers.
          if (kind !== 'draft-check' && draining()) throw shuttingDown();
          if (checkRoute) {
            json(res, 200, kind === 'check-inbox' ? await actions.checkInbox() : await actions.checkAccepted({}));
            return;
          }
          // Past this point the person/approval route matched: the sibling check route returned above.
          const route = actionRoute as RegExpExecArray;
          if (kind === 'read-and-draft') {
            json(res, 200, await actions.readAndDraft(route[1] as string));
            return;
          }
          if (kind === 'check-replies') {
            json(res, 200, await actions.checkReplies(route[1] as string));
            return;
          }
          if (kind === 'check-accepted') {
            json(res, 200, await actions.checkAccepted({ personId: route[1] as string }));
            return;
          }
          if (kind === 'variant-draft') {
            const parsed = VariantBody.safeParse(body);
            if (!parsed.success) { json(res, 400, { error: 'variantId must be a non-empty string', code: 'INVALID_INPUT' }); return; }
            const { variantId, campaignId } = parsed.data;
            json(res, 200, await (campaignId === undefined ? actions.variantDraft(route[1] as string, variantId) : actions.variantDraft(route[1] as string, variantId, campaignId)));
            return;
          }
          if (kind === 'personalize') {
            const parsed = PersonalizeBody.safeParse(body);
            if (!parsed.success) { json(res, 400, { error: 'variantId must be a non-empty string and text, when given, a string of at most 4000 characters', code: 'INVALID_INPUT' }); return; }
            const { variantId, text, campaignId } = parsed.data;
            json(res, 200, await (campaignId !== undefined
              ? actions.personalize(route[1] as string, variantId, text, campaignId)
              : text === undefined ? actions.personalize(route[1] as string, variantId) : actions.personalize(route[1] as string, variantId, text)));
            return;
          }
          if (kind === 'send') {
            const parsed = SendBody.safeParse(body);
            if (!parsed.success) { json(res, 400, { error: 'personId and textHash are required', code: 'INVALID_INPUT' }); return; }
            json(res, 200, await actions.send({ approvalId: route[3] as string, ...parsed.data }));
            return;
          }
          const personId = route[1] as string;
          if (kind === 'draft-check') {
            const parsed = TextBody.safeParse(body);
            if (!parsed.success) { json(res, 400, { error: 'text must be a string', code: 'INVALID_INPUT' }); return; }
            json(res, 200, actions.checkDraft(personId, parsed.data.text));
            return;
          }
          const parsed = ReviewBody.safeParse(body);
          if (!parsed.success) { json(res, 400, { error: 'text must be a string and variantId, when given, a non-empty string', code: 'INVALID_INPUT' }); return; }
          json(res, 200, await actions.review(personId, parsed.data.text, parsed.data.variantId));
        } catch (err) {
          const { status, body: errBody } = actionErrorResponse(err);
          json(res, status, errBody);
        }
        return;
      }

      if (url.pathname === '/api/today/clear') {
        if (req.method !== 'POST') { json(res, 405, { error: 'use POST to clear a rung' }); return; }
        const body = await readJsonBody(req);
        const { rung, personId, campaignId } = body as { rung?: unknown; personId?: unknown; campaignId?: unknown };
        const rungs: ClearableRung[] = ['accepted_not_messaged', 'replied_awaiting', 'drafted_unsent', 'followups_due'];
        if (typeof rung !== 'string' || !rungs.includes(rung as ClearableRung)) {
          json(res, 400, { error: `rung must be one of ${rungs.join(', ')}` });
          return;
        }
        if (typeof personId !== 'string' || personId === '') {
          json(res, 400, { error: 'personId is required: a rung is cleared one person at a time' });
          return;
        }
        if (campaignId !== undefined && typeof campaignId !== 'string') {
          json(res, 400, { error: 'campaignId must be a string' });
          return;
        }
        const only = { personId, ...(campaignId === undefined ? {} : { campaignId }) };
        const result = clearRung(store, rung as ClearableRung, now(), only);
        json(res, 200, result);
        return;
      }

      // A local write like snooze: it needs no browser, so it works with or without `opts.actions`.
      // It never matches ACTION_ROUTE (whose person verbs do not include `note`), so the two cannot shadow each other.
      const noteRoute = NOTE_ROUTE.exec(url.pathname);
      if (noteRoute) {
        if (req.method !== 'POST') { json(res, 405, { error: 'use POST to save a note' }); return; }
        track(res, 'note');
        const personId = noteRoute[1] as string;
        const parsed = NoteBody.safeParse(await readJsonBody(req));
        if (!parsed.success) { json(res, 400, { error: `note must be a string of at most ${MAX_NOTE_LENGTH} characters`, code: 'INVALID_INPUT' }); return; }
        if (!store.raw().people.some((person) => person.id === personId)) { json(res, 404, { error: 'no such person' }); return; }
        json(res, 200, { personId, notes: store.setPersonNote(personId, parsed.data.note).notes });
        return;
      }

      const promptsRoute = PROMPTS_ROUTE.exec(url.pathname);
      if (promptsRoute) {
        const id = promptsRoute[1];
        if (id === undefined) {
          if (req.method !== 'GET') { json(res, 405, { error: 'use GET to list the prompts' }); return; }
          json(res, 200, promptsPayload(opts.config.dataDir));
          return;
        }
        if (req.method !== 'PUT' && req.method !== 'DELETE') { json(res, 405, { error: 'use PUT to save a prompt or DELETE to reset it' }); return; }
        track(res, 'prompts');
        if (!isPromptId(id)) { json(res, 404, { error: 'no such prompt', code: 'NOT_FOUND' }); return; }
        if (req.method === 'DELETE') {
          resetPrompt(opts.config.dataDir, id);
          json(res, 200, { prompt: promptInfo(opts.config.dataDir, id) });
          return;
        }
        const parsed = PromptBody.safeParse(await readJsonBody(req));
        if (!parsed.success) { json(res, 400, { error: 'text must be a string', code: 'INVALID_INPUT' }); return; }
        try {
          savePrompt(opts.config.dataDir, id, parsed.data.text);
        } catch (err) {
          if (err instanceof AppError && err.code === 'INVALID_INPUT') { json(res, 400, { error: err.message, code: 'INVALID_INPUT' }); return; }
          throw err;
        }
        json(res, 200, { prompt: promptInfo(opts.config.dataDir, id) });
        return;
      }

      if (url.pathname === '/api/today/snooze' || url.pathname === '/api/today/unsnooze') {
        if (req.method !== 'POST') { json(res, 405, { error: 'use POST to snooze someone' }); return; }
        track(res, 'snooze');
        const body = await readJsonBody(req);
        const { personId, days } = (body ?? {}) as { personId?: unknown; days?: unknown };
        if (typeof personId !== 'string' || !store.raw().people.some((person) => person.id === personId)) {
          json(res, 404, { error: 'no such person' });
          return;
        }
        if (url.pathname === '/api/today/unsnooze') {
          unsnoozePerson(store, personId, now());
          json(res, 200, { personId });
          return;
        }
        if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > 30) {
          json(res, 400, { error: 'days must be a whole number from 1 to 30' });
          return;
        }
        json(res, 200, snoozePerson(store, personId, days, now()));
        return;
      }

      const dismissRoute = /^\/api\/notifications\/([A-Za-z0-9_-]+)\/dismiss$/.exec(url.pathname);
      if (dismissRoute) {
        if (req.method !== 'POST') { json(res, 405, { error: 'use POST to dismiss a notification' }); return; }
        const id = dismissRoute[1] as string;
        if (!store.raw().notifications.some((n) => n.id === id)) { json(res, 404, { error: 'no such notification' }); return; }
        json(res, 200, store.markNotification(id, 'dismissed'));
        return;
      }

      if (url.pathname === '/api/settings' && req.method !== 'GET') {
        if (req.method !== 'POST') { json(res, 405, { error: 'use POST to update settings' }); return; }
        const body = await readJsonBody(req);
        if (body === null || typeof body !== 'object' || Array.isArray(body)) {
          json(res, 400, { error: 'settings must be a JSON object' });
          return;
        }
        const patch: Record<string, unknown> = { ...(body as Record<string, unknown>) };
        const unknown = Object.keys(patch).filter((key) => !SETTINGS_KEYS.has(key as keyof Settings));
        if (unknown.length > 0) {
          json(res, 400, { error: `unknown setting${unknown.length === 1 ? '' : 's'}: ${unknown.join(', ')}` });
          return;
        }
        if (Object.keys(patch).length === 0) {
          json(res, 400, { error: 'no settings were provided' });
          return;
        }
        store.updateSettings(patch as Partial<Settings>);
        json(res, 200, settingsPayload(store.raw(), now()));
        return;
      }

      if (url.pathname === '/api/jobs' && req.method === 'POST') {
        const body = await readJsonBody(req) as { title?: unknown; company?: unknown };
        const title = typeof body.title === 'string' ? body.title.trim() : '';
        const company = typeof body.company === 'string' ? body.company.trim() : '';
        if (title === '' || company === '') { json(res, 400, { error: 'title and company are required' }); return; }
        // The same job added twice (a double submit, or one already found by a search) is one record: an
        // existing match is reused, and only a job nobody has applied to yet is moved to applied.
        const { job: found, created } = store.upsertDiscoveredJob({ source: 'other', title, company });
        const job = found.status === 'new' || found.status === 'campaign_started' ? store.setJobStatus(found.id, 'applied') : found;
        json(res, created ? 201 : 200, jobDetailPayload(store.raw(), job.id)?.job);
        return;
      }

      const campaignWrite = /^\/api\/campaign\/([A-Za-z0-9_-]+)\/(archive|unarchive)$/.exec(url.pathname);
      if (campaignWrite) {
        if (req.method !== 'POST') { json(res, 405, { error: 'use POST to archive a campaign' }); return; }
        const campaignId = campaignWrite[1] as string;
        if (!store.raw().campaigns.some((campaign) => campaign.id === campaignId)) { json(res, 404, { error: 'no such campaign' }); return; }
        if (campaignWrite[2] === 'archive') store.archiveCampaign(campaignId);
        else store.unarchiveCampaign(campaignId);
        json(res, 200, campaignPayload(store.raw(), campaignId)?.campaign);
        return;
      }

      const companyWrite = /^\/api\/campaign\/([A-Za-z0-9_-]+)\/company$/.exec(url.pathname);
      if (companyWrite) {
        if (req.method !== 'POST') { json(res, 405, { error: 'use POST to set the company id or URL' }); return; }
        const campaignId = companyWrite[1] as string;
        if (!store.raw().campaigns.some((campaign) => campaign.id === campaignId)) { json(res, 404, { error: 'no such campaign' }); return; }
        const body = await readJsonBody(req);
        const parsed = CompanyBody.safeParse(body);
        if (!parsed.success || (parsed.data.companyId === undefined && parsed.data.companyUrl === undefined)) {
          json(res, 400, { error: 'send companyId (digits) and/or companyUrl (a https://www.linkedin.com/company/... address); null or an empty string clears one' });
          return;
        }
        store.updateCampaign(campaignId, parsed.data);
        json(res, 200, campaignPayload(store.raw(), campaignId)?.campaign);
        return;
      }

      const jobWrite = /^\/api\/job\/([A-Za-z0-9_-]+)\/(status|restore|interview|description)$/.exec(url.pathname);
      if (jobWrite) {
        if (req.method !== 'POST') { json(res, 405, { error: 'use POST to change a job' }); return; }
        const jobId = jobWrite[1] as string;
        const body = await readJsonBody(req) as { status?: unknown };
        if (!store.raw().jobs.some((job) => job.id === jobId)) { json(res, 404, { error: 'no such job' }); return; }
        if (jobWrite[2] === 'restore') {
          store.restoreJob(jobId);
        } else if (jobWrite[2] === 'description') {
          const description = (body as { description?: unknown }).description;
          if (typeof description !== 'string') { json(res, 400, { error: 'description must be a string (empty to remove it)' }); return; }
          store.setJobDescription(jobId, description);
        } else if (jobWrite[2] === 'interview') {
          const at = (body as { at?: unknown }).at;
          if (at !== null && typeof at !== 'string') { json(res, 400, { error: 'at must be an ISO date-time string, or null to clear' }); return; }
          store.setJobInterview(jobId, at);
        } else {
          if (typeof body.status !== 'string' || !BOARD_STATUSES.has(body.status)) {
            json(res, 400, { error: 'status must be campaign_started, applied, phone_screen, onsite, offer, rejected, or skipped' });
            return;
          }
          store.setJobStatus(jobId, body.status as JobStatus);
        }
        json(res, 200, jobDetailPayload(store.raw(), jobId)?.job);
        return;
      }

      const state = reader.read();
      if (url.pathname === '/api/summary') {
        const at = now();
        // A calendar day starts at most 25 hours before now in any zone, so the summary keeps the last 36 hours of events. readUsage
        // parses the file only when it changed since the last poll; otherwise this is one stat and a filter.
        let today: ReturnType<typeof usageToday> = null;
        try { today = usageToday(readUsage(opts.config.dataDir, new Date(at.getTime() - 36 * 3_600_000).toISOString()), at, state.settings.timezone); } catch { /* the strip must load without the usage log */ }
        json(res, 200, summaryPayload(state, at, opts.browserQueue?.(), today));
        return;
      }
      if (url.pathname === '/api/usage') {
        const range = url.searchParams.get('range') ?? 'today';
        if (range !== 'today' && range !== '7d' && range !== '30d') {
          json(res, 400, { error: 'range must be today, 7d, or 30d', code: 'INVALID_INPUT' });
          return;
        }
        const at = now();
        // Always the last 30 days, so the tool-definitions line is there whatever the range.
        const events = readUsage(opts.config.dataDir, new Date(at.getTime() - 30 * 86_400_000).toISOString());
        json(res, 200, usageSummary(events, at, range as UsageRange, state.settings.timezone));
        return;
      }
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
      if (url.pathname === '/api/me') { json(res, 200, mePayload(state, opts.config)); return; }
      if (url.pathname === '/api/scheduled') {
        // Read-only on purpose: tasks are created and cancelled through the MCP tools, never from the dashboard.
        if (req.method !== 'GET') { json(res, 405, { error: 'use GET; scheduled tasks are managed through the MCP tools' }); return; }
        json(res, 200, scheduledPayload(state, now()));
        return;
      }
      if (url.pathname === '/api/notifications') { json(res, 200, notificationsPayload(state)); return; }

      const jobDetail = /^\/api\/job\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
      if (jobDetail) {
        const payload = jobDetailPayload(state, jobDetail[1] as string);
        if (payload === null) { json(res, 404, { error: 'no such job' }); return; }
        json(res, 200, payload);
        return;
      }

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
        let abs: string;
        try { abs = mediaAbsPath(opts.config.dataDir, record.file); } catch { json(res, 404, { error: 'no media captured for that key' }); return; }
        sendFile(res, abs, { 'cache-control': 'private, no-cache' });
        return;
      }

      json(res, 404, { error: 'unknown route' });
    } catch (err) {
      const status = err instanceof AppError && err.code === 'INVALID_INPUT' ? 400 : 500;
      json(res, status, { error: err instanceof Error ? err.message : 'dashboard error' });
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
          { portInUse: true },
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
    close: () => new Promise<void>((resolve) => {
      server.close(() => {
        // A SQLite store this server opened itself holds a connection; one passed in belongs to the caller.
        if (!opts.stateStore && stateStore instanceof SqliteStateStore) stateStore.close();
        resolve();
      });
      server.closeAllConnections();
    }),
  };
}

/** Embedded start: the preferred port, then the next ten, so a second MCP or a standalone dashboard cannot block it. */
export async function startDashboardServerNear(opts: Parameters<typeof startDashboardServer>[0]): Promise<DashboardServer> {
  const first = opts.port ?? resolveDashboardPort();
  let lastErr: unknown;
  for (let port = first; port <= Math.min(first + 10, 65535); port++) {
    try {
      return await startDashboardServer({ ...opts, port });
    } catch (err) {
      if (!(err instanceof AppError) || err.details.portInUse !== true) throw err;
      lastErr = err;
    }
  }
  throw lastErr;
}
