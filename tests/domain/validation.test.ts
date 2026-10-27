import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../src/config.js';
import { assertMessageValid, assertNoteValid, assertNoUnresolvedPlaceholders, normalizeMessage } from '../../src/domain/validation.js';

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

  it('refuses a note that still carries a template token', () => {
    // Brackets are now rejected earlier as forbidden characters; the placeholder lock still holds on its own.
    expect(() => assertNoUnresolvedPlaceholders('Hi [name], would love to connect.', 'connection note'))
      .toThrowError(/unfilled placeholder/);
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

  it('locks out unfilled template tokens instead of sending them', () => {
    for (const text of [
      'Hi [name], saw your work at [company].',
      'Hi {{first_name}}, the {{role}} looks great.',
      'Hi [First Name], quick question.',
      'Hi {name}, is {company} hiring?',
    ]) {
      try {
        assertNoUnresolvedPlaceholders(text, 'message');
        throw new Error('expected a throw');
      } catch (err) {
        expect((err as { code?: string }).code).toBe('UNRESOLVED_PLACEHOLDER');
        expect((err as Error).message).toMatch(/unfilled placeholder/);
      }
    }
  });

  it('names every placeholder it found so the draft can be fixed', () => {
    try {
      assertNoUnresolvedPlaceholders('Hi [name], is [role] open at [company]?', 'message');
      throw new Error('expected a throw');
    } catch (err) {
      expect((err as Error).message).toContain('[name]');
      expect((err as Error).message).toContain('[role]');
      expect((err as Error).message).toContain('[company]');
    }
  });

  it('does not trip the placeholder lock on brackets used as ordinary prose', () => {
    expect(() => assertNoUnresolvedPlaceholders('Hi Dana, I saw the [Edmonton] posting and had a question about the team.', 'message'))
      .not.toThrow();
  });
});
