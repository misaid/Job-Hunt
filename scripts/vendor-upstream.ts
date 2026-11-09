/**
 * Vendors the upstream Proficiently skills and the humanizer skill into skills/.
 *
 *   tsx scripts/vendor-upstream.ts            first-time copy (refuses if skills/UPSTREAM.json exists)
 *   tsx scripts/vendor-upstream.ts --update   never overwrites; writes upstream-<name>.patch for `git apply --3way`
 *
 * Upstream repos are untrusted data. Each is cloned with --no-checkout into a fresh temp directory, so nothing
 * from upstream is ever written to disk as a working tree, and nothing is executed. File contents are read as
 * blobs with `git cat-file`. Git is always spawned with an args array and no shell.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type UpstreamName = 'proficiently' | 'humanizer';

export const UPSTREAMS: Record<UpstreamName, { repo: string }> = {
  proficiently: { repo: 'https://github.com/proficientlyjobs/proficiently-claude-skills' },
  humanizer: { repo: 'https://github.com/blader/humanizer' },
};

/** Upstream skill directory -> vendored skill directory. */
export const PROFICIENTLY_SKILLS: Record<string, string> = {
  'job-search': 'search',
  setup: 'setup',
  'tailor-resume': 'tailor-resume',
  'cover-letter': 'cover-letter',
  apply: 'apply',
  'network-scan': 'network-scan',
  'jobsearch-telegram': 'jobsearch-telegram',
};

