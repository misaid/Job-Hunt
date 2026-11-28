#!/usr/bin/env node
import WebSocket from 'ws';

const token = process.argv[2];
if (!token) {
  process.stderr.write('jobhunt bridge: missing token\n');
  process.exit(1);
}

const url = process.env.JOBHUNT_MCP_WS_URL ?? 'ws://127.0.0.1:8788/extension';
const retryMs = Number(process.env.JOBHUNT_BRIDGE_RETRY_MS ?? 500);
let ws = null;
const queue = [];

function connect() {
  ws = new WebSocket(url, ['bearer', token]);
  ws.on('open', () => { while (queue.length > 0) ws.send(queue.shift()); });
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(String(raw)); } catch { return; }
    const body = Buffer.from(JSON.stringify(msg), 'utf8');
    const head = Buffer.alloc(4);
    head.writeUInt32LE(body.length, 0);
    process.stdout.write(Buffer.concat([head, body]));
  });
  ws.on('close', () => { ws = null; setTimeout(connect, retryMs); });
  ws.on('error', () => undefined);
}
connect();

let size = 0;
let chunks = [];
process.stdin.on('data', (chunk) => {
  chunks.push(chunk);
  size += chunk.length;
  while (size >= 4) {
    const buffer = Buffer.concat(chunks);
    const length = buffer.readUInt32LE(0);
    if (size < length + 4) break;
    const body = buffer.subarray(4, length + 4);
    const rest = buffer.subarray(length + 4);
    chunks = [rest];
    size = rest.length;
    let msg;
    try { msg = JSON.parse(body.toString('utf8')); } catch { continue; }
    const text = JSON.stringify(msg);
    if (ws?.readyState === 1) ws.send(text);
    else queue.push(text);
  }
});
