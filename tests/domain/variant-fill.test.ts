import { describe, expect, it } from 'vitest';
import { fillVariantTemplate } from '../../src/domain/variant-fill.js';

const dana = { personName: 'Dana Reed', company: 'Acme', roleTitle: 'Staff Engineer' };

describe('fillVariantTemplate', () => {
  it('fills name, company and role from the person and campaign', () => {
    expect(fillVariantTemplate('Hi [Name], I saw [Company] is hiring a [Role].', dana)).toEqual({
      text: 'Hi Dana, I saw Acme is hiring a Staff Engineer.',
      unfilled: [],
    });
  });

  it('matches tokens case-insensitively and with inner spaces', () => {
    expect(fillVariantTemplate('Hi [ name ], [COMPANY] and [ role ]', dana)).toEqual({
      text: 'Hi Dana, Acme and Staff Engineer',
      unfilled: [],
    });
  });

  it('fills [Full Name] with the whole name and [First Name] / [Last Name] with its parts', () => {
    expect(fillVariantTemplate('[Full Name]', dana).text).toBe('Dana Reed');
    expect(fillVariantTemplate('[First Name] [Last Name]', dana).text).toBe('Dana Reed');
  });

  it('fills the other vocabulary words the validator recognises', () => {
    expect(
      fillVariantTemplate('[Company Name] / [Job Title] / [Position] / [Title]', dana),
    ).toEqual({ text: 'Acme / Staff Engineer / Staff Engineer / Staff Engineer', unfilled: [] });
  });

  it('leaves an unknown token in place and lists it', () => {
    expect(fillVariantTemplate('Hi [Name], any [Mutual Friend] in common?', dana)).toEqual({
      text: 'Hi Dana, any [Mutual Friend] in common?',
      unfilled: ['[Mutual Friend]'],
    });
  });

  it('leaves [Company] and lists it when the campaign has no company', () => {
    expect(
      fillVariantTemplate('Hi [Name], I saw [Company] is hiring.', { ...dana, company: null }),
    ).toEqual({ text: 'Hi Dana, I saw [Company] is hiring.', unfilled: ['[Company]'] });
  });

  it('leaves [Role] and lists it when the campaign has no role', () => {
    expect(
      fillVariantTemplate('A [Role] at [Company]', { ...dana, roleTitle: null }),
    ).toEqual({ text: 'A [Role] at Acme', unfilled: ['[Role]'] });
  });

  it('treats a blank company as missing', () => {
    expect(fillVariantTemplate('[Company]', { ...dana, company: '  ' })).toEqual({
      text: '[Company]',
      unfilled: ['[Company]'],
    });
  });

  it('uses the first whitespace-separated token of the name as the first name', () => {
    expect(fillVariantTemplate('Hi [Name]', { ...dana, personName: '  Mary   Jane Watson ' }).text).toBe('Hi Mary');
  });

  it('leaves [Last Name] unfilled for a single-word name', () => {
    expect(fillVariantTemplate('Hi [Name] [Last Name]', { ...dana, personName: 'Cher' })).toEqual({
      text: 'Hi Cher [Last Name]',
      unfilled: ['[Last Name]'],
    });
  });

  it('replaces every occurrence and de-duplicates unfilled in order of appearance', () => {
    expect(
      fillVariantTemplate('[Zed] [Name] [Company] [Zed] [Company] [Alpha]', { ...dana, company: null }),
    ).toEqual({
      text: '[Zed] Dana [Company] [Zed] [Company] [Alpha]',
      unfilled: ['[Zed]', '[Company]', '[Alpha]'],
    });
  });

  it('reports other placeholder styles the validator would refuse', () => {
    expect(fillVariantTemplate('Hi {{first_name}}, {Name}', dana)).toEqual({
      text: 'Hi {{first_name}}, {Name}',
      unfilled: ['{{first_name}}', '{Name}'],
    });
  });

  it('inserts values literally, including dollar sequences', () => {
    expect(fillVariantTemplate('[Company]', { ...dana, company: 'A$&B $1 Inc' }).text).toBe('A$&B $1 Inc');
  });

  it('returns text with no tokens unchanged', () => {
    expect(fillVariantTemplate('Hello there.', dana)).toEqual({ text: 'Hello there.', unfilled: [] });
  });
});
