import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildStandbyDeps, type MutableDeps } from '../../src/deps.js';
import { loadConfig } from '../../src/config.js';
import { isHumanized } from '../../src/humanize/ledger.js';
import { claudeDraftFn } from '../../src/scheduler/production-draft.js';
import type { AppError } from '../../src/errors.js';

let dir: string;
let deps: MutableDeps;
let personId: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prod-draft-'));
  deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir, JOBHUNT_DIR: dir, JOBHUNT_REQUIRE_HUMANIZER: '1' }));
  deps.store.saveProfile({ headline: 'Engineer', summary: 'Builds things', skills: [], targetRoles: [], proofPoints: [] });
  personId = deps.store.upsertPerson({
    profileSlug: 'dana', name: 'Dana Reed', headline: 'Engineer', company: 'Acme',
    profileUrl: 'https://www.linkedin.com/in/dana', degree: 1,
  }).id;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('claudeDraftFn', () => {
  it('records a scheduled_draft usage event when the runner reports usage', async () => {
    const runner = async (_p: string, o: { onUsage?: (u: unknown) => void }) => {
      o.onUsage?.({ inputTokens: 5, outputTokens: 6, cacheCreationTokens: 7, cacheReadTokens: 8, costUsd: 0.1, model: 'claude-sonnet-5-5', durationMs: 9, apiDurationMs: 4 });
      return 'Hi Dana.';
    };
    await claudeDraftFn(deps, runner as never)(personId, 'first_message');
    const lines = fs.readFileSync(path.join(dir, 'usage.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(lines.map((l) => l.purpose)).toEqual(['scheduled_draft', 'humanize']);
    expect(lines[0]).toMatchObject({ kind: 'claude_cli', purpose: 'scheduled_draft', outcome: 'ok', attempt: 1, personId, inputTokens: 5, outputTokens: 6 });
    expect(JSON.stringify(lines[0])).not.toContain('Hi Dana');
  });

  it('prompts with the outreach context and returns the trimmed draft', async () => {
    const runner = vi.fn(async () => '  Hi Dana, great work at Acme.\n');
    const draft = await claudeDraftFn(deps, runner)(personId, 'first_message');
    expect(draft).toBe('Hi Dana, great work at Acme.');
    const [prompt, opts] = runner.mock.calls[0] as unknown as [string, { timeoutMs: number }];
    expect(prompt).toContain('Draft a LinkedIn first message for Dana Reed');
    expect(opts.timeoutMs).toBeGreaterThan(0);
  });

  it('makes a second call that applies the humanizer rules and returns the rewrite, recorded in the ledger', async () => {
    const runner = vi.fn(async (prompt: string) => (prompt.includes('Humanizer rules:') ? 'Hi Dana, saw your Acme work.' : 'Hi Dana, great work at Acme.'));
    const draft = await claudeDraftFn(deps, runner)(personId, 'first_message');
    expect(runner).toHaveBeenCalledTimes(2);
    expect(draft).toBe('Hi Dana, saw your Acme work.');
    expect(isHumanized(dir, draft)).toBe(true);
  });

  it('returns the original, unrecorded, when the humanizer pass fails', async () => {
    const runner = vi.fn(async (prompt: string) => {
      if (prompt.includes('Humanizer rules:')) throw new Error('claude exited');
      return 'Hi Dana, great work at Acme.';
    });
    const draft = await claudeDraftFn(deps, runner)(personId, 'first_message');
    expect(draft).toBe('Hi Dana, great work at Acme.');
    expect(isHumanized(dir, draft)).toBe(false);
  });

  it('holds the rewrite to the connection note limit for a connection note', async () => {
    deps.store.updateSettings({ noteMaxChars: 20 });
    const runner = vi.fn(async (prompt: string) => (prompt.includes('Humanizer rules:') ? 'x'.repeat(25) : 'Hi Dana.'));
    const draft = await claudeDraftFn(deps, runner)(personId, 'connection_note');
    expect(draft).toBe('Hi Dana.');
    expect(isHumanized(dir, 'x'.repeat(25))).toBe(false);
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
