#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { nextChunkId } from './chunk-id.mjs';

// Chrome starts the native host as: <host> <caller-origin>. Modern Chrome
// ignores a native host manifest's `arguments` field, so the token path is
// derived from the profile home rather than passed on the command line.
// The origin is intentionally not trusted for authentication; the WebSocket
// token is the credential. It is kept here because Chrome always supplies it.
const callerOrigin = process.argv[2];
if (!callerOrigin?.startsWith('chrome-extension://')) {
  process.stderr.write('jobhunt bridge: expected <chrome-extension-origin>\n');
  process.exit(1);
}
const home = process.env.HOME ?? os.homedir();
const defaultTokenPath = process.platform === 'darwin'
  ? `${home}/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.jobhunt.bridge.token`
  : `${home}/.config/google-chrome/NativeMessagingHosts/com.jobhunt.bridge.token`;
const tokenPath = process.env.JOBHUNT_BRIDGE_TOKEN_PATH ?? defaultTokenPath;

// The popup needs a few dashboard numbers, but it must never see the dashboard
// token. This process already lives on the desktop with both credentials, so it
// reads the dashboard token itself and forwards only the reduced result.
const share = path.join(home, '.local', 'share');
const legacyDataDir = path.join(share, 'linkedin-mcp');
const defaultDataDir = !fs.existsSync(path.join(share, 'job-hunt')) && fs.existsSync(legacyDataDir) ? legacyDataDir : path.join(share, 'job-hunt');
const dataDir = (process.env.JOBHUNT_DATA_DIR ?? process.env.LINKEDIN_MCP_DATA_DIR)?.trim() || defaultDataDir;
const dashboardTokenPath = process.env.JOBHUNT_BRIDGE_DASHBOARD_TOKEN_PATH ?? path.join(dataDir, 'dashboard-token');
const dashboardPortRaw = (process.env.JOBHUNT_DASHBOARD_PORT ?? process.env.LINKEDIN_MCP_DASHBOARD_PORT)?.trim();
const dashboardPort = dashboardPortRaw === undefined || dashboardPortRaw === ''
  ? 8787
  : Number(dashboardPortRaw);
const dashboardUrl = process.env.JOBHUNT_BRIDGE_DASHBOARD_URL?.trim()
  || `http://127.0.0.1:${Number.isInteger(dashboardPort) && dashboardPort > 0 && dashboardPort < 65_536 ? dashboardPort : 8787}/api/summary`;
const summaryMs = Math.max(20, Number(process.env.JOBHUNT_BRIDGE_SUMMARY_MS ?? 10_000) || 10_000);
const summaryTimeoutMs = Math.max(20, Number(process.env.JOBHUNT_BRIDGE_SUMMARY_TIMEOUT_MS ?? 2_000) || 2_000);