export const MAX_FILE_BYTES = 300 * 1024;
const LOCK_FILES = new Set(['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'bun.lock', 'Cargo.lock', 'poetry.lock', 'uv.lock']);
const BINARY_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.gz', '.tar', '.exe', '.dll', '.so', '.dylib', '.wasm', '.mp4', '.mov']);

export function isSha(value: string): boolean {
  return /^[0-9a-f]{40}$/.test(value);
}

export function parseArgs(argv: string[]): { update: boolean } {
  let update = false;
  for (const arg of argv) {
    if (arg === '--update') update = true;
    else throw new Error(`Unknown argument: ${arg}. Usage: vendor-upstream.ts [--update]`);
  }
  return { update };
}

function safeSegments(upstreamPath: string): string[] | null {
  if (upstreamPath === '' || upstreamPath.startsWith('/') || upstreamPath.includes('\\') || upstreamPath.includes('\0')) return null;
  const parts = upstreamPath.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..')) return null;
  return parts;
}

/** Where an upstream file lands in this repo (relative, posix), or null when it is not part of the copy plan. */
export function mapUpstreamPath(name: UpstreamName, upstreamPath: string): string | null {
  const parts = safeSegments(upstreamPath);
  if (!parts) return null;
  if (name === 'humanizer') return upstreamPath === 'SKILL.md' ? 'skills/humanizer/SKILL.md' : null;
  if (parts[parts.length - 1] === '.gitignore') return null;
  if (parts[0] === 'shared' && parts.length > 1) return ['skills', ...parts].join('/');
  if (parts[0] === 'skills' && parts.length > 2) {
    const target = PROFICIENTLY_SKILLS[parts[1] ?? ''];
    if (!target) return null;
    return ['skills', target, ...parts.slice(2)].join('/');
  }
  return null;
}

/** Files inside the copy plan that are still not worth vendoring: hidden paths, node_modules, locks, binaries, big files. */
export function shouldSkip(upstreamPath: string, size: number): boolean {
  const parts = upstreamPath.split('/');
  const base = parts[parts.length - 1] ?? '';
  if (size > MAX_FILE_BYTES) return true;
  if (parts.some((p) => p.startsWith('.') || p === 'node_modules')) return true;
  if (LOCK_FILES.has(base) || base.endsWith('.lock')) return true;
  return BINARY_EXT.has(path.extname(base).toLowerCase());
}

export interface UpstreamEntry { repo: string; commit: string }

export function buildUpstreamJson(commits: Record<UpstreamName, string>): Record<UpstreamName, UpstreamEntry> {
  const out = {} as Record<UpstreamName, UpstreamEntry>;
  for (const name of Object.keys(UPSTREAMS) as UpstreamName[]) {
    const commit = commits[name];
    if (!isSha(commit)) throw new Error(`Invalid commit for ${name}: ${JSON.stringify(commit)}`);
    out[name] = { repo: UPSTREAMS[name].repo, commit };
  }
  return out;
}

// Standard MIT text, used only when an upstream ships no LICENSE file of its own.
const MIT_BODY = `Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

export function fallbackMitLicense(name: UpstreamName): string {
  return `MIT License

${UPSTREAMS[name].repo} ships no LICENSE file and no copyright line.
It declares "license": "MIT" in .claude-plugin/plugin.json and "MIT" in README.md.
The author named in its plugin manifest is "Proficiently" (https://proficiently.com).

Copyright (c) Proficiently (https://proficiently.com), as named in the upstream manifest

${MIT_BODY}`;
}

const LICENSE_NAMES = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENCE'];
const LICENSE_FILES: Record<UpstreamName, string> = {
  proficiently: 'LICENSES/proficiently-claude-skills-MIT.txt',
  humanizer: 'LICENSES/humanizer-MIT.txt',
};

interface TreeEntry { mode: string; type: string; object: string; size: number; path: string }

async function git(cwd: string, args: string[], opts: { buffer?: boolean } = {}): Promise<string | Buffer> {
  const { stdout } = await execFileAsync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd,
    encoding: opts.buffer ? 'buffer' : 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  return stdout;
}

async function gitText(cwd: string, args: string[]): Promise<string> {
  return (await git(cwd, args)) as string;
}

async function cloneUpstream(name: UpstreamName, parent: string): Promise<{ dir: string; head: string }> {
  const dir = path.join(parent, name);
  await gitText(parent, ['clone', '--depth', '1', '--no-checkout', '--no-recurse-submodules', UPSTREAMS[name].repo, dir]);
  const head = (await gitText(dir, ['rev-parse', 'HEAD'])).trim();
  if (!isSha(head)) throw new Error(`Unexpected HEAD for ${name}: ${head}`);
  return { dir, head };
}

async function listTree(dir: string, rev: string): Promise<TreeEntry[]> {
  const out = await gitText(dir, ['ls-tree', '-r', '-l', '-z', '--full-tree', rev]);
  const entries: TreeEntry[] = [];
  for (const rec of out.split('\0')) {
    if (!rec) continue;
    const tab = rec.indexOf('\t');
    const meta = rec.slice(0, tab).split(/\s+/);
    const [mode = '', type = '', object = '', size = '0'] = meta;
    entries.push({ mode, type, object, size: Number(size) || 0, path: rec.slice(tab + 1) });
  }
  return entries;
}

export interface Collected {
  files: Map<string, Buffer>;
  skipped: { path: string; reason: string }[];
  license: Buffer | null;
}

async function collect(name: UpstreamName, dir: string, rev: string): Promise<Collected> {
  const files = new Map<string, Buffer>();
  const skipped: Collected['skipped'] = [];
  let license: Buffer | null = null;
  for (const e of await listTree(dir, rev)) {
    if (e.type !== 'blob') { skipped.push({ path: e.path, reason: `non-blob (${e.type})` }); continue; }
    if (LICENSE_NAMES.includes(e.path)) license = (await git(dir, ['cat-file', 'blob', e.object], { buffer: true })) as Buffer;
    const target = mapUpstreamPath(name, e.path);
    if (!target) { skipped.push({ path: e.path, reason: 'not in copy plan' }); continue; }
    if (e.mode === '120000') { skipped.push({ path: e.path, reason: 'symlink' }); continue; }
    if (shouldSkip(e.path, e.size)) { skipped.push({ path: e.path, reason: 'hygiene filter' }); continue; }
    files.set(target, (await git(dir, ['cat-file', 'blob', e.object], { buffer: true })) as Buffer);
  }
  return { files, skipped, license };
}

/** Vendored paths (relative to the repo root) that an upstream is expected to provide. Returns the missing ones. */
export function missingLayoutPaths(name: UpstreamName, mappedPaths: Iterable<string>): string[] {
  const have = new Set(mappedPaths);
  const missing: string[] = [];
  if (name === 'humanizer') {
    if (!have.has('skills/humanizer/SKILL.md')) missing.push('skills/humanizer/SKILL.md');
    return missing;
  }
  for (const target of Object.values(PROFICIENTLY_SKILLS)) {
    if (!have.has(`skills/${target}/SKILL.md`)) missing.push(`skills/${target}/SKILL.md`);
  }
  if (![...have].some((p) => p.startsWith('skills/shared/'))) missing.push('skills/shared/');
  return missing;
}

export function assertLayout(name: UpstreamName, mappedPaths: Iterable<string>): void {
  const missing = missingLayoutPaths(name, mappedPaths);
  if (missing.length > 0) {
    throw new Error(`Upstream ${name} (${UPSTREAMS[name].repo}) no longer has the expected layout; missing: ${missing.join(', ')}. Nothing was written.`);
  }
}

/** Directories under skills/ that a first-time vendoring creates. */
export function targetDirs(): string[] {
  return [...Object.values(PROFICIENTLY_SKILLS), 'shared', 'humanizer'].map((d) => `skills/${d}`);
}

export interface Fetched extends Collected {
  commit: string;
  /** Tree at the previously recorded commit; set only when `previous` was given and differs from the new commit. */
  previousFiles?: Map<string, Buffer>;
}

export interface Deps {
  fetchUpstream: (name: UpstreamName, previous?: string) => Promise<Fetched>;
  log: (line: string) => void;
}

async function realFetchUpstream(name: UpstreamName, scratch: string, previous?: string): Promise<Fetched> {
  const { dir, head } = await cloneUpstream(name, scratch);
  const current = await collect(name, dir, head);
  if (!previous || previous === head) return { ...current, commit: head };
  await gitText(dir, ['fetch', '--depth', '1', '--no-recurse-submodules', 'origin', previous]);
  const before = await collect(name, dir, previous);
  return { ...current, commit: head, previousFiles: before.files };
}

function writeFiles(base: string, files: Map<string, Buffer>): void {
  for (const [rel, data] of files) {
    const dest = path.join(base, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, data);
  }
}

/** Diff between two vendored-layout trees, with repo-root-relative paths, built in a throwaway repo. */
export async function diffTrees(oldFiles: Map<string, Buffer>, newFiles: Map<string, Buffer>, scratch: string): Promise<string> {
  const work = fs.mkdtempSync(path.join(scratch, 'diff-'));
  const id = ['-c', 'user.name=vendor', '-c', 'user.email=vendor@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false'];
  await gitText(work, ['init', '-q']);
  writeFiles(work, oldFiles);
  await gitText(work, ['add', '-A']);
  await gitText(work, [...id, 'commit', '-q', '--allow-empty', '-m', 'old']);
  if (oldFiles.size > 0) await gitText(work, ['rm', '-r', '-q', '--cached', '.']);
  for (const entry of fs.readdirSync(work)) if (entry !== '.git') fs.rmSync(path.join(work, entry), { recursive: true, force: true });
  writeFiles(work, newFiles);
  await gitText(work, ['add', '-A']);
  return gitText(work, ['-c', 'core.autocrlf=false', 'diff', '--cached', '--binary', '--no-color', 'HEAD']);
}

export async function run(argv: string[], repoRoot: string, depsOverride?: Partial<Deps>): Promise<void> {
  const { update } = parseArgs(argv);
  const log = depsOverride?.log ?? ((line: string) => console.log(line));
  const upstreamFile = path.join(repoRoot, 'skills', 'UPSTREAM.json');
  const exists = fs.existsSync(upstreamFile);
  if (!update && exists) {
    throw new Error('skills/UPSTREAM.json already exists. Run with --update to produce patches; this script never overwrites vendored files.');
  }
  if (update && !exists) throw new Error('skills/UPSTREAM.json is missing; run without --update first.');
  const names = Object.keys(UPSTREAMS) as UpstreamName[];
  if (!update) {
    const taken = [...targetDirs(), ...Object.values(LICENSE_FILES)].filter((rel) => fs.existsSync(path.join(repoRoot, rel)));
    if (taken.length > 0) {
      throw new Error(`Refusing to vendor: ${taken.join(', ')} already exist. This script never overwrites vendored files; use --update for patches.`);
    }
  }

  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-vendor-'));
  try {
    const fetchUpstream = depsOverride?.fetchUpstream ?? ((name: UpstreamName, previous?: string) => realFetchUpstream(name, scratch, previous));

    if (!update) {
      // Phase 1 fetches and validates every upstream; phase 2 writes. A failure in phase 1 leaves the repo untouched.
      const fetched = {} as Record<UpstreamName, Fetched>;
      for (const name of names) {
        const f = await fetchUpstream(name);
        if (!isSha(f.commit)) throw new Error(`Invalid commit for ${name}: ${JSON.stringify(f.commit)}`);
        assertLayout(name, f.files.keys());
        fetched[name] = f;
      }
      const json = buildUpstreamJson({ proficiently: fetched.proficiently.commit, humanizer: fetched.humanizer.commit });
      for (const name of names) {
        const f = fetched[name];
        writeFiles(repoRoot, f.files);
        const licensePath = path.join(repoRoot, LICENSE_FILES[name]);
        fs.mkdirSync(path.dirname(licensePath), { recursive: true });
        fs.writeFileSync(licensePath, f.license ?? fallbackMitLicense(name));
        log(`${name} @ ${f.commit}: copied ${f.files.size} files, license ${f.license ? 'copied verbatim' : 'generated (upstream has no LICENSE file)'}`);
        for (const s of f.skipped) log(`  skipped ${s.path} (${s.reason})`);
      }
      fs.writeFileSync(upstreamFile, `${JSON.stringify(json, null, 2)}\n`);
      return;
    }

    const recorded = JSON.parse(fs.readFileSync(upstreamFile, 'utf8')) as Record<UpstreamName, UpstreamEntry>;
    const patches: { name: UpstreamName; file: string; patch: string; head: string; old: string }[] = [];
    for (const name of names) {
      const old = recorded[name]?.commit;
      if (!old || !isSha(old)) throw new Error(`skills/UPSTREAM.json has no valid commit for ${name}`);
      const f = await fetchUpstream(name, old);
      if (!isSha(f.commit)) throw new Error(`Invalid commit for ${name}: ${JSON.stringify(f.commit)}`);
      if (f.commit === old) { log(`${name}: already at ${f.commit}, nothing to do`); continue; }
      assertLayout(name, f.files.keys());
      const patch = await diffTrees(f.previousFiles ?? new Map(), f.files, scratch);
      if (patch.trim() === '') { log(`${name}: ${old.slice(0, 7)}..${f.commit.slice(0, 7)} changes nothing in the vendored files`); continue; }
      patches.push({ name, file: `upstream-${name}.patch`, patch, head: f.commit, old });
    }
    for (const p of patches) {
      fs.writeFileSync(path.join(repoRoot, p.file), p.patch);
      log(`${p.name}: ${p.old.slice(0, 7)}..${p.head.slice(0, 7)} wrote ${p.file}`);
      log(`  apply with:  git apply --3way ${p.file}`);
      log(`  then set "${p.name}".commit to ${p.head} in skills/UPSTREAM.json and delete the patch`);
    }
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2), process.cwd()).catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
