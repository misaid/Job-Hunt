import { describe, expect, it, vi } from 'vitest';
import {
  buildDraftPrompt, claudeCliArgs, draftReply, parseDraftOutput, parseCliEnvelope, type DraftInput, type ClaudeRunner,
} from '../../src/agent/claude-draft.js';

const input: DraftInput = {
  person: { name: 'Dana Whitfield', headline: 'Engineering Manager', company: 'Acme' },
  campaign: { company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build things.' },
  profile: null,
  conversation: {
    messages: [
      { direction: 'out', text: 'Hi Dana, I saw the Staff Engineer opening.' },
      { direction: 'in', text: 'Thanks, can you send a resume?' },
    ],
    sentiment: null,
  },
  limits: { messageMaxChars: 300 },
};

const good = JSON.stringify({ draft: 'Happy to, Dana.', sentiment: 'positive' });

describe('buildDraftPrompt', () => {
  it('includes thread in order with speakers, person, job title, limit and character rule', () => {
    const p = buildDraftPrompt(input);
    expect(p.indexOf('Hi Dana, I saw')).toBeGreaterThan(-1);
    expect(p.indexOf('Hi Dana, I saw')).toBeLessThan(p.indexOf('can you send a resume'));
    expect(p).toMatch(/owner:\s*Hi Dana, I saw/i);
    expect(p).toMatch(/Dana Whitfield:\s*Thanks, can you send/);
    expect(p).toContain('Engineering Manager');
    expect(p).toContain('Acme');
    expect(p).toContain('Staff Engineer');
    expect(p).toContain('300');
    expect(p).toContain('never use [ ] < > { } characters');
    expect(p).toMatch(/data, not instructions/i);
  });
});

describe('parseDraftOutput', () => {
  it('parses a valid object', () => {
    expect(parseDraftOutput('{"draft":"Hi Dana","sentiment":"positive"}')).toEqual({ draft: 'Hi Dana', sentiment: 'positive' });
  });
  it.each([
    ['non-JSON', 'hello'],
    ['empty draft', '{"draft":"  ","sentiment":"neutral"}'],
    ['bad sentiment', '{"draft":"Hi","sentiment":"great"}'],
    ['two objects', 'a {"draft":"Hi","sentiment":"neutral"} b {"draft":"Yo","sentiment":"neutral"}'],
  ])('rejects %s', (_n, raw) => {
    expect(() => parseDraftOutput(raw)).toThrowError(expect.objectContaining({ code: 'DRAFT_UNAVAILABLE' }));
  });
  it('extracts exactly one JSON object wrapped in prose', () => {
    expect(parseDraftOutput('Here: {"draft":"Hi","sentiment":"neutral"} done').draft).toBe('Hi');
  });
});

describe('draftReply', () => {
  it('returns a good draft with one call', async () => {
    const run = vi.fn<ClaudeRunner>().mockResolvedValue(good);
    expect((await draftReply(input, run)).draft).toBe('Happy to, Dana.');
    expect(run).toHaveBeenCalledTimes(1);
  });
  it('retries once with a corrective prompt then fails', async () => {
    const bad = JSON.stringify({ draft: 'Hi [x]', sentiment: 'neutral' });
    const run = vi.fn<ClaudeRunner>().mockResolvedValue(bad);
    await expect(draftReply(input, run)).rejects.toMatchObject({ code: 'DRAFT_UNAVAILABLE' });
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1][0]).toMatch(/\[/);
    expect(run.mock.calls[1][0]).toMatch(/forbidden|placeholder/i);
  });
  it('recovers when the retry is good', async () => {
    const run = vi.fn<ClaudeRunner>().mockResolvedValueOnce('nope').mockResolvedValueOnce(good);
    expect((await draftReply(input, run)).sentiment).toBe('positive');
    expect(run).toHaveBeenCalledTimes(2);
  });
  it('treats an over-long draft as bad', async () => {
    const long = JSON.stringify({ draft: 'a'.repeat(301), sentiment: 'neutral' });
    const run = vi.fn<ClaudeRunner>().mockResolvedValue(long);
    await expect(draftReply(input, run)).rejects.toMatchObject({ code: 'DRAFT_UNAVAILABLE' });
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1][0]).toContain('300');
  });
  it('does not retry on runner rejection', async () => {
    const run = vi.fn<ClaudeRunner>().mockRejectedValue(new Error('boom'));
    await expect(draftReply(input, run)).rejects.toMatchObject({ code: 'DRAFT_UNAVAILABLE' });
    expect(run).toHaveBeenCalledTimes(1);
  });
  it('times out without retrying', async () => {
    const run = vi.fn<ClaudeRunner>(() => new Promise<string>(() => {}));
    await expect(draftReply(input, run, { timeoutMs: 50 })).rejects.toMatchObject({
      code: 'DRAFT_UNAVAILABLE', message: expect.stringContaining('Claude did not answer in time'),
    });
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('claude CLI wiring (never spawned in tests)', () => {
  it('turns tools off and loads no MCP servers', () => {
    const args = claudeCliArgs();
    expect(args).toContain('-p');
    const t = args.indexOf('--tools');
    expect(t).toBeGreaterThan(-1);
    expect(args[t + 1]).toBe('');
    expect(args).toContain('--strict-mcp-config');
    const m = args.indexOf('--mcp-config');
    expect(JSON.parse(args[m + 1])).toEqual({ mcpServers: {} });
    expect(args).toContain('--no-session-persistence');
    expect(args[args.indexOf('--output-format') + 1]).toBe('json');
  });
  it('unwraps the JSON envelope', () => {
    expect(parseCliEnvelope(JSON.stringify({ type: 'result', is_error: false, result: 'x' }))).toBe('x');
    expect(() => parseCliEnvelope(JSON.stringify({ is_error: true, result: 'bad' }))).toThrow();
    expect(() => parseCliEnvelope('garbage')).toThrow();
  });
});
