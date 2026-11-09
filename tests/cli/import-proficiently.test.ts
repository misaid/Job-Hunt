import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { commands, runCli } from '../../src/cli/main.js';
import { importProficiently } from '../../src/cli/import-proficiently.js';
import { fakeIo } from './helpers.js';

let home: string;
let src: string;
let dst: string;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-imp-'));
  src = path.join(home, '.proficiently');
  dst = path.join(home, '.jobhunt');
});
afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
});

const PDF = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0xff, 0x00, 0xfe, 0x80, 0x0d, 0x0a, 0x00]);

function put(root: string, rel: string, data: string | Buffer): void {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
}

function seed(): void {
  put(src, 'profile.md', '# Profile\n');
  put(src, 'preferences.md', 'remote only\n');
  put(src, 'job-history.md', 'Acme 2019-2024\n');
  put(src, 'jobs/acme/posting.md', 'posting text\n');
  put(src, 'jobs/acme/notes/n1.md', 'note\n');
  put(src, 'resume/base.tex', '\\documentclass{article}\n');
  put(src, 'resume/base.pdf', PDF);
  put(src, 'linkedin-contacts.csv', 'a,b\n1,2\n');
}

/** Relative paths of every non-directory entry (symlinks included, not followed). */
function listAll(root: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(path.relative(root, p).split(path.sep).join('/'));
    }
  };
  walk(root);
  return out.sort();
}

const io = (env: Record<string, string | undefined> = {}) => fakeIo({ home, env });

