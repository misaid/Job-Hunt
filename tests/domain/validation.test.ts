import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../src/config.js';
import { assertMessageValid, assertNoteValid, normalizeMessage } from '../../src/domain/validation.js';

const settings = DEFAULT_SETTINGS;

describe('normalizeMessage', () => {
  it('collapses whitespace so cosmetic differences are ignored', () => {
    expect(normalizeMessage('Hi   Dana,\n\nthanks!')).toBe('Hi Dana, thanks!');
    expect(normalizeMessage('  Hi Dana, thanks!  ')).toBe('Hi Dana, thanks!');
  });
});

describe('assertNoteValid', () => {
  it('accepts a note at the limit and rejects one over it', () => {
    expect(() => assertNoteValid('x'.repeat(settings.noteMaxChars), settings)).not.toThrow();
    try {
      assertNoteValid('x'.repeat(settings.noteMaxChars + 1), settings);
      throw new Error('expected a throw');
    } catch (err) {
      expect((err as { code?: string }).code).toBe('INVALID_INPUT');
      expect((err as Error).message).toMatch(/note is 301 characters/);
    }
  });

  it('accepts an undefined or empty note', () => {
    expect(() => assertNoteValid(undefined, settings)).not.toThrow();
    expect(() => assertNoteValid('   ', settings)).not.toThrow();
  });
});

describe('assertMessageValid', () => {
  it('rejects empty text and text over the limit', () => {
    expect(() => assertMessageValid({ text: '  ', personId: 'per_1', settings, priorMessages: [] })).toThrowError(/message is empty/);
    expect(() => assertMessageValid({ text: 'y'.repeat(settings.messageMaxChars + 1), personId: 'per_1', settings, priorMessages: [] }))
      .toThrowError(/message is/);
  });

  it('rejects a message that duplicates an earlier one modulo whitespace', () => {
    try {
      assertMessageValid({ text: 'Hi Dana,\nthanks!', personId: 'per_1', settings, priorMessages: ['Hi   Dana, thanks!'] });
      throw new Error('expected a throw');
    } catch (err) {
      expect((err as { code?: string }).code).toBe('DUPLICATE_MESSAGE');
    }
  });

  it('accepts a genuinely new message', () => {
    expect(() => assertMessageValid({
      text: 'Hi Dana, following up on the platform role.',
      personId: 'per_1', settings, priorMessages: ['Hi Dana, thanks!'],
    })).not.toThrow();
  });
});
