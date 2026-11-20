import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startDashboardServer, type DashboardServer } from '../../src/dashboard/server.js';
import { loadConfig } from '../../src/config.js';

let dir: string;
let running: DashboardServer | undefined;
const BIG = `console.log(${JSON.stringify('x'.repeat(5000))});`;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-static-'));
  const webDir = path.join(dir, 'web');
  fs.mkdirSync(path.join(webDir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(webDir, 'index.html'), '<!doctype html><title>x</title>');
  fs.writeFileSync(path.join(webDir, 'assets', 'app-abc123.js'), BIG);
  running = await startDashboardServer({
    config: { ...loadConfig({}), dataDir: dir, jobhuntDir: dir, requireHumanizer: false, statePath: path.join(dir, 'state.json'), dbPath: path.join(dir, 'state.db') },
    token: 't', port: 0, webDir,
  });
});
afterEach(async () => { await running?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

function get(urlPath: string, encoding?: string): Promise<{ headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: running?.port, path: urlPath, headers: encoding ? { 'accept-encoding': encoding } : {} }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ headers: res.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
}

describe('static assets', () => {
  it('gzips hashed assets for clients that accept it and caches them for a year', async () => {
    const res = await get('/assets/app-abc123.js', 'gzip, br');
    expect(res.headers['content-encoding']).toBe('gzip');
    expect(res.headers['cache-control']).toContain('immutable');
    expect(res.headers.vary).toContain('Accept-Encoding');
    expect(zlib.gunzipSync(res.body).toString()).toBe(BIG);
    expect(res.body.length).toBeLessThan(BIG.length / 5);
  });
  it('sends the raw bytes to clients that do not accept gzip', async () => {
    const res = await get('/assets/app-abc123.js');
    expect(res.headers['content-encoding']).toBeUndefined();
    expect(res.body.toString()).toBe(BIG);
  });
  it('never caches the page itself', async () => {
    const res = await get('/', 'gzip');
    expect(res.headers['cache-control']).toBe('no-cache');
  });
});
