import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../errors.js';
import { coverLetterFromTex, resumeBulletsFromTex } from './latex.js';
import { resumeDataFromTex, type ResumeData } from './resume-data.js';

export interface ApplyArtifactCandidate { dir: string; company: string; date: string }

export interface ApplyArtifacts {
  status: 'matched' | 'ambiguous' | 'none';
  /** exact = Store job id line matched (or the user picked the folder); company = single company-slug folder, no job id known. */
  confidence: 'exact' | 'company' | 'none';
  reason: string;
  /** Folder name only (e.g. "acme-2026-12-01"), never an absolute path. */
  dir?: string;
  resumeFile?: string;
  coverLetterFile?: string;
  coverLetterText?: string;
  candidates?: ApplyArtifactCandidate[];
}

const MAX_ARTIFACT_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_BYTES = 1024 * 1024;
const DIR_NAME = /^(.+)-(\d{4}-\d{2}-\d{2})$/;
const STORE_ID_LINE = /^[ \t>*_-]*store job id[ \t*_]*:[ \t*_]*(\S+?)[ \t*_]*$/gim;

export function slugifyCompany(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function invalid(message: string, remedy = 'Pick one of the folders listed in the apply panel.'): AppError {
  return new AppError('INVALID_INPUT', message, remedy);
}

/** A single path component: no separators, no `..`, no NUL, not empty. */
function assertSafeName(label: string, value: string): void {
  if (typeof value !== 'string' || value.length === 0) throw invalid(`${label} is empty`);
  if (value.includes('\0') || value.includes('/') || value.includes('\\') || value.includes('..')) {
    throw invalid(`${label} must be a plain name inside the jobs folder`);
  }
}

function isRealDir(p: string): boolean {
  try {
    const st = fs.lstatSync(p);
    return st.isDirectory() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}

function candidateOf(dir: string): ApplyArtifactCandidate {
  const m = DIR_NAME.exec(dir);
  return { dir, company: m?.[1] ?? dir, date: m?.[2] ?? '' };
}

function listJobDirs(jobsDir: string): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(jobsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  // Dirent.isDirectory() is false for symlinks, so linked folders are never scanned.
  return entries.filter((e) => e.isDirectory()).map((e) => e.name).sort();
}

function readTextFile(file: string): string | undefined {
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.size > MAX_TEXT_BYTES) return undefined;
    return fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}

/** Every `Store job id:` value posting.md declares, lowercased. Empty when there is no posting.md or no line. */
function postingJobIds(jobsDir: string, dir: string): string[] {
  const text = readTextFile(path.join(jobsDir, dir, 'posting.md'));
  if (text === undefined) return [];
  const ids: string[] = [];
  for (const m of text.matchAll(STORE_ID_LINE)) {
    const id = m[1]?.trim().toLowerCase();
    if (id) ids.push(id);
  }
  return ids;
}

function pickOne(names: string[], preferred: (n: string) => boolean): string | undefined | 'ambiguous' {
  if (names.length === 0) return undefined;
  if (names.length === 1) return names[0];
  const pref = names.filter(preferred);
  if (pref.length === 1) return pref[0];
  return 'ambiguous';
}

function stem(file: string): string {
  return file.replace(/\.[^.]+$/, '').toLowerCase();
}

/** Picks the `.tex` that belongs with the chosen PDF (same name), else the one conventional or sole candidate. */
function pickTex(files: string[], chosenPdf: string | undefined, conventional: string, isKind: (lower: string) => boolean): string | undefined {
  const texes = files.filter((f) => f.toLowerCase().endsWith('.tex'));
  if (chosenPdf !== undefined) {
    const twin = texes.find((f) => stem(f) === stem(chosenPdf));
    if (twin) return twin;
  }
  const exact = texes.find((f) => f.toLowerCase() === conventional);
  if (exact) return exact;
  const kind = texes.filter((f) => isKind(f.toLowerCase()));
  return kind.length === 1 ? kind[0] : undefined;
}

function readCoverLetterText(base: string, files: string[], coverPdf: string | undefined): string | undefined {
  for (const name of ['cover-letter.md', 'cover-letter.txt']) {
    if (!files.includes(name)) continue;
    const text = readTextFile(path.join(base, name))?.trim();
    if (text) return text;
  }
  const tex = pickTex(files, coverPdf, 'cover-letter.tex', (l) => /cover[-_ ]?letter/.test(l) && !l.includes('body'));
  if (tex === undefined) return undefined;
  const raw = readTextFile(path.join(base, tex));
  return raw === undefined ? undefined : coverLetterFromTex(raw);
}

/**
 * Bullet lines from the job's tailored resume, in document order and capped at `max`.
 * Reads `resume.md` (lines starting with - or *) first, then the `.tex` tied to the attached PDF.
 */
export function readResumeBullets(jobsDir: string, dir: string, resumeFile: string | undefined, max: number): string[] {
  const base = path.join(jobsDir, dir);
  let files: string[] = [];
  try {
    files = fs.readdirSync(base, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
  } catch {
    return [];
  }
  if (files.includes('resume.md')) {
    const md = readTextFile(path.join(base, 'resume.md'));
    const lines = (md ?? '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('-') || l.startsWith('*'));
    if (lines.length > 0) return lines.slice(0, max);
  }
  const tex = pickTex(files, resumeFile, 'resume.tex', (l) => l.includes('resume') && !l.includes('cover'));
  if (tex === undefined) return [];
  const raw = readTextFile(path.join(base, tex));
  return raw === undefined ? [] : resumeBulletsFromTex(raw).slice(0, max);
}

/** Structured work, education, skills and links from the job's tailored resume `.tex`, or null when there is none. */
export function readResumeData(jobsDir: string, dir: string, resumeFile: string | undefined): ResumeData | null {
  const base = path.join(jobsDir, dir);
  let files: string[] = [];
  try {
    files = fs.readdirSync(base, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
  } catch {
    return null;
  }
  const tex = pickTex(files, resumeFile, 'resume.tex', (l) => l.includes('resume') && !l.includes('cover'));
  if (tex === undefined) return null;
  const raw = readTextFile(path.join(base, tex));
  if (raw === undefined) return null;
  const data = resumeDataFromTex(raw);
  return data.experience.length + data.education.length + data.skills.length + data.websites.length === 0 ? null : data;
}

/** The applicant's name as it appears in a file name: lowercase letters and digits only, first then last. */
function nameKey(fullName: string | undefined): string {
  return (fullName ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function inspectDir(jobsDir: string, dir: string, fullName?: string): Pick<ApplyArtifacts, 'resumeFile' | 'coverLetterFile' | 'coverLetterText'> & { notes: string[] } {
  const base = path.join(jobsDir, dir);
  let files: string[] = [];
  try {
    files = fs.readdirSync(base, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name).sort();
  } catch {
    // unreadable folder: nothing to attach
  }
  const pdfs = files.filter((f) => f.toLowerCase().endsWith('.pdf'));
  const notes: string[] = [];

  const resumes = pdfs.filter((f) => { const l = f.toLowerCase(); return l.includes('resume') && !l.includes('cover'); });
  const covers = pdfs.filter((f) => { const l = f.toLowerCase(); return /cover[-_ ]?letter/.test(l) || l === 'letter.pdf'; });

  // Several PDFs: the one named for the applicant (Firstname_Lastname_Resume.pdf) wins, then any _resume.pdf.
  const key = nameKey(fullName);
  const named = (n: string): boolean => key !== '' && n.toLowerCase().replace(/[^a-z0-9]+/g, '').startsWith(key);
  const resume = pickOne(resumes, (n) => named(n) && n.toLowerCase().endsWith('_resume.pdf'));
  const resumeChoice = resume === 'ambiguous' ? pickOne(resumes, (n) => n.toLowerCase().endsWith('_resume.pdf')) : resume;
  const cover0 = pickOne(covers, (n) => named(n) && /cover[-_ ]?letter/.test(n.toLowerCase()));
  const cover = cover0 === 'ambiguous' ? pickOne(covers, (n) => /cover[-_ ]?letter/.test(n.toLowerCase())) : cover0;
  if (resumeChoice === 'ambiguous') notes.push(`several resume PDFs found (${resumes.join(', ')}), none chosen`);
  if (cover === 'ambiguous') notes.push(`several cover letter PDFs found (${covers.join(', ')}), none chosen`);
  if (resumeChoice === undefined) notes.push('no resume PDF found');

  const text = readCoverLetterText(base, files, cover === 'ambiguous' ? undefined : cover);

  return {
    resumeFile: resumeChoice === 'ambiguous' ? undefined : resumeChoice,
    coverLetterFile: cover === 'ambiguous' ? undefined : cover,
    coverLetterText: text ? text : undefined,
    notes,
  };
}

function matched(jobsDir: string, dir: string, confidence: 'exact' | 'company', reason: string, fullName?: string): ApplyArtifacts {
  const found = inspectDir(jobsDir, dir, fullName);
  const { notes, ...files } = found;
  const fullReason = notes.length ? `${reason}; ${notes.join('; ')}` : reason;
  const out: ApplyArtifacts = { status: 'matched', confidence, reason: fullReason, dir };
  if (files.resumeFile) out.resumeFile = files.resumeFile;
  if (files.coverLetterFile) out.coverLetterFile = files.coverLetterFile;
  if (files.coverLetterText) out.coverLetterText = files.coverLetterText;
  return out;
}

function ambiguous(dirs: string[], reason: string): ApplyArtifacts {
  const candidates = dirs.map(candidateOf).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.dir.localeCompare(b.dir)));
  return { status: 'ambiguous', confidence: 'none', reason, candidates };
}

/** A folder name the user picked: one plain component directly inside the jobs folder. */
function assertChildDir(jobsDir: string, dir: string): string {
  if (typeof dir !== 'string' || dir.trim() === '' || dir.trim() === '.') throw invalid('Folder is empty');
  assertSafeName('Folder', dir);
  const dirPath = path.join(jobsDir, dir);
  if (path.dirname(dirPath) !== path.join(jobsDir) || path.basename(dirPath) !== dir) {
    throw invalid('Folder must be a plain name inside the jobs folder');
  }
  return dirPath;
}

export function resolveApplyArtifacts(opts: { jobsDir: string; jobId?: string; company?: string; dirOverride?: string; fullName?: string }): ApplyArtifacts {
  const { jobsDir } = opts;

  if (opts.dirOverride !== undefined) {
    const dirPath = assertChildDir(jobsDir, opts.dirOverride);
    if (!isRealDir(dirPath)) {
      throw new AppError('NOT_FOUND', `Folder ${opts.dirOverride} was not found in the jobs folder`, 'Pick one of the folders listed in the apply panel.');
    }
    return matched(jobsDir, opts.dirOverride, 'exact', 'chosen by you', opts.fullName);
  }

  const dirs = listJobDirs(jobsDir);

  const jobId = opts.jobId?.trim();
  const want = jobId?.toLowerCase();
  const ids = new Map(dirs.map((d) => [d, postingJobIds(jobsDir, d)] as const));
  if (want) {
    const hits = dirs.filter((d) => ids.get(d)?.includes(want));
    const [only] = hits;
    if (hits.length === 1 && only !== undefined) return matched(jobsDir, only, 'exact', 'Store job id matched posting.md', opts.fullName);
    if (hits.length > 1) return ambiguous(hits, `Store job id ${jobId} appears in ${hits.length} folders`);
  }

  const slug = opts.company ? slugifyCompany(opts.company) : '';
  if (slug) {
    const hits = dirs.filter((d) => {
      const m = DIR_NAME.exec(d);
      if (m === null || m[1] !== slug) return false;
      // A folder that belongs to a different job is never offered for this one.
      const declared = ids.get(d) ?? [];
      return !(want && declared.length > 0 && !declared.includes(want));
    });
    const [only] = hits;
    if (hits.length === 1 && only !== undefined) {
      // A company-only match is trusted only when the caller has no job id to tie it to.
      if (!want) return matched(jobsDir, only, 'company', `single folder for company ${slug}`, opts.fullName);
      return ambiguous(hits, 'no folder is tied to this job; confirm the folder');
    }
    if (hits.length > 1) return ambiguous(hits, `${hits.length} folders for company ${slug}; pick one`);
    // Folders are often named company-role-date. Those are offered for confirmation, never trusted on their own.
    const named = dirs.filter((d) => {
      const m = DIR_NAME.exec(d);
      if (m === null || !(m[1] ?? '').startsWith(`${slug}-`)) return false;
      const declared = ids.get(d) ?? [];
      return !(want && declared.length > 0 && !declared.includes(want));
    });
    if (named.length > 0) return ambiguous(named, named.length === 1 ? 'one folder name starts with this company; confirm it is this job' : `${named.length} folders start with company ${slug}; pick one`);
  }

  return { status: 'none', confidence: 'none', reason: jobId || slug ? 'no matching job folder found' : 'no job id or company to match' };
}

export function readApplyArtifact(jobsDir: string, dir: string, fileName: string): { bytes: Buffer; fileName: string; mime: string } {
  assertSafeName('Folder', dir);
  assertSafeName('File name', fileName);
  if (path.extname(fileName).toLowerCase() !== '.pdf') {
    throw invalid('Only PDF files can be attached', 'Choose the resume or cover letter PDF.');
  }

  const dirPath = path.join(jobsDir, dir);
  if (path.dirname(dirPath) !== path.join(jobsDir) || !isRealDir(dirPath)) {
    throw new AppError('NOT_FOUND', `Folder ${dir} was not found in the jobs folder`, 'Pick one of the folders listed in the apply panel.');
  }
  const filePath = path.join(dirPath, fileName);
  const notFound = () => new AppError('NOT_FOUND', `File ${fileName} was not found in ${dir}`, 'Re-resolve the job folder and pick a listed file.');

  let st: fs.Stats;
  try {
    st = fs.lstatSync(filePath);
  } catch {
    throw notFound();
  }
  if (st.isSymbolicLink() || !st.isFile()) throw invalid('Only regular PDF files can be attached', 'Symlinks and folders are refused; use a real PDF.');
  if (st.size > MAX_ARTIFACT_BYTES) throw invalid('PDF is larger than 10 MB', 'Attach a smaller PDF.');

  // Re-check on the opened descriptor so a swap after lstat cannot slip a symlink or big file through.
  let fd: number;
  try {
    fd = fs.openSync(filePath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  } catch {
    throw invalid('Only regular PDF files can be attached', 'Symlinks and folders are refused; use a real PDF.');
  }
  try {
    const fst = fs.fstatSync(fd);
    if (!fst.isFile()) throw invalid('Only regular PDF files can be attached', 'Use a real PDF.');
    if (fst.size > MAX_ARTIFACT_BYTES) throw invalid('PDF is larger than 10 MB', 'Attach a smaller PDF.');
    return { bytes: fs.readFileSync(fd), fileName, mime: 'application/pdf' };
  } finally {
    fs.closeSync(fd);
  }
}
