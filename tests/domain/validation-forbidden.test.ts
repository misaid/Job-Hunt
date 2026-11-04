import { describe, expect, it } from 'vitest';
import { assertMessageValid, assertNoteValid, assertSendableText, forbiddenCharactersIn } from '../../src/domain/validation.js';
import { DEFAULT_SETTINGS } from '../../src/config.js';

const settings = DEFAULT_SETTINGS;

function codeOf(fn: () => void): { code?: string; remedy?: string } {
  try { fn(); } catch (err) { return err as { code?: string; remedy?: string }; }
  throw new Error('expected a throw');
}

describe('forbiddenCharactersIn', () => {
  it('lists distinct forbidden characters in order', () => {
    expect(forbiddenCharactersIn('a [b] <c> {d}')).toEqual(['[', ']', '<', '>', '{', '}']);
    expect(forbiddenCharactersIn('plain text, 3 < 4? no')).toEqual(['<']);
    expect(forbiddenCharactersIn('[[x]]')).toEqual(['[', ']']);
  });
  it('catches fullwidth look-alikes via NFKC', () => {
    expect(forbiddenCharactersIn('［x］')).toEqual(['[', ']']);
  });
  it('returns nothing for clean text', () => {
    expect(forbiddenCharactersIn('Hello Dana')).toEqual([]);
  });
});

describe('forbidden characters on validators', () => {
  it('assertMessageValid rejects brackets and angle brackets', () => {
    for (const text of ['Hi [name]', 'Hi <3']) {
      const err = codeOf(() => assertMessageValid({ text, personId: 'p', settings, priorMessages: [] }));
      expect(err.code).toBe('FORBIDDEN_CHARACTERS');
    }
  });
  it('assertNoteValid rejects braces and names them in the remedy', () => {
    const err = codeOf(() => assertNoteValid('Hi {x}', settings));
    expect(err.code).toBe('FORBIDDEN_CHARACTERS');
    expect(err.remedy).toContain('{');
    expect(err.remedy).toContain('}');
  });
  it('assertSendableText checks forbidden characters before placeholders', () => {
    expect(codeOf(() => assertSendableText('Hi [name]', 'message')).code).toBe('FORBIDDEN_CHARACTERS');
    expect(() => assertSendableText('Hi Dana', 'message')).not.toThrow();
  });
  it('clean text passes', () => {
    expect(() => assertNoteValid('Hi Dana, would love to connect.', settings)).not.toThrow();
    expect(() => assertMessageValid({ text: 'Hi Dana', personId: 'p', settings, priorMessages: [] })).not.toThrow();
  });
});

describe('look-alike brackets NFKC does not fold', () => {
  const LOOK_ALIKES = ['〈', '〉', '〈', '〉', '⟨', '⟩', '‹', '›', '【', '】', '❬', '❭', '❮', '❯'];
  for (const ch of LOOK_ALIKES) {
    it(`refuses U+${ch.codePointAt(0)!.toString(16).toUpperCase()} and reports it as found`, () => {
      expect(forbiddenCharactersIn(`Hi ${ch}Dana`)).toEqual([ch]);
      const err = codeOf(() => assertMessageValid({ text: `Hi ${ch}Dana`, personId: 'p', settings, priorMessages: [] })) as { code?: string; message?: string };
      expect(err.code).toBe('FORBIDDEN_CHARACTERS');
      expect(err.message).toContain(ch);
      expect(codeOf(() => assertNoteValid(`Hi ${ch}`, settings)).code).toBe('FORBIDDEN_CHARACTERS');
      expect(codeOf(() => assertSendableText(`Hi ${ch}`, 'message')).code).toBe('FORBIDDEN_CHARACTERS');
    });
  }
  it('still folds fullwidth ＜ ＞ ｛ ｝ to their ASCII brackets', () => {
    expect(forbiddenCharactersIn('＜x＞ ｛y｝')).toEqual(['<', '>', '{', '}']);
    for (const ch of ['＜', '＞', '｛', '｝']) {
      expect(codeOf(() => assertSendableText(`Hi ${ch}`, 'message')).code).toBe('FORBIDDEN_CHARACTERS');
    }
  });
  it('catches < hidden under a combining overlay that NFKC composes away', () => {
    expect(forbiddenCharactersIn('a ≮ b')).toEqual(['<']);
  });
  it('reports each look-alike once, in order', () => {
    expect(forbiddenCharactersIn('⟨x⟩ ⟨y⟩')).toEqual(['⟨', '⟩']);
  });
});

describe('placeholder styles without brackets', () => {
  it('reaches UNRESOLVED_PLACEHOLDER for %token% and __token__', async () => {
    const { assertNoUnresolvedPlaceholders, unresolvedPlaceholders, messageProblems } = await import('../../src/domain/validation.js');
    expect(unresolvedPlaceholders('Hi %first_name%, is __company__ hiring? %Role%')).toEqual(['%first_name%', '%Role%', '__company__']);
    expect(() => assertNoUnresolvedPlaceholders('Hi %first_name%', 'message')).toThrowError(expect.objectContaining({ code: 'UNRESOLVED_PLACEHOLDER' }));
    const settings = { messageMaxChars: 1900, noteMaxChars: 300 } as never;
    const problems = messageProblems({ text: 'Hi %first_name%, quick question', personId: 'p', settings, priorMessages: [] });
    expect(problems.map((p) => p.code)).toEqual(['UNRESOLVED_PLACEHOLDER']);
  });

  it('leaves ordinary percentages and underscores alone', async () => {
    const { unresolvedPlaceholders } = await import('../../src/domain/validation.js');
    expect(unresolvedPlaceholders('We grew 50% and then 20% (the name_of_it is __init__)')).toEqual([]);
  });

  it('refuses the extra look-alike brackets', async () => {
    const { forbiddenCharactersIn } = await import('../../src/domain/validation.js');
    for (const ch of ['❴', '❵', '⟦', '⟧', '⟪', '⟫', '《', '》', '«', '»']) {
      expect([ch, forbiddenCharactersIn(`Hi ${ch}Dana`)]).toEqual([ch, [ch]]);
    }
  });
});
