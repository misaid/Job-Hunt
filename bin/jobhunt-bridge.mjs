#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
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
let attempts = 0;
const queue = [];

function warn(message) {
  process.stderr.write(`jobhunt bridge: ${message}\n`);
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
  });
  ws.on('message', (raw) => {
    let message;
    try { message = JSON.parse(String(raw)); } catch { return; }
    writeToExtension(message);
  });
  ws.on('close', () => {
    if (pingTimer !== null) { clearInterval(pingTimer); pingTimer = null; }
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
  ws?.close();
  process.exit(0);
}
process.stdin.on('end', shutdown);
process.stdin.on('close', shutdown);
