import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../../src/errors.js';
import { readApplyArtifact, readResumeBullets, resolveApplyArtifacts, slugifyCompany } from '../../src/apply/artifacts.js';

let root: string;
let jobsDir: string;

function job(name: string, files: Record<string, string | Buffer> = {}): string {
  const d = path.join(jobsDir, name);
  fs.mkdirSync(d, { recursive: true });
  for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(d, f), c);
  return d;
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'apply-artifacts-'));
  jobsDir = path.join(root, 'jobs');
  fs.mkdirSync(jobsDir);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

function thrownCode(fn: () => unknown): string | undefined {
  try { fn(); } catch (e) { return e instanceof AppError ? e.code : 'OTHER'; }
  return undefined;
}

describe('slugifyCompany', () => {
  it('lowercases, collapses non-alphanumerics and trims dashes', () => {
    expect(slugifyCompany('  Acme, Inc. ')).toBe('acme-inc');
    expect(slugifyCompany('Foo & Bar!')).toBe('foo-bar');
  });
});

describe('resolveApplyArtifacts', () => {
  it('matches by Store job id even when another folder shares the company', () => {
    job('acme-2026-12-01', { 'posting.md': '# Role\nStore job id: job_other\n', 'a_resume.pdf': 'x' });
    job('acme-2026-12-05', { 'posting.md': '# Role\n**Store job id:** job_target\n', 'Mohamed_Said_resume.pdf': 'x' });
    const r = resolveApplyArtifacts({ jobsDir, jobId: 'job_target', company: 'Acme' });
    expect(r).toMatchObject({ status: 'matched', confidence: 'exact', dir: 'acme-2026-12-05', resumeFile: 'Mohamed_Said_resume.pdf' });
    expect(r.dir).not.toContain('/');
  });

  it('matches case-insensitively on the label and trims', () => {
    job('zeta-2026-01-01', { 'posting.md': '  store JOB id:   job_abc  \n' });
    expect(resolveApplyArtifacts({ jobsDir, jobId: 'job_abc' }).dir).toBe('zeta-2026-01-01');
  });

  it('is ambiguous when two postings carry the same job id', () => {
    job('acme-2026-12-01', { 'posting.md': 'Store job id: job_x' });
    job('acme-2026-12-02', { 'posting.md': 'Store job id: job_x' });
    const r = resolveApplyArtifacts({ jobsDir, jobId: 'job_x' });
    expect(r.status).toBe('ambiguous');
    expect(r.dir).toBeUndefined();
    expect(r.candidates).toHaveLength(2);
  });

  it('matches a company with a single folder', () => {
    job('acme-2026-12-01', { 'Mohamed_Said_resume.pdf': 'x' });
    job('other-2026-12-01');
    expect(resolveApplyArtifacts({ jobsDir, company: 'Acme' })).toMatchObject({ status: 'matched', confidence: 'company', dir: 'acme-2026-12-01' });
  });

  it('only offers a folder that starts with the company name for confirmation, never as a match', () => {
    job('acme-labs-2026-12-01');
    const r = resolveApplyArtifacts({ jobsDir, company: 'Acme' });
    expect(r.status).toBe('ambiguous');
    expect(r.candidates?.map((c) => c.dir)).toEqual(['acme-labs-2026-12-01']);
    expect(resolveApplyArtifacts({ jobsDir, company: 'Acme', jobId: 'job_x' }).status).toBe('ambiguous');
  });

  it('prefers an exact company folder over a folder that merely starts with the name', () => {
    job('acme-labs-2026-12-01');
    job('acme-2026-12-02');
    expect(resolveApplyArtifacts({ jobsDir, company: 'Acme' })).toMatchObject({ status: 'matched', dir: 'acme-2026-12-02' });
  });

  it('never picks latest: two dated folders are ambiguous, newest first', () => {
    job('acme-2026-11-01', { 'x_resume.pdf': 'x' });
    job('acme-2026-12-01', { 'x_resume.pdf': 'x' });
    const r = resolveApplyArtifacts({ jobsDir, company: 'Acme' });
    expect(r.status).toBe('ambiguous');
    expect(r.confidence).toBe('none');
    expect(r.dir).toBeUndefined();
    expect(r.resumeFile).toBeUndefined();
    expect(r.candidates?.map((c) => c.dir)).toEqual(['acme-2026-12-01', 'acme-2026-11-01']);
    expect(r.candidates?.[0]).toEqual({ dir: 'acme-2026-12-01', company: 'acme', date: '2026-12-01' });
  });

  it('returns none when nothing matches or there is nothing to match on', () => {
    job('acme-2026-12-01');
    expect(resolveApplyArtifacts({ jobsDir, company: 'Nope' }).status).toBe('none');
    expect(resolveApplyArtifacts({ jobsDir }).status).toBe('none');
    expect(resolveApplyArtifacts({ jobsDir: path.join(root, 'missing'), company: 'Acme' }).status).toBe('none');
  });

  it('separates resume from cover letter and ignores noise files', () => {
    job('acme-2026-12-01', {
      'Mohamed_Said_resume.pdf': 'x',
      'Mohamed_Said_cover_letter.pdf': 'x',
      'resume.tex': 'x', 'resume.aux': 'x', 'resume.log': 'x', 'resume.out': 'x',
      'cover-letter-body.tex': 'x', 'applied.md': 'x', 'form-answers.md': 'x',
    });
    const r = resolveApplyArtifacts({ jobsDir, company: 'Acme' });
    expect(r.resumeFile).toBe('Mohamed_Said_resume.pdf');
    expect(r.coverLetterFile).toBe('Mohamed_Said_cover_letter.pdf');
  });

  it('accepts generic names and letter.pdf', () => {
    job('a-2026-12-01', { 'resume.pdf': 'x', 'letter.pdf': 'x' });
    const r = resolveApplyArtifacts({ jobsDir, company: 'A' });
    expect(r.resumeFile).toBe('resume.pdf');
    expect(r.coverLetterFile).toBe('letter.pdf');
  });

  it('prefers *_resume.pdf over a generic resume PDF, but never guesses between equals', () => {
    job('a-2026-12-01', { 'resume.pdf': 'x', 'Mohamed_Said_resume.pdf': 'x' });
    expect(resolveApplyArtifacts({ jobsDir, company: 'A' }).resumeFile).toBe('Mohamed_Said_resume.pdf');
    job('b-2026-12-01', { 'resume.pdf': 'x', 'resume-v2.pdf': 'x' });
    const r = resolveApplyArtifacts({ jobsDir, company: 'B' });
    expect(r.status).toBe('matched');
    expect(r.resumeFile).toBeUndefined();
    expect(r.reason).toMatch(/several resume PDFs/);
  });

  it('leaves the resume undefined when none exists', () => {
    job('a-2026-12-01', { 'cover-letter.pdf': 'x' });
    const r = resolveApplyArtifacts({ jobsDir, company: 'A' });
    expect(r.resumeFile).toBeUndefined();
    expect(r.coverLetterFile).toBe('cover-letter.pdf');
  });

  it('loads and trims cover-letter.md', () => {
    job('a-2026-12-01', { 'cover-letter.md': '\n  Dear team,\n\nHello.\n\n' });
    expect(resolveApplyArtifacts({ jobsDir, company: 'A' }).coverLetterText).toBe('Dear team,\n\nHello.');
  });

  it('falls back to cover-letter.txt, then to the cover letter .tex without its header', () => {
    job('a-2026-12-01', { 'cover-letter.txt': ' Plain letter ' });
    expect(resolveApplyArtifacts({ jobsDir, company: 'A' }).coverLetterText).toBe('Plain letter');
    job('b-2026-12-01', {
      'cover-letter.tex': '\\begin{document}\n\\begin{center}Dana\\end{center}\nDear team,\n\nCut cost by 65\\%.\n\\end{document}',
      'cover-letter-body.tex': 'ignored body file',
    });
    expect(resolveApplyArtifacts({ jobsDir, company: 'B' }).coverLetterText).toBe('Dear team,\n\nCut cost by 65%.');
  });

  it('prefers cover-letter.md over the .tex', () => {
    job('a-2026-12-01', { 'cover-letter.md': 'From markdown', 'cover-letter.tex': '\\begin{document}From tex\\end{document}' });
    expect(resolveApplyArtifacts({ jobsDir, company: 'A' }).coverLetterText).toBe('From markdown');
  });

  describe('readResumeBullets', () => {
    const texOf = (...items: string[]) => `\\begin{document}\n${items.map((i) => `\\resumeItem{${i}}`).join('\n')}\n\\end{document}`;

    it('reads resume.tex when there is no resume.md', () => {
      job('a-2026-12-01', { 'resume.tex': texOf('Built \\textbf{APIs}', 'Cut latency 40\\%') });
      expect(readResumeBullets(jobsDir, 'a-2026-12-01', 'resume.pdf', 8)).toEqual(['Built APIs', 'Cut latency 40%']);
    });

    it('prefers resume.md when it has bullets', () => {
      job('a-2026-12-01', { 'resume.md': '- From md\n', 'resume.tex': texOf('From tex') });
      expect(readResumeBullets(jobsDir, 'a-2026-12-01', undefined, 8)).toEqual(['- From md']);
    });

    it('uses the .tex that matches the attached PDF when several exist', () => {
      job('a-2026-12-01', {
        'Dana_Resume.tex': texOf('Tailored one'),
        'resume-old.tex': texOf('Old one'),
      });
      expect(readResumeBullets(jobsDir, 'a-2026-12-01', 'Dana_Resume.pdf', 8)).toEqual(['Tailored one']);
    });

    it('never guesses between several unrelated resume .tex files', () => {
      job('a-2026-12-01', { 'resume-a.tex': texOf('A'), 'resume-b.tex': texOf('B') });
      expect(readResumeBullets(jobsDir, 'a-2026-12-01', undefined, 8)).toEqual([]);
    });

    it('ignores the cover letter .tex and caps the count', () => {
      job('a-2026-12-01', { 'resume.tex': texOf(...Array.from({ length: 12 }, (_, i) => `b${i}`)), 'cover-letter.tex': texOf('letter') });
      const out = readResumeBullets(jobsDir, 'a-2026-12-01', 'resume.pdf', 8);
      expect(out).toHaveLength(8);
      expect(out[0]).toBe('b0');
    });

    it('returns nothing for a missing folder', () => {
      expect(readResumeBullets(jobsDir, 'nope-2026-12-01', undefined, 8)).toEqual([]);
    });
  });

  it('dirOverride wins and is reported as chosen by you', () => {
    job('acme-2026-11-01');
    job('acme-2026-12-01', { 'x_resume.pdf': 'x' });
    const r = resolveApplyArtifacts({ jobsDir, company: 'Acme', jobId: 'job_nope', dirOverride: 'acme-2026-11-01' });
    expect(r).toMatchObject({ status: 'matched', confidence: 'exact', dir: 'acme-2026-11-01' });
    expect(r.reason).toContain('chosen by you');
  });

  it('dirOverride must be a direct child of the jobs folder', () => {
    job('acme-2026-12-01');
    fs.mkdirSync(path.join(root, 'outside'));
    expect(thrownCode(() => resolveApplyArtifacts({ jobsDir, dirOverride: '../outside' }))).toBe('INVALID_INPUT');
    expect(thrownCode(() => resolveApplyArtifacts({ jobsDir, dirOverride: path.join(root, 'outside') }))).toBe('INVALID_INPUT');
    expect(thrownCode(() => resolveApplyArtifacts({ jobsDir, dirOverride: 'acme-2026-12-01/sub' }))).toBe('INVALID_INPUT');
    expect(thrownCode(() => resolveApplyArtifacts({ jobsDir, dirOverride: 'missing-2026-12-01' }))).toBe('NOT_FOUND');
  });

  it('dirOverride rejects empty, dot and whitespace names', () => {
    job('acme-2026-12-01');
    for (const bad of ['', '.', ' ', '..', './acme-2026-12-01']) {
      expect(thrownCode(() => resolveApplyArtifacts({ jobsDir, dirOverride: bad })), JSON.stringify(bad)).toBe('INVALID_INPUT');
    }
  });

  it('excludes a company folder whose posting.md names a different job id', () => {
    job('acme-2026-12-01', { 'posting.md': 'Store job id: job_other\n', 'x_resume.pdf': 'x' });
    const r = resolveApplyArtifacts({ jobsDir, jobId: 'job_target', company: 'Acme' });
    expect(r.status).toBe('none');
    expect(r.dir).toBeUndefined();
  });

  it('with a known job id, a single untied company folder is ambiguous with that folder as the only candidate', () => {
    job('acme-2026-12-01', { 'x_resume.pdf': 'x' });
    const r = resolveApplyArtifacts({ jobsDir, jobId: 'job_target', company: 'Acme' });
    expect(r).toMatchObject({ status: 'ambiguous', confidence: 'none' });
    expect(r.reason).toBe('no folder is tied to this job; confirm the folder');
    expect(r.dir).toBeUndefined();
    expect(r.resumeFile).toBeUndefined();
    expect(r.candidates?.map((c) => c.dir)).toEqual(['acme-2026-12-01']);
  });

  it('with a known job id, only folders that are not tied to another job are candidates', () => {
    job('acme-2026-11-01', { 'posting.md': 'Store job id: job_other\n' });
    job('acme-2026-12-01');
    job('acme-2026-12-02', { 'posting.md': '# no id line\n' });
    const r = resolveApplyArtifacts({ jobsDir, jobId: 'job_target', company: 'Acme' });
    expect(r.status).toBe('ambiguous');
    expect(r.candidates?.map((c) => c.dir)).toEqual(['acme-2026-12-02', 'acme-2026-12-01']);
  });

  it('a user-confirmed folder is an exact match', () => {
    job('acme-2026-12-01', { 'x_resume.pdf': 'x' });
    expect(resolveApplyArtifacts({ jobsDir, jobId: 'job_target', company: 'Acme', dirOverride: 'acme-2026-12-01' }))
      .toMatchObject({ status: 'matched', confidence: 'exact', reason: 'chosen by you', dir: 'acme-2026-12-01', resumeFile: 'x_resume.pdf' });
  });

  it('dirOverride rejects a symlinked folder', () => {
    fs.mkdirSync(path.join(root, 'outside'));
    fs.symlinkSync(path.join(root, 'outside'), path.join(jobsDir, 'evil-2026-12-01'));
    expect(thrownCode(() => resolveApplyArtifacts({ jobsDir, dirOverride: 'evil-2026-12-01' }))).toBe('NOT_FOUND');
    expect(resolveApplyArtifacts({ jobsDir, company: 'evil' }).status).toBe('none');
  });

  it('ignores a symlinked resume PDF', () => {
    const real = path.join(root, 'secret.pdf');
    fs.writeFileSync(real, 'x');
    const d = job('a-2026-12-01');
    fs.symlinkSync(real, path.join(d, 'resume.pdf'));
    expect(resolveApplyArtifacts({ jobsDir, company: 'A' }).resumeFile).toBeUndefined();
  });
});

