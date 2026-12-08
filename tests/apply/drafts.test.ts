import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertDraftReady, buildDraftRequestPayload, capText } from '../../src/apply/drafts.js';
import { recordHumanized } from '../../src/humanize/ledger.js';
import { AppError } from '../../src/errors.js';
import type { Store } from '../../src/store/repository.js';

const field = { id: 'q1', label: 'Why this company?', type: 'textarea', required: true, maxLength: 500 };
const job = { title: 'PM', company: 'Acme', url: 'https://x', jd: 'A'.repeat(5000) };

describe('capText', () => {
  it('returns trimmed text when within the cap', () => {
    expect(capText('  hello  ', 10)).toBe('hello');
    expect(capText(undefined as unknown as string, 10)).toBe('');
  });
  it('caps to exactly max chars and ellipsizes', () => {
    const out = capText('x'.repeat(5000), 100);
    expect(out.length).toBe(100);
    expect(out.endsWith('…')).toBe(true);
  });
});

describe('buildDraftRequestPayload', () => {
  it('caps jd snippet, strips empties, and sets constraints', () => {
    const p = buildDraftRequestPayload({ field, job, profileFacts: ['Built X', '', '  ', 'Shipped Y'], resumeBullets: ['Led Z'] });
    expect(p.job.jdSnippet.length).toBeLessThanOrEqual(2000);
    expect(p.context.profileFacts).toEqual(['Built X', 'Shipped Y']);
    expect(p.context.resumeBullets).toEqual(['Led Z']);
    expect(p.constraints).toEqual({ factualOnly: true, noInvention: true, humanizeRequired: true, tone: 'concise_human' });
    expect(p.fieldId).toBe('q1');
    expect(p.fieldLabel).toBe('Why this company?');
    expect(p.fieldType).toBe('textarea');
    expect(p.required).toBe(true);
    expect(p.maxLength).toBe(500);
    expect(p.job).toMatchObject({ title: 'PM', company: 'Acme', url: 'https://x' });
  });

  it('caps lists at 12 facts and 8 bullets', () => {
    const p = buildDraftRequestPayload({
      field, job,
      profileFacts: Array.from({ length: 20 }, (_, i) => `fact ${i}`),
      resumeBullets: Array.from({ length: 20 }, (_, i) => `bullet ${i}`),
    });
    expect(p.context.profileFacts).toHaveLength(12);
    expect(p.context.resumeBullets).toHaveLength(8);
    expect(p.context.profileFacts[0]).toBe('fact 0');
  });

  it('caps the cover letter excerpt at 800 and omits it when absent or blank', () => {
    const withLetter = buildDraftRequestPayload({ field, job, profileFacts: [], resumeBullets: [], coverLetterExcerpt: 'c'.repeat(3000) });
    expect(withLetter.context.coverLetterExcerpt?.length).toBe(800);
    const without = buildDraftRequestPayload({ field, job, profileFacts: [], resumeBullets: [] });
    expect('coverLetterExcerpt' in without.context).toBe(false);
    const blank = buildDraftRequestPayload({ field, job, profileFacts: [], resumeBullets: [], coverLetterExcerpt: '   ' });
    expect('coverLetterExcerpt' in blank.context).toBe(false);
  });

  it('omits undefined optional keys and passes jobId/applicationId through', () => {
    const { maxLength: _m, ...noMax } = field;
    const bare = buildDraftRequestPayload({ field: noMax, job, profileFacts: [], resumeBullets: [] });
    expect(Object.keys(bare).sort()).toEqual(['constraints', 'context', 'fieldId', 'fieldLabel', 'fieldType', 'job', 'required']);
    const linked = buildDraftRequestPayload({ field, job, profileFacts: [], resumeBullets: [], jobId: 'job_1', applicationId: 'app_1' });
    expect(linked.jobId).toBe('job_1');
    expect(linked.applicationId).toBe('app_1');
  });

  it('is assignable straight to Store.enqueueApplyDraftRequest', () => {
    const p: Parameters<Store['enqueueApplyDraftRequest']>[0] = buildDraftRequestPayload({ field, job, profileFacts: [], resumeBullets: [] });
    expect(p.fieldId).toBe('q1');
  });

  it('contains only the listed fields (no stray input keys leak)', () => {
    const p = buildDraftRequestPayload({
      field: { ...field, token: 'secret' } as typeof field,
      job: { ...job, apiKey: 'secret' } as typeof job,
      profileFacts: [], resumeBullets: [],
    });
    expect(JSON.stringify(p)).not.toContain('secret');
  });
});

describe('assertDraftReady', () => {
  let dir: string;
  const deps = (requireHumanizer = true) => ({ config: { jobhuntDir: dir, requireHumanizer } });
  const codeOf = (fn: () => unknown): string | undefined => {
    try { fn(); } catch (e) { return e instanceof AppError ? e.code : 'other'; }
    return undefined;
  };

  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drafts-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it('throws HUMANIZER_REQUIRED for text not in the ledger', () => {
    expect(codeOf(() => assertDraftReady(deps(), 'I like building reliable systems at scale.'))).toBe('HUMANIZER_REQUIRED');
  });

  it('passes humanized text and returns it trimmed', () => {
    const text = 'I like building reliable systems at scale.';
    recordHumanized(dir, [text]);
    expect(assertDraftReady(deps(), `  ${text}\n`)).toBe(text);
  });

  it('bypasses the ledger when requireHumanizer is false', () => {
    expect(assertDraftReady(deps(false), '  Not humanized at all.  ')).toBe('Not humanized at all.');
  });

  it('rejects empty text with INVALID_INPUT', () => {
    expect(codeOf(() => assertDraftReady(deps(false), '   '))).toBe('INVALID_INPUT');
    expect(codeOf(() => assertDraftReady(deps(false), undefined as unknown as string))).toBe('INVALID_INPUT');
  });

  it('rejects unresolved [placeholders] with INVALID_INPUT', () => {
    const text = 'I would love to join [Company] because of the mission.';
    recordHumanized(dir, [text]);
    expect(codeOf(() => assertDraftReady(deps(false), text))).toBe('INVALID_INPUT');
    expect(codeOf(() => assertDraftReady(deps(), text))).toBe('INVALID_INPUT');
  });

  it('rejects text over maxLength with INVALID_INPUT instead of truncating', () => {
    const text = 'x'.repeat(101);
    recordHumanized(dir, [text]);
    expect(codeOf(() => assertDraftReady(deps(), text, 100))).toBe('INVALID_INPUT');
    expect(assertDraftReady(deps(), text, 101)).toBe(text);
    expect(assertDraftReady(deps(), text)).toBe(text);
  });
});
