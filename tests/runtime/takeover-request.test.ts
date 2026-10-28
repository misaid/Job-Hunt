import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearTakeOverRequest, readTakeOverRequest, writeTakeOverRequest } from '../../src/runtime/instance-lock.js';

const DEAD_PID = 2 ** 22 + 12345;
let dir: string;
const file = () => path.join(dir, 'takeover-request.json');
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'takeover-req-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('take-over request file', () => {
  it('round-trips a request from a live pid, private and without temp leftovers', () => {
    writeTakeOverRequest(dir, { requesterPid: process.pid });
    const req = readTakeOverRequest(dir);
    expect(req?.requesterPid).toBe(process.pid);
    expect(Number.isNaN(Date.parse(req!.requestedAt))).toBe(false);
    expect(fs.statSync(file()).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(dir)).toEqual(['takeover-request.json']);
  });

  it('creates the data dir privately when missing', () => {
    const nested = path.join(dir, 'fresh');
    writeTakeOverRequest(nested, { requesterPid: process.pid });
    expect(fs.statSync(nested).mode & 0o777).toBe(0o700);
  });

  it('returns null when there is no request', () => {
    expect(readTakeOverRequest(dir)).toBeNull();
  });

  it('ignores and deletes a request whose requester is dead', () => {
    writeTakeOverRequest(dir, { requesterPid: DEAD_PID });
    expect(readTakeOverRequest(dir)).toBeNull();
    expect(fs.existsSync(file())).toBe(false);
  });

  it('ignores and deletes a corrupt or out-of-range request', () => {
    fs.writeFileSync(file(), '{nope');
    expect(readTakeOverRequest(dir)).toBeNull();
    expect(fs.existsSync(file())).toBe(false);
    fs.writeFileSync(file(), JSON.stringify({ requestedAt: new Date().toISOString(), requesterPid: 1 }));
    expect(readTakeOverRequest(dir)).toBeNull();
    expect(fs.existsSync(file())).toBe(false);
  });

  it('clear removes the file and tolerates a missing one', () => {
    writeTakeOverRequest(dir, { requesterPid: process.pid });
    clearTakeOverRequest(dir);
    expect(fs.existsSync(file())).toBe(false);
    expect(() => clearTakeOverRequest(dir)).not.toThrow();
  });
});
