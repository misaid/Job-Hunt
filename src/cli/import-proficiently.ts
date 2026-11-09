import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../config.js';
import type { CliIo } from './io.js';

// Import rule: this module is in the CLI import graph, so it may reach only node:fs, node:path,
// src/config.ts and src/errors.ts. Never node:sqlite.

const USAGE = [
  'Usage: jobhunt import-proficiently [--from <dir>] [--to <dir>]',
  '  Copies your Proficiently data (default ~/.proficiently) into the jobhunt data folder',
  '  (default ~/.jobhunt, or JOBHUNT_DIR). Existing files are never overwritten and nothing is deleted.',
];

const LIST_LIMIT = 20;

export interface ImportResult {
  copied: string[];
  skipped: string[];
}

/** A refusal the user can act on (overlapping folders, a source that is not a folder). */
export class ImportRefusal extends Error {}

function isMissing(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

/** realpath of the nearest existing ancestor plus the not-yet-existing remainder. */
function realpathLoose(p: string): string {
  const abs = path.resolve(p);
  const rest: string[] = [];
  let cur = abs;
  for (;;) {
    try {
      return path.join(fs.realpathSync(cur), ...rest);
    } catch (err) {
      if (!isMissing(err)) throw err;
      const parent = path.dirname(cur);
      if (parent === cur) return abs;
      rest.unshift(path.basename(cur));
      cur = parent;
    }
  }
}

function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

function lstatOrNull(p: string): fs.Stats | null {
  try {
    return fs.lstatSync(p);
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
}

function copyOne(srcFile: string, dstFile: string, st: fs.Stats): boolean {
  try {
    // COPYFILE_EXCL closes the race between the existence check and the copy: never overwrites.
    fs.copyFileSync(srcFile, dstFile, fs.constants.COPYFILE_EXCL);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw err;
  }
  try {
    fs.utimesSync(dstFile, st.atime, st.mtime);
  } catch {
    // Keeping the modification time is a nicety; the content is already copied.
  }
  return true;
}

function copyTree(srcRoot: string, dstRoot: string, rel: string, result: ImportResult): void {
  const srcDir = path.join(srcRoot, rel);
  const entries = fs.readdirSync(srcDir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const relPath = rel === '' ? entry.name : `${rel}/${entry.name}`;
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstRoot, ...relPath.split('/'));
    // Entry names come from readdir and cannot contain separators, but keep the destination provably inside.
    if (!isInside(dstRoot, dstPath)) {
      result.skipped.push(`${relPath} (outside the destination)`);
      continue;
    }
    if (entry.isSymbolicLink()) {
      result.skipped.push(`${relPath} (symlink)`);
    } else if (entry.isDirectory()) {
      const existing = lstatOrNull(dstPath);
      if (existing && !existing.isDirectory()) {
        result.skipped.push(`${relPath}/ (a file of that name exists in the destination)`);
        continue;
      }
      fs.mkdirSync(dstPath, { recursive: true });
      copyTree(srcRoot, dstRoot, relPath, result);
    } else if (entry.isFile()) {
      if (lstatOrNull(dstPath)) {
        result.skipped.push(relPath);
        continue;
      }
      fs.mkdirSync(path.dirname(dstPath), { recursive: true });
      (copyOne(srcPath, dstPath, fs.statSync(srcPath)) ? result.copied : result.skipped).push(relPath);
    } else {
      result.skipped.push(`${relPath} (not a regular file)`);
    }
  }
}

function printList(io: CliIo, title: string, items: string[]): void {
  if (items.length === 0) return;
  io.out(`${title}:`);
  for (const item of items.slice(0, LIST_LIMIT)) io.out(`  ${item}`);
  if (items.length > LIST_LIMIT) io.out(`  ...and ${items.length - LIST_LIMIT} more`);
}

function plural(n: number): string {
  return `${n} ${n === 1 ? 'file' : 'files'}`;
}

export async function importProficiently(io: CliIo, opts: { from?: string; to?: string }): Promise<ImportResult> {
  const customFrom = opts.from !== undefined;
  const from = path.resolve(opts.from ?? path.join(io.home, '.proficiently'));
  // JOBHUNT_DIR wins; otherwise the folder under the injected home (loadConfig would use the real one).
  const to = path.resolve(
    opts.to ?? (io.env.JOBHUNT_DIR?.trim() ? loadConfig(io.env).jobhuntDir : path.join(io.home, '.jobhunt')),
  );
  const result: ImportResult = { copied: [], skipped: [] };

  const srcStat = (() => {
    try {
      return fs.statSync(from);
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    }
  })();
  if (!srcStat) {
    io.out(customFrom ? `No folder found at ${from}; nothing to import.` : 'No ~/.proficiently folder found; nothing to import.');
    return result;
  }
  if (!srcStat.isDirectory()) throw new ImportRefusal(`${from} is not a folder, so there is nothing to import.`);

  const realFrom = fs.realpathSync(from);
  const realTo = realpathLoose(to);
  if (isInside(realFrom, realTo) || isInside(realTo, realFrom)) {
    throw new ImportRefusal(
      `Refusing to import: ${from} and ${to} overlap (one is inside the other). Choose separate folders.`,
    );
  }

  copyTree(realFrom, realTo, '', result);

  io.out(`Imported ${plural(result.copied.length)} from ${from} into ${to}; skipped ${plural(result.skipped.length)}.`);
  printList(io, 'Copied', result.copied);
  printList(io, 'Skipped (already present, symlinks or special files)', result.skipped);
  io.out(`The old folder ${from} was left untouched. You can delete it yourself when you are ready.`);
  return result;
}

export async function importProficientlyCommand(args: string[], io: CliIo): Promise<number> {
  const usage = (): number => { for (const line of USAGE) io.err(line); return 2; };
  const opts: { from?: string; to?: string } = {};
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flag !== '--from' && flag !== '--to') return usage();
    const value = args[i + 1];
    if (value === undefined || value === '') return usage();
    if (flag === '--from') opts.from = value; else opts.to = value;
    i++;
  }
  try {
    await importProficiently(io, opts);
    return 0;
  } catch (err) {
    if (err instanceof ImportRefusal) {
      io.err(`jobhunt: ${err.message}`);
      return 1;
    }
    throw err;
  }
}