let token = '';
try {
  token = fs.readFileSync(tokenPath, 'utf8').trim();
} catch (err) {
  process.stderr.write(`jobhunt bridge: cannot read token file: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
}
if (!/^[a-f0-9]{48}$/.test(token)) {
  process.stderr.write('jobhunt bridge: invalid token in token file\n');
  process.exit(1);
}

const url = process.env.JOBHUNT_MCP_WS_URL ?? 'ws://127.0.0.1:8788/extension';
const retryMs = Math.max(20, Number(process.env.JOBHUNT_BRIDGE_RETRY_MS ?? 500) || 500);
const pingMs = Math.max(20, Number(process.env.JOBHUNT_BRIDGE_PING_MS ?? 15_000) || 15_000);
const queueLimit = Math.max(1, Number(process.env.JOBHUNT_BRIDGE_QUEUE_LIMIT ?? 100) || 100);
const BACKOFF_CAP_MS = 5_000;
// Base64 expands bytes by 4/3; 480 KB becomes 640 KB on the wire, safely below
// Chrome's 1 MiB host-to-extension message limit after JSON framing overhead.
const CHUNK_BYTES = 480_000;

let ws = null;
let reconnectTimer = null;
let pingTimer = null;
let summaryTimer = null;
let refreshingSummary = false;
let attempts = 0;
const queue = [];

function warn(message) {
  process.stderr.write(`jobhunt bridge: ${message}\n`);
}

const SUMMARY_GOALS = ['applied', 'invites', 'messages'];

function summaryCount(value) {
  return Number.isInteger(value) && value >= 0 && value <= 1_000_000 ? value : null;
}

/** Dashboard -> popup: the five fields the popup shows and nothing else. */
function compactSummary(payload) {
  if (payload === null || typeof payload !== 'object') return null;
  const goals = {};
  for (const key of SUMMARY_GOALS) {
    const current = summaryCount(payload.goals?.[key]?.value);
    const goal = summaryCount(payload.goals?.[key]?.goal);
    if (current === null || goal === null) return null;
    goals[key] = { value: current, goal };
  }
  const needsAttention = summaryCount(payload.counts?.pendingApprovals);
  const groups = Array.isArray(payload.rungs?.groups) ? payload.rungs.groups : [];
  const replied = groups.find((group) => group?.rung === 'replied_awaiting');
  const repliesWaiting = Array.isArray(replied?.entries)
    ? summaryCount(replied.entries.filter((entry) => entry !== null && typeof entry === 'object' && typeof entry.personId === 'string').length)
    : null;
  const waiting = summaryCount(payload.browserQueue?.waiting);
  const holding = typeof payload.browserQueue?.holding === 'string'
    ? payload.browserQueue.holding.trim().slice(0, 80)
    : null;
  if (needsAttention === null || repliesWaiting === null || waiting === null) return null;
  return { goals, needsAttention, repliesWaiting, browserQueue: { holding, waiting } };
}

async function refreshSummary() {
  if (refreshingSummary) return;
  refreshingSummary = true;
  try {
    const dashboardToken = fs.readFileSync(dashboardTokenPath, 'utf8').trim();
    if (!/^[a-f0-9]{48}$/.test(dashboardToken)) throw new Error('invalid dashboard token');
    const response = await fetch(dashboardUrl, {
      headers: { 'x-dashboard-token': dashboardToken },
      signal: AbortSignal.timeout(summaryTimeoutMs),
    });
    if (!response.ok) throw new Error(`dashboard summary failed: ${response.status}`);
    const summary = compactSummary(await response.json());
    writeFrame({ type: 'jobhunt:summary', summary });
  } catch {
    // A stopped dashboard clears the popup figures without taking down CDP traffic.
    writeFrame({ type: 'jobhunt:summary', summary: null });
  } finally {
    refreshingSummary = false;
  }
}

// Apply relay: the extension asks for /api/apply/* calls over native messaging and this process makes them
// with the dashboard token, which never leaves here. Nothing about a call (token, body, response) is logged.
const APPLY_PATH = /^\/api\/apply\/[A-Za-z0-9/_-]*(\?[A-Za-z0-9=&%._~+-]*)?$/;
const APPLY_MAX_BODY_BYTES = 256 * 1024;
const APPLY_MAX_RESPONSE_BYTES = 32 * 1024 * 1024;
const APPLY_MAX_IN_FLIGHT = 4;
const applyTimeoutMs = Math.max(20, Number(process.env.JOBHUNT_BRIDGE_APPLY_TIMEOUT_MS ?? 15_000) || 15_000);
let applyInFlight = 0;

function applyReply(id, status, body, error) {
  writeToExtension({
    type: 'jobhunt:apply-result',
    id,
    status,
    body,
    ...(error === undefined ? {} : { error }),
  });
}

function validateApplyRequest(message) {
  if (typeof message.id !== 'string' || message.id === '' || message.id.length > 64) return 'invalid id';
  if (message.method !== 'GET' && message.method !== 'POST') return 'invalid method';
  const requestPath = message.path;
  if (typeof requestPath !== 'string' || requestPath.length > 2_048 || requestPath.includes('..') || !APPLY_PATH.test(requestPath)) {
    return 'invalid path';
  }
  if (message.method === 'POST' && message.body !== undefined) {
    if (message.body === null || typeof message.body !== 'object' || Array.isArray(message.body)) return 'invalid body';
    if (Buffer.byteLength(JSON.stringify(message.body), 'utf8') > APPLY_MAX_BODY_BYTES) return 'body too large';
  }
  return null;
}

async function handleApply(message) {
  const id = typeof message?.id === 'string' && message.id !== '' ? message.id.slice(0, 64) : 'unknown';
  const invalid = validateApplyRequest(message ?? {});
  if (invalid !== null) {
    applyReply(id, 400, null, invalid);
    return;
  }
  if (applyInFlight >= APPLY_MAX_IN_FLIGHT) {
    applyReply(id, 429, null, 'too many apply requests in flight');
    return;
  }
  applyInFlight += 1;
  try {
    const dashboardToken = fs.readFileSync(dashboardTokenPath, 'utf8').trim();
    if (!/^[a-f0-9]{48}$/.test(dashboardToken)) throw new Error('invalid dashboard token');
    const base = new URL(dashboardUrl).origin;
    const headers = { 'x-dashboard-token': dashboardToken };
    let payload;
    if (message.method === 'POST') {
      headers.Origin = base;
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(message.body ?? {});
    }
    const response = await fetch(`${base}${message.path}`, {
      method: message.method,
      headers,
      ...(payload === undefined ? {} : { body: payload }),
      redirect: 'error',
      signal: AbortSignal.timeout(applyTimeoutMs),
    });
    const text = await response.text();
    if (text.length > APPLY_MAX_RESPONSE_BYTES) throw new Error('response too large');
    let body = null;
    try { body = text === '' ? null : JSON.parse(text); } catch { body = null; }
    applyReply(id, response.status, body);
  } catch {
    applyReply(id, 0, null, 'dashboard unreachable');
  } finally {
    applyInFlight -= 1;
  }
}

function writeFrame(message) {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([head, body]));
}

function writeToExtension(message) {
  const bytes = Buffer.from(JSON.stringify(message), 'utf8');
  if (bytes.length <= CHUNK_BYTES) {
    writeFrame(message);
    return;
  }
  const id = message.id === undefined ? nextChunkId('event') : String(message.id);
  const parts = [];
  for (let at = 0; at < bytes.length; at += CHUNK_BYTES) {
    parts.push(bytes.subarray(at, Math.min(at + CHUNK_BYTES, bytes.length)).toString('base64'));
  }
  for (const [seq, data] of parts.entries()) {
    writeFrame({ __jobhuntChunk: { id, seq, total: parts.length, data } });
  }
}

function enqueue(text) {
  if (queue.length >= queueLimit) {
    warn(`queue full (${queueLimit}); dropping CDP message`);
    return;
  }
  queue.push(text);
}

function scheduleReconnect() {
  if (reconnectTimer !== null) return;
  const delay = Math.min(retryMs * 2 ** attempts, BACKOFF_CAP_MS);
  attempts += 1;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, delay);
}

function connect() {
  ws = new WebSocket(url, ['bearer', token]);
  ws.on('open', () => {
    attempts = 0;
    while (queue.length > 0) ws.send(queue.shift());
    pingTimer = setInterval(() => {
      if (ws?.readyState === WebSocket.OPEN) ws.ping();
    }, pingMs);
    void refreshSummary();
    summaryTimer = setInterval(() => { void refreshSummary(); }, summaryMs);
  });
  ws.on('message', (raw) => {
    let message;
    try { message = JSON.parse(String(raw)); } catch { return; }
    writeToExtension(message);
  });
  ws.on('close', () => {
    if (pingTimer !== null) { clearInterval(pingTimer); pingTimer = null; }
    if (summaryTimer !== null) { clearInterval(summaryTimer); summaryTimer = null; }
    ws = null;
    scheduleReconnect();
  });
  ws.on('error', () => undefined);
}
connect();

let size = 0;
let chunks = [];
process.stdin.on('data', (part) => {
  chunks.push(part);
  size += part.length;
  while (size >= 4) {
    const buffer = Buffer.concat(chunks);
    const length = buffer.readUInt32LE(0);
    if (size < length + 4) break;
    const body = buffer.subarray(4, length + 4);
    const rest = buffer.subarray(length + 4);
    chunks = [rest];
    size = rest.length;
    let message;
    try { message = JSON.parse(body.toString('utf8')); } catch { continue; }
    if (message !== null && typeof message === 'object' && message.type === 'jobhunt:apply') {
      // Apply calls are answered here and are never forwarded to the CDP socket.
      void handleApply(message);
      continue;
    }
    const text = JSON.stringify(message);
    if (ws?.readyState === WebSocket.OPEN) ws.send(text);
    else enqueue(text);
  }
});

// Chrome terminates the native host by closing its stdin pipe. Without this,
// the open WebSocket keeps the process alive after Chrome exits or restarts.
let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (pingTimer !== null) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
  if (summaryTimer !== null) {
    clearInterval(summaryTimer);
    summaryTimer = null;
  }
  ws?.close();
  process.exit(0);
}
process.stdin.on('end', shutdown);
process.stdin.on('close', shutdown);
