import { describe, expect, it } from 'vitest';
import { canReview, describeActionError, draftSeed, READONLY_TEXT } from '@/lib/compose';
import { ApiError, errorMessageFrom } from '@/lib/api';
import type { DraftCheck, ReadAndDraftResult } from '../../src/shared/api-contract';

const clean: DraftCheck = { ok: true, problems: [], charCount: 146, limit: 1900 };

describe('canReview', () => {
  it('is enabled for a clean check', () => {
    expect(canReview(clean, false)).toEqual({ enabled: true, reason: null });
  });
  it('is disabled with the server message for brackets', () => {
    const check: DraftCheck = { ok: false, charCount: 10, limit: 1900, problems: [{ code: 'FORBIDDEN_CHARACTERS', message: 'Remove [ ] from the message' }] };
    expect(canReview(check, false)).toEqual({ enabled: false, reason: 'Remove [ ] from the message' });
  });
  it('says the message is empty for a blank draft', () => {
    const check: DraftCheck = { ok: false, charCount: 0, limit: 1900, problems: [{ code: 'EMPTY', message: 'Draft is empty' }] };
    expect(canReview(check, false)).toEqual({ enabled: false, reason: 'Message is empty' });
  });
  it('is disabled while the browser is busy', () => {
    expect(canReview(clean, true)).toEqual({ enabled: false, reason: 'Browser is busy' });
  });
  it('waits for the first check', () => {
    expect(canReview(null, false).enabled).toBe(false);
  });
});

describe('describeActionError', () => {
  it('maps a read-only answer', () => {
    expect(describeActionError(new ApiError('start the MCP to use this', 'DASHBOARD_READONLY', undefined))).toMatchObject({ kind: 'readonly', text: READONLY_TEXT });
  });
  it('maps an ambiguous send to a no-retry message', () => {
    const e = describeActionError(new ApiError('Send outcome unknown', 'AMBIGUOUS_WRITE', 'Do not retry this approval. Check LinkedIn manually.'));
    expect(e.kind).toBe('ambiguous');
    expect(e.text).toContain('Do not retry this approval.');
  });
  it('requires a new review for stale or approval errors', () => {
    expect(describeActionError(new ApiError('changed', 'REVIEW_STALE', undefined)).kind).toBe('stale');
    expect(describeActionError(new ApiError('expired', 'APPROVAL_EXPIRED', undefined)).kind).toBe('stale');
  });
  it('falls back to the message', () => {
    expect(describeActionError(new Error('boom'))).toMatchObject({ kind: 'other', text: 'boom' });
  });
});

describe('draftSeed', () => {
  const result: ReadAndDraftResult = {
    messages: [{ direction: 'in', text: 'Tell me more' }], sentiment: 'positive', draft: 'Thanks Dana', check: clean, humanized: true,
  };
  it('seeds the editor with the draft and the returned check when nothing changed meanwhile', () => {
    expect(draftSeed(result, 3, 3, false)).toEqual({ text: 'Thanks Dana', check: clean });
  });
  it('ignores a late draft once the owner has edited since the request started', () => {
    expect(draftSeed(result, 3, 4, false)).toBeNull();
  });
  it('never seeds while a review or send has the text locked', () => {
    expect(draftSeed(result, 3, 3, true)).toBeNull();
  });
});

describe('errorMessageFrom', () => {
  it('shows the JSON error field, not the payload', () => {
    expect(errorMessageFrom('{"error":"dashboard error"}', 500)).toBe('Dashboard error');
    expect(errorMessageFrom('{"error":"x broke","remedy":"Try later."}', 500)).toBe('X broke. Try later.');
  });
  it('falls back to short plain text, then to a generic line', () => {
    expect(errorMessageFrom('not found', 404)).toBe('not found');
    expect(errorMessageFrom('<html>boom</html>', 502)).toContain('HTTP 502');
    expect(errorMessageFrom('', 500)).toContain('HTTP 500');
  });
});
