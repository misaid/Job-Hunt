import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runCli } from '../../src/cli/main.js';
import { fakeIo } from './helpers.js';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-clients-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('jobhunt clients', () => {
  it('lists, rotates and revokes through the same code as npm run clients, never printing tokens on list', async () => {
    const env = { LINKEDIN_MCP_DATA_DIR: dir };
    const list = fakeIo({ env });
    expect(await runCli(['clients', 'list'], list)).toBe(0);
    expect(list.outLines.join('\n')).toMatch(/claude\s+active/);

    const rotate = fakeIo({ env });
    expect(await runCli(['clients', 'rotate', 'muse'], rotate)).toBe(0);
    const token = rotate.outLines.find((line) => /^[A-Za-z0-9_-]{20,}$/.test(line));
    expect(token).toBeDefined();

    const after = fakeIo({ env });
    await runCli(['clients', 'list'], after);
    expect(after.outLines.join('\n')).not.toContain(token);

    const revoke = fakeIo({ env });
    expect(await runCli(['clients', 'revoke', 'codex'], revoke)).toBe(0);
    const final = fakeIo({ env });
    await runCli(['clients', 'list'], final);
    expect(final.outLines.join('\n')).toMatch(/codex\s+revoked/);
  });

  it('prints usage to err and exits 2 for a bad subcommand', async () => {
    const io = fakeIo({ env: { LINKEDIN_MCP_DATA_DIR: dir } });
    expect(await runCli(['clients', 'rotate', 'nobody'], io)).toBe(2);
    expect(io.errLines.join('\n')).toContain('Usage');
  });
});
