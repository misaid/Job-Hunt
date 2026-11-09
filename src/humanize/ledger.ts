import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../errors.js';

/**
 * The humanizer ledger: a record of which text has been through the full humanizer skill.
 *
 * This module is imported by the `jobhunt` CLI, so it may use only node:fs, node:path, node:crypto and
 * src/errors.ts. Never import anything that reaches `node:sqlite` (old Node versions would crash
 * `jobhunt doctor` at import time).
 *
 * Threat model: it stops a forgetful agent, not a hostile one. The ledger is a plain file.
 */

export type LedgerKind = 'full' | 'skipped' | 'source';

export interface LedgerEntry {
  at: string;
  kind: LedgerKind;
  /** Why the user skipped the humanizer; present only for kind 'skipped'. */
  reason?: string;
}

export interface Ledger {
  version: 1;
  entries: Record<string, LedgerEntry>;
}

export const LEDGER_FILE = 'humanized.json';

/** Pieces shorter than this (after normalization) are "trivial": headings, `\end{itemize}`, "Dear team,". */
export const MIN_PIECE_CHARS = 20;

const LOCK_STALE_MS = 10_000;
const LOCK_TIMEOUT_MS = 15_000;

const SINGLE_QUOTES = /[\u2018\u2019\u201a\u201b\u2032]/g;
const DOUBLE_QUOTES = /[\u201c\u201d\u201e\u201f\u2033]/g;

/**
 * Trim, collapse every run of whitespace to one space, and turn curly quotes into straight ones.
 * Dashes are deliberately left alone: they are one of the AI tells, so a humanizer pass may change
 * them, and a changed dash must count as changed text.
 */
export function normalizeText(text: string): string {
  return text.replace(SINGLE_QUOTES, "'").replace(DOUBLE_QUOTES, '"').replace(/\s+/g, ' ').trim();
}

/** sha256 hex of the normalized text. */
export function hashText(text: string): string {
  return createHash('sha256').update(normalizeText(text)).digest('hex');
}

const BULLET = /^(?:\\item\b|[-*\u2022])\s*/;

/** A line without its leading bullet marker (`-`, `*`, a bullet character or LaTeX `\item`). */
export function stripBullet(line: string): string {
  return line.trim().replace(BULLET, '');
}

/**
 * The normalized strings a piece of text answers for: the whole text, then each non-trivial paragraph
 * (blank-line separated), each non-trivial line, and each such line with a leading bullet marker
 * (`-`, `*`, a bullet character or LaTeX `\item`) removed. Trivial means under MIN_PIECE_CHARS
 * after normalization. The whole text is always first, whatever its length. Duplicates are removed.
 *
 * Lines count as pieces so that a resume variant with one edited bullet keeps its untouched bullets,
 * and so the edited bullet alone can be recorded.
 */
export function pieces(text: string): string[] {
  const out: string[] = [];
  const add = (candidate: string, always = false): void => {
    const n = normalizeText(candidate);
    if (n.length === 0) return;
    if (!always && n.length < MIN_PIECE_CHARS) return;
    if (!out.includes(n)) out.push(n);
  };
  add(text, true);
  for (const paragraph of text.split(/\r?\n[ \t]*\r?\n/)) add(paragraph);
  for (const line of text.split(/\r?\n/)) {
    add(line);
    add(stripBullet(line));
  }
  return out;
}

/** The non-trivial paragraphs (blank-line separated) of a text, for checking it piece by piece. */
export function paragraphsOf(text: string): string[] {
  return text.split(/\r?\n[ \t]*\r?\n/).map((p) => p.trim()).filter((p) => normalizeText(p).length >= MIN_PIECE_CHARS);
}

/** The non-trivial lines of one paragraph. */
export function linesOf(paragraph: string): string[] {
  return paragraph.split(/\r?\n/).map((l) => l.trim()).filter((l) => normalizeText(l).length >= MIN_PIECE_CHARS);
}

function ledgerPath(dir: string): string {
  return path.join(dir, LEDGER_FILE);
}

function validEntry(value: unknown): value is LedgerEntry {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  if (typeof v.at !== 'string') return false;
  if (v.kind !== 'full' && v.kind !== 'skipped' && v.kind !== 'source') return false;
  return v.reason === undefined || typeof v.reason === 'string';
}

/**
 * Read the ledger. A missing file is an empty ledger. A file that is not valid JSON, or has the wrong
 * shape, is reported as `corrupt` and read as empty; reading never changes it on disk. Individual
 * malformed entries are ignored. A file that exists but cannot be read (EACCES, EIO, EISDIR...) is not
 * corrupt: it reads as empty with `readError` set, and `update()` refuses to write over it.
 */
