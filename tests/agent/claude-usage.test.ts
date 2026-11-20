import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  draftReply, parseCliUsage, personalizeVariant, type ClaudeRunner, type ClaudeUsage, type DraftInput, type PersonalizeInput,
} from '../../src/agent/claude-draft.js';
import { readUsage } from '../../src/usage/log.js';

const ENVELOPE = '{"duration_ms":3100,"duration_api_ms":2374,"total_cost_usd":0.5,"usage":{"input_tokens":2,"cache_creation_input_tokens":140688,"cache_read_input_tokens":0,"output_tokens":4},"modelUsage":{"claude-sonnet-5-5":{}},"result":"ok"}';

const input: DraftInput = {
  person: { name: 'Dana Whitfield', headline: 'Engineering Manager', company: 'Acme' },
  campaign: null,
  profile: null,
  conversation: { messages: [{ direction: 'in', text: 'SECRET prompt text from the thread' }], sentiment: null },
  limits: { messageMaxChars: 300 },
};

const usage = (over: Partial<ClaudeUsage> = {}): ClaudeUsage => ({
  inputTokens: 10, outputTokens: 20, cacheCreationTokens: 30, cacheReadTokens: 40,
  costUsd: 0.25, model: 'claude-sonnet-5-5', durationMs: 1500, apiDurationMs: 1200, ...over,
});

const good = JSON.stringify({ draft: 'Happy to, Dana.', sentiment: 'positive' });
const bad = JSON.stringify({ draft: 'Hi [name]', sentiment: 'positive' });

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-usage-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const events = () => readUsage(dir, '1970-01-01T00:00:00.000Z');

describe('parseCliUsage', () => {
  it('parseCliUsage reads tokens, cost, model and durations from a real envelope', () => {
    expect(parseCliUsage(ENVELOPE)).toEqual({
      inputTokens: 2, outputTokens: 4, cacheCreationTokens: 140688, cacheReadTokens: 0,
      costUsd: 0.5, model: 'claude-sonnet-5-5', durationMs: 3100, apiDurationMs: 2374,
    });
  });

  it('returns null for an envelope without usage', () => {
    expect(parseCliUsage('{"result":"ok"}')).toBeNull();
    expect(parseCliUsage('not json')).toBeNull();
  });
});

describe('claude CLI usage events', () => {
  it('a runner that calls onUsage produces one claude_cli event per attempt with attempt 1 then 2 on a retry', async () => {
    const answers = [bad, good];
    const run: ClaudeRunner = async (_p, o) => {
      o.onUsage?.(usage());
      return answers.shift()!;
    };
    await draftReply(input, run, { usage: { dataDir: dir, purpose: 'reply_draft', personId: 'p1', campaignId: 'c1' } });
    const got = events();
    expect(got).toHaveLength(2);
    expect(got.map((e) => (e as { attempt: number }).attempt)).toEqual([1, 2]);
    expect(got[0]).toMatchObject({
      kind: 'claude_cli', outcome: 'ok', purpose: 'reply_draft', model: 'claude-sonnet-5-5',
      inputTokens: 10, outputTokens: 20, cacheCreationTokens: 30, cacheReadTokens: 40,
      costUsd: 0.25, durationMs: 1500, apiDurationMs: 1200, personId: 'p1', campaignId: 'c1',
    });
  });

  it('a runner that throws produces an event with outcome error and zero tokens', async () => {
    const run: ClaudeRunner = async () => { throw new Error('claude exited with code 1'); };
    await expect(
      personalizeVariant(
        { ...input, template: 't', filled: 'f' } as PersonalizeInput,
        run,
        { usage: { dataDir: dir, purpose: 'personalize', personId: 'p1' } },
      ),
    ).rejects.toThrow();
    const got = events();
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({
      kind: 'claude_cli', outcome: 'error', purpose: 'personalize', attempt: 1,
      inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, costUsd: null,
    });
  });

  it('records a timeout when the runner never answers', async () => {
    const run: ClaudeRunner = () => new Promise<string>(() => { /* never */ });
    await expect(
      draftReply(input, run, { timeoutMs: 10, usage: { dataDir: dir, purpose: 'reply_draft' } }),
    ).rejects.toThrow();
    expect(events()[0]).toMatchObject({ outcome: 'timeout', attempt: 1, inputTokens: 0 });
  });

  it('a plain string runner produces no event', async () => {
    await draftReply(input, async () => good, { usage: { dataDir: dir, purpose: 'reply_draft' } });
    expect(events()).toEqual([]);
  });

  it('records nothing when usage is not passed', async () => {
    const run: ClaudeRunner = async (_p, o) => { o.onUsage?.(usage()); return good; };
    await draftReply(input, run);
    expect(fs.existsSync(path.join(dir, 'usage.log'))).toBe(false);
  });

  it('the log contains the purpose and personId but not the prompt or the draft text', async () => {
    const run: ClaudeRunner = async (_p, o) => { o.onUsage?.(usage()); return good; };
    await draftReply(input, run, { usage: { dataDir: dir, purpose: 'reply_draft', personId: 'person-42' } });
    const raw = fs.readFileSync(path.join(dir, 'usage.log'), 'utf8');
    expect(raw).toContain('reply_draft');
    expect(raw).toContain('person-42');
    expect(raw).not.toContain('SECRET');
    expect(raw).not.toContain('Happy to, Dana');
    expect(raw).not.toContain('Dana Whitfield');
  });
});