describe('readApplyArtifact', () => {
  it('returns the bytes of a valid pdf', () => {
    job('acme-2026-12-01', { 'Mohamed_Said_resume.pdf': Buffer.from('%PDF-1.4 hi') });
    const r = readApplyArtifact(jobsDir, 'acme-2026-12-01', 'Mohamed_Said_resume.pdf');
    expect(r.bytes.toString()).toBe('%PDF-1.4 hi');
    expect(r.fileName).toBe('Mohamed_Said_resume.pdf');
    expect(r.mime).toBe('application/pdf');
  });

  it('rejects traversal, absolute paths, separators and NUL', () => {
    job('acme-2026-12-01', { 'a.pdf': 'x' });
    fs.writeFileSync(path.join(root, 'leak.pdf'), 'x');
    const bad: Array<[string, string]> = [
      ['..', 'a.pdf'],
      ['acme-2026-12-01', '../../leak.pdf'],
      ['acme-2026-12-01', '../leak.pdf'],
      ['../', 'leak.pdf'],
      [path.join(jobsDir, 'acme-2026-12-01'), 'a.pdf'],
      ['acme-2026-12-01', path.join(jobsDir, 'acme-2026-12-01', 'a.pdf')],
      ['acme-2026-12-01/..', 'a.pdf'],
      ['acme-2026-12-01', 'sub\\a.pdf'],
      ['acme-2026-12-01', 'a.pdf\0.txt'],
      ['acme\0', 'a.pdf'],
      ['', 'a.pdf'],
      ['acme-2026-12-01', ''],
    ];
    for (const [d, f] of bad) expect(thrownCode(() => readApplyArtifact(jobsDir, d, f)), `${d} | ${f}`).toBe('INVALID_INPUT');
  });

  it('rejects a symlink to a pdf inside the job dir', () => {
    const real = path.join(root, 'secret.pdf');
    fs.writeFileSync(real, 'secret');
    const d = job('acme-2026-12-01');
    fs.symlinkSync(real, path.join(d, 'resume.pdf'));
    expect(thrownCode(() => readApplyArtifact(jobsDir, 'acme-2026-12-01', 'resume.pdf'))).toBe('INVALID_INPUT');
  });

  it('rejects a symlinked job folder', () => {
    const outside = path.join(root, 'outside');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'a.pdf'), 'x');
    fs.symlinkSync(outside, path.join(jobsDir, 'evil-2026-12-01'));
    expect(thrownCode(() => readApplyArtifact(jobsDir, 'evil-2026-12-01', 'a.pdf'))).toBe('NOT_FOUND');
  });

  it('rejects non-pdf files, directories named .pdf, and missing files', () => {
    const d = job('acme-2026-12-01', { 'resume.tex': 'x', 'applied.md': 'x' });
    fs.mkdirSync(path.join(d, 'dir.pdf'));
    expect(thrownCode(() => readApplyArtifact(jobsDir, 'acme-2026-12-01', 'resume.tex'))).toBe('INVALID_INPUT');
    expect(thrownCode(() => readApplyArtifact(jobsDir, 'acme-2026-12-01', 'applied.md'))).toBe('INVALID_INPUT');
    expect(thrownCode(() => readApplyArtifact(jobsDir, 'acme-2026-12-01', 'dir.pdf'))).toBe('INVALID_INPUT');
    expect(thrownCode(() => readApplyArtifact(jobsDir, 'acme-2026-12-01', 'nope.pdf'))).toBe('NOT_FOUND');
    expect(thrownCode(() => readApplyArtifact(jobsDir, 'missing-2026-12-01', 'a.pdf'))).toBe('NOT_FOUND');
  });

  it('rejects an oversize pdf and accepts one at the limit', () => {
    job('acme-2026-12-01', {
      'big.pdf': Buffer.alloc(10 * 1024 * 1024 + 1),
      'edge.pdf': Buffer.alloc(10 * 1024 * 1024),
    });
    expect(thrownCode(() => readApplyArtifact(jobsDir, 'acme-2026-12-01', 'big.pdf'))).toBe('INVALID_INPUT');
    expect(readApplyArtifact(jobsDir, 'acme-2026-12-01', 'edge.pdf').bytes.length).toBe(10 * 1024 * 1024);
  });

  it('accepts an upper-case .PDF extension', () => {
    job('acme-2026-12-01', { 'A_Resume.PDF': 'x' });
    expect(readApplyArtifact(jobsDir, 'acme-2026-12-01', 'A_Resume.PDF').mime).toBe('application/pdf');
  });
});

