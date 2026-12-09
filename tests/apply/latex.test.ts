import { describe, expect, it } from 'vitest';
import { coverLetterFromTex, resumeBulletsFromTex, texToPlain } from '../../src/apply/latex.js';

describe('texToPlain', () => {
  it('unwraps formatting commands, nested ones and links', () => {
    expect(texToPlain('Built \\textbf{\\textit{fast}} APIs, see \\href{https://x.dev}{the repo}.')).toBe('Built fast APIs, see the repo.');
  });

  it('turns escapes into the literal characters and drops comments', () => {
    expect(texToPlain('Cut cost by 65\\% \\& time by \\$2k % private note\nnext')).toBe('Cut cost by 65% & time by $2k\nnext');
  });

  it('keeps a literal percent sign that follows an escaped one and a real comment', () => {
    expect(texToPlain('80\\% coverage % trailing')).toBe('80% coverage');
  });

  it('maps line breaks, tildes, dashes and quotes', () => {
    expect(texToPlain("Regards,\\\\\nA~B -- ``ok''")).toBe('Regards,\nA B - "ok"');
  });

  it('strips unknown commands and stray braces', () => {
    expect(texToPlain('\\vspace{-2pt}\\small{Hello} \\foo[bar]{baz}')).toBe('Hello baz');
  });
});

describe('resumeBulletsFromTex', () => {
  const tex = [
    '\\newcommand{\\resumeItem}[1]{\\item\\small{#1}}',
    '\\begin{document}',
    '\\resumeItemListStart',
    '  \\resumeItem{Designed \\textbf{user access} for \\textbf{500} students, with SSO}',
    '  \\resumeItem{Cut a workflow by 65\\% with {nested {braces}} kept}',
    '  \\resumeSubItem{Led a team of eight}',
    '\\resumeItemListEnd',
    '\\end{document}',
  ].join('\n');

  it('reads resumeItem and resumeSubItem from the document body only', () => {
    expect(resumeBulletsFromTex(tex)).toEqual([
      'Designed user access for 500 students, with SSO',
      'Cut a workflow by 65% with nested braces kept',
      'Led a team of eight',
    ]);
  });

  it('ignores items in a commented-out line', () => {
    const t = '\\begin{document}\n% \\resumeItem{Old bullet}\n\\resumeItem{Kept}\n\\end{document}';
    expect(resumeBulletsFromTex(t)).toEqual(['Kept']);
  });

  it('falls back to plain \\item lines when no resume macros exist', () => {
    const t = '\\begin{document}\n\\begin{itemize}\n\\item Wrote \\textbf{tests}\n\\item Shipped it\n\\end{itemize}\n\\end{document}';
    expect(resumeBulletsFromTex(t)).toEqual(['Wrote tests', 'Shipped it']);
  });

  it('returns nothing for an unbalanced macro instead of throwing', () => {
    expect(resumeBulletsFromTex('\\begin{document}\n\\resumeItem{never closed')).toEqual([]);
  });

  it('returns every bullet; the caller applies its own cap', () => {
    const many = Array.from({ length: 50 }, (_, i) => `\\resumeItem{Bullet ${i}}`).join('\n');
    expect(resumeBulletsFromTex(`\\begin{document}\n${many}`).length).toBe(50);
  });
});

describe('coverLetterFromTex', () => {
  const tex = [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\begin{center}',
    '  \\textbf{\\Large Dana Doe} \\\\ \\vspace{2pt}',
    '  \\href{mailto:d@x.dev}{d@x.dev}',
    '\\end{center}',
    '\\vspace{10pt}',
    'Dear Hiring Manager,',
    '',
    'I cut a workflow by 65\\%.',
    '',
    'Regards,\\\\',
    'Dana Doe',
    '\\end{document}',
  ].join('\n');

  it('returns the letter without the header block or preamble', () => {
    expect(coverLetterFromTex(tex)).toBe('Dear Hiring Manager,\n\nI cut a workflow by 65%.\n\nRegards,\nDana Doe');
  });

  it('returns undefined when there is no document body text', () => {
    expect(coverLetterFromTex('\\begin{document}\\end{document}')).toBeUndefined();
  });
});