describe('importProficiently', () => {
  it('copies the whole tree into ~/.jobhunt by default', async () => {
    seed();
    const i = io();
    const res = await importProficiently(i, {});
    const expected = listAll(src);
    expect(res.copied.slice().sort()).toEqual(expected);
    expect(res.skipped).toEqual([]);
    expect(listAll(dst)).toEqual(expected);
    expect(fs.readFileSync(path.join(dst, 'profile.md'), 'utf8')).toBe('# Profile\n');
    expect(fs.readFileSync(path.join(dst, 'jobs/acme/notes/n1.md'), 'utf8')).toBe('note\n');
    expect(i.outLines.join('\n')).toContain('Imported 8 files');
    expect(i.outLines.join('\n')).toMatch(/left untouched/);
  });

  it('skips an existing destination file and leaves it intact', async () => {
    seed();
    put(dst, 'profile.md', 'my newer profile\n');
    const i = io();
    const res = await importProficiently(i, {});
    expect(res.skipped).toEqual(['profile.md']);
    expect(res.copied).not.toContain('profile.md');
    expect(res.copied).toContain('preferences.md');
    expect(fs.readFileSync(path.join(dst, 'profile.md'), 'utf8')).toBe('my newer profile\n');
    expect(i.outLines.join('\n')).toContain('profile.md');
  });

  it('prints a clear message and returns empty lists when the source is missing', async () => {
    const i = io();
    const res = await importProficiently(i, {});
    expect(res).toEqual({ copied: [], skipped: [] });
    expect(i.outLines.join('\n')).toContain('No ~/.proficiently folder found; nothing to import.');
    expect(fs.existsSync(dst)).toBe(false);
    expect(await runCli(['import-proficiently'], io())).toBe(0);
  });

  it('leaves the source byte-identical, with no extra files, binary included', async () => {
    seed();
    const before = listAll(src);
    const bytes = new Map(before.map((r) => [r, fs.readFileSync(path.join(src, r))]));
    const mtimes = new Map(before.map((r) => [r, fs.statSync(path.join(src, r)).mtimeMs]));
    await importProficiently(io(), {});
    expect(listAll(src)).toEqual(before);
    for (const r of before) {
      expect(fs.readFileSync(path.join(src, r)).equals(bytes.get(r)!)).toBe(true);
      expect(fs.statSync(path.join(src, r)).mtimeMs).toBe(mtimes.get(r));
      expect(fs.readFileSync(path.join(dst, r)).equals(bytes.get(r)!)).toBe(true);
    }
  });

  it('keeps file modification times', async () => {
    seed();
    const old = new Date('2020-01-02T03:04:05Z');
    fs.utimesSync(path.join(src, 'profile.md'), old, old);
    await importProficiently(io(), {});
    expect(Math.round(fs.statSync(path.join(dst, 'profile.md')).mtimeMs / 1000)).toBe(old.getTime() / 1000);
  });

  it('skips symlinks in the source without following them', async () => {
    seed();
    const outside = path.join(home, 'outside');
    put(outside, 'secret.txt', 'secret');
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(src, 'link.txt'));
    fs.symlinkSync(outside, path.join(src, 'linkdir'));
    const res = await importProficiently(io(), {});
    expect(res.skipped).toContain('link.txt (symlink)');
    expect(res.skipped).toContain('linkdir (symlink)');
    expect(res.copied).not.toContain('link.txt');
    expect(fs.existsSync(path.join(dst, 'link.txt'))).toBe(false);
    expect(fs.existsSync(path.join(dst, 'linkdir'))).toBe(false);
    expect(fs.existsSync(path.join(dst, 'secret.txt'))).toBe(false);
  });

  it('is a no-op the second time', async () => {
    seed();
    const first = await importProficiently(io(), {});
    const second = await importProficiently(io(), {});
    expect(second.copied).toEqual([]);
    expect(second.skipped.slice().sort()).toEqual(first.copied.slice().sort());
  });

  it('refuses when the destination is inside the source, or the source inside the destination', async () => {
    seed();
    await expect(importProficiently(io(), { to: path.join(src, 'sub') })).rejects.toThrow(/overlap/i);
    await expect(importProficiently(io(), { to: src })).rejects.toThrow(/overlap/i);
    await expect(importProficiently(io(), { from: src, to: home })).rejects.toThrow(/overlap/i);
    expect(fs.existsSync(path.join(src, 'sub'))).toBe(false);
  });

  it('refuses overlap reached through a symlinked destination', async () => {
    seed();
    const link = path.join(home, 'dst-link');
    fs.symlinkSync(src, link);
    await expect(importProficiently(io(), { to: path.join(link, 'x') })).rejects.toThrow(/overlap/i);
    expect(fs.existsSync(path.join(src, 'x'))).toBe(false);
  });

  it('honors JOBHUNT_DIR from io.env', async () => {
    seed();
    const custom = path.join(home, 'custom-jobhunt');
    await importProficiently(io({ JOBHUNT_DIR: custom }), {});
    expect(fs.existsSync(path.join(custom, 'profile.md'))).toBe(true);
    expect(fs.existsSync(dst)).toBe(false);
  });

  it('honors explicit from and to', async () => {
    const otherFrom = path.join(home, 'old');
    const otherTo = path.join(home, 'new');
    put(otherFrom, 'profile.md', 'x');
    const res = await importProficiently(io(), { from: otherFrom, to: otherTo });
    expect(res.copied).toEqual(['profile.md']);
    expect(fs.readFileSync(path.join(otherTo, 'profile.md'), 'utf8')).toBe('x');
  });

  it('truncates long lists', async () => {
    for (let n = 0; n < 30; n++) put(src, `jobs/j${String(n).padStart(2, '0')}.md`, 'x');
    const i = io();
    const res = await importProficiently(i, {});
    expect(res.copied).toHaveLength(30);
    const text = i.outLines.join('\n');
    expect(text).toContain('and 10 more');
    expect(text).not.toContain('j29.md');
  });
});

describe('jobhunt import-proficiently', () => {
  it('is registered', () => {
    expect(commands['import-proficiently']).toBeTypeOf('function');
  });

  it('parses --from and --to', async () => {
    const a = path.join(home, 'a');
    const b = path.join(home, 'b');
    put(a, 'profile.md', 'x');
    expect(await runCli(['import-proficiently', '--from', a, '--to', b], io())).toBe(0);
    expect(fs.readFileSync(path.join(b, 'profile.md'), 'utf8')).toBe('x');
  });

  it('returns 2 with usage on an unknown flag, a missing value, or a positional argument', async () => {
    for (const args of [['--bogus'], ['--from'], ['--to'], ['stray'], ['--from', '/a', '--bogus']]) {
      const i = io();
      expect(await runCli(['import-proficiently', ...args], i)).toBe(2);
      expect(i.errLines.join('\n')).toContain('Usage');
    }
    expect(fs.existsSync(dst)).toBe(false);
  });

  it('returns 1 with a message on overlap', async () => {
    seed();
    const i = io();
    expect(await runCli(['import-proficiently', '--to', path.join(src, 'inner')], i)).toBe(1);
    expect(i.errLines.join('\n')).toMatch(/overlap/i);
    expect(fs.existsSync(path.join(src, 'inner'))).toBe(false);
  });
});