export function readLedger(dir: string): { ledger: Ledger; corrupt: boolean; readError?: NodeJS.ErrnoException } {
  const empty: Ledger = { version: 1, entries: {} };
  let raw: string;
  try {
    raw = fs.readFileSync(ledgerPath(dir), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { ledger: empty, corrupt: false };
    return { ledger: empty, corrupt: false, readError: err as NodeJS.ErrnoException };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return { ledger: empty, corrupt: true };
    const entries = (parsed as { entries?: unknown }).entries;
    if (typeof entries !== 'object' || entries === null || Array.isArray(entries)) return { ledger: empty, corrupt: true };
    const good: Record<string, LedgerEntry> = {};
    for (const [hash, entry] of Object.entries(entries)) {
      if (validEntry(entry)) good[hash] = entry;
    }
    return { ledger: { version: 1, entries: good }, corrupt: false };
  } catch {
    return { ledger: empty, corrupt: true };
  }
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Run `fn` holding an exclusive lock file next to the ledger. The lock is an exclusive-create file;
 * a lock older than LOCK_STALE_MS (a crashed writer) is removed. Waiting is a short sleep loop, so
 * concurrent writers in one process or several processes queue up instead of losing each other's entries.
 */
function withLock<T>(dir: string, fn: () => T): T {
  fs.mkdirSync(dir, { recursive: true });
  const lock = `${ledgerPath(dir)}.lock`;
  const start = Date.now();
  let fd: number | undefined;
  for (let attempt = 0; fd === undefined; attempt += 1) {
    try {
      fd = fs.openSync(lock, 'wx');
      fs.writeSync(fd, `${process.pid}\n`);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      try {
        const stat = fs.statSync(lock);
        if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
          // Rename, not unlink: if two waiters both see the stale lock, only one rename can win.
          const aside = `${lock}.stale-${process.pid}-${randomBytes(4).toString('hex')}`;
          fs.renameSync(lock, aside);
          fs.rmSync(aside, { force: true });
          continue;
        }
      } catch {
        // The lock vanished between the two calls; just try to take it again.
        continue;
      }
      if (Date.now() - start > LOCK_TIMEOUT_MS) {
        throw new AppError('INVALID_INPUT', 'timed out waiting for the humanizer ledger lock', `Another process is writing ${ledgerPath(dir)}. Try again; if it persists, delete ${lock}.`);
      }
      sleepSync(Math.min(5 + attempt * 2, 40));
    }
  }
  try {
    return fn();
  } finally {
    try { fs.closeSync(fd); } catch { /* already closed */ }
    fs.rmSync(lock, { force: true });
  }
}

function writeAtomic(dir: string, ledger: Ledger): void {
  const file = ledgerPath(dir);
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(ledger, null, 2)}\n`);
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

/**
 * Read-modify-write under the lock, re-reading inside it. A corrupt file is kept as `.corrupt`, then replaced.
 * A file that cannot be read is left untouched and the write fails: it may be perfectly good.
 */
function update(dir: string, change: (entries: Record<string, LedgerEntry>) => void): void {
  withLock(dir, () => {
    const { ledger, corrupt, readError } = readLedger(dir);
    if (readError !== undefined) {
      throw new AppError(
        'INVALID_INPUT',
        `could not read the humanizer ledger ${ledgerPath(dir)}: ${readError.code ?? readError.message}`,
        `Fix the file's permissions or the disk problem, then try again. The ledger was left untouched.`,
      );
    }
    if (corrupt) {
      try { fs.copyFileSync(ledgerPath(dir), `${ledgerPath(dir)}.corrupt`); } catch { /* best effort */ }
    }
    change(ledger.entries);
    writeAtomic(dir, ledger);
  });
}

/**
 * Record text as having been through the full humanizer, or as skipped by the user (which needs a
 * non-empty reason). Whitespace-only texts are ignored. Overwrites any earlier entry for the same text.
 * Returns how many distinct non-empty texts were recorded.
 */
export function recordHumanized(dir: string, texts: string[], opts: { skippedByUser?: { reason: string } } = {}): number {
  const reason = opts.skippedByUser?.reason.trim();
  if (opts.skippedByUser !== undefined && !reason) {
    throw new AppError('INVALID_INPUT', 'a skipped humanizer pass needs a reason', 'Pass skippedByUser: { reason } with what the user said, or run the humanizer.');
  }
  const hashes = [...new Set(texts.filter((t) => normalizeText(t).length > 0).map(hashText))];
  if (hashes.length === 0) return 0;
  const at = new Date().toISOString();
  const entry: LedgerEntry = reason ? { at, kind: 'skipped', reason } : { at, kind: 'full' };
  update(dir, (entries) => {
    for (const hash of hashes) entries[hash] = { ...entry };
  });
  return hashes.length;
}

/**
 * Register a file as already fine (an unedited resume variant): its whole content and every piece from
 * `pieces()` become 'source' entries. Never downgrades an existing 'full' or 'skipped' entry.
 */
export function registerSource(dir: string, fileContent: string): void {
  const hashes = pieces(fileContent).map((p) => hashText(p));
  if (hashes.length === 0) return;
  const at = new Date().toISOString();
  update(dir, (entries) => {
    for (const hash of hashes) {
      if (entries[hash] === undefined) entries[hash] = { at, kind: 'source' };
    }
  });
}

/** True if the text was recorded (a full pass or a user skip) or registered as a source. Empty text is never humanized. */
export function isHumanized(dir: string, text: string): boolean {
  if (normalizeText(text).length === 0) return false;
  return readLedger(dir).ledger.entries[hashText(text)] !== undefined;
}
