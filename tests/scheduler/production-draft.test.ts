import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildStandbyDeps, type MutableDeps } from '../../src/deps.js';
import { loadConfig } from '../../src/config.js';
import { claudeDraftFn } from '../../src/scheduler/production-draft.js';
import type { AppError } from '../../src/errors.js';

let dir: string;
let deps: MutableDeps;
let personId: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prod-draft-'));
  deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }));
  deps.store.saveProfile({ headline: 'Engineer', summary: 'Builds things', skills: [], targetRoles: [], proofPoints: [] });
  personId = deps.store.upsertPerson({
    profileSlug: 'dana', name: 'Dana Reed', headline: 'Engineer', company: 'Acme',
    profileUrl: 'https://www.linkedin.com/in/dana', degree: 1,
  }).id;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('claudeDraftFn', () => {
  it('prompts with the outreach context and returns the trimmed draft', async () => {
    const runner = vi.fn(async () => '  Hi Dana, great work at Acme.\n');
    const draft = await claudeDraftFn(deps, runner)(personId, 'first_message');
    expect(draft).toBe('Hi Dana, great work at Acme.');
    const [prompt, opts] = runner.mock.calls[0] as unknown as [string, { timeoutMs: number }];
    expect(prompt).toContain('Draft a LinkedIn first message for Dana Reed');
    expect(opts.timeoutMs).toBeGreaterThan(0);
  });

  it('throws DRAFT_UNAVAILABLE on empty output', async () => {
    await expect(claudeDraftFn(deps, async () => '   ')(personId, 'first_message')).rejects.toMatchObject({ code: 'DRAFT_UNAVAILABLE' });
  });

  it('wraps a failing runner as DRAFT_UNAVAILABLE', async () => {
    const err = await claudeDraftFn(deps, async () => { throw new Error('claude exited with code 1'); })(personId, 'follow_up').catch((e: AppError) => e);
    expect(err).toMatchObject({ code: 'DRAFT_UNAVAILABLE' });
    expect((err as AppError).message).toContain('claude exited');
  });
});