describe('applicant-named files', () => {
  it('prefers Firstname_Lastname_Resume.pdf and Firstname_Lastname_Cover_Letter.pdf by the profile name', () => {
    job('acme-2026-12-01', {
      'Jane_Doe_Resume.pdf': 'x', 'Old_Draft_resume.pdf': 'x',
      'Jane_Doe_Cover_Letter.pdf': 'x', 'Old_Draft_cover-letter.pdf': 'x',
    });
    const r = resolveApplyArtifacts({ jobsDir, company: 'Acme', fullName: 'Jane Doe' });
    expect(r).toMatchObject({ status: 'matched', resumeFile: 'Jane_Doe_Resume.pdf', coverLetterFile: 'Jane_Doe_Cover_Letter.pdf' });
  });

  it('keeps cover letter and resume apart and handles accents in the name', () => {
    job('acme-2026-12-01', { 'José_Núñez_Resume.pdf': 'x', 'Jose_Nunez_Cover_Letter.pdf': 'x' });
    const r = resolveApplyArtifacts({ jobsDir, company: 'Acme', fullName: 'José Núñez' });
    expect(r).toMatchObject({ resumeFile: 'José_Núñez_Resume.pdf', coverLetterFile: 'Jose_Nunez_Cover_Letter.pdf' });
  });

  it('still chooses none when several resumes are not told apart', () => {
    job('acme-2026-12-01', { 'A_Resume.pdf': 'x', 'B_Resume.pdf': 'x' });
    const r = resolveApplyArtifacts({ jobsDir, company: 'Acme', fullName: 'Jane Doe' });
    expect(r.resumeFile).toBeUndefined();
  });
});
