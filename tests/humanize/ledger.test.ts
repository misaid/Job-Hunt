import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  hashText, isHumanized, normalizeText, pieces, readLedger, recordHumanized, registerSource,
} from '../../src/humanize/ledger.js';
import { assertHumanized } from '../../src/humanize/gate.js';
import { AppError } from '../../src/errors.js';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-hum-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('normalizeText and hashText', () => {
  it('ignores whitespace differences and trims', () => {
    expect(normalizeText('  Hello\n\n  there \t world ')).toBe('Hello there world');
    expect(hashText('Hello   there')).toBe(hashText(' Hello\nthere\n'));
  });

  it('unifies curly and straight quotes, single and double', () => {
    expect(hashText('She said “don’t”')).toBe(hashText('She said "don\'t"'));
    expect(hashText('‘x’')).toBe(hashText("'x'"));
  });

  it('does not unify dashes, since humanizing may change them', () => {
    expect(hashText('a — b')).not.toBe(hashText('a - b'));
    expect(hashText('a – b')).not.toBe(hashText('a — b'));
  });

  it('hashes to sha256 hex and distinguishes different words', () => {
    expect(hashText('x')).toMatch(/^[0-9a-f]{64}$/);
    expect(hashText('one')).not.toBe(hashText('two'));
  });
});

describe('recordHumanized and isHumanized', () => {
  it('is false before and true after recording, tolerating whitespace and quote variants', () => {
    expect(isHumanized(dir, 'Hi Dana, loved the “platform” talk.')).toBe(false);
    recordHumanized(dir, ['Hi Dana, loved the "platform" talk.']);
    expect(isHumanized(dir, 'Hi Dana, loved the “platform”   talk.\n')).toBe(true);
    expect(isHumanized(dir, 'Something else entirely')).toBe(false);
  });

  it('never treats empty text as humanized', () => {
    recordHumanized(dir, ['', '   ']);
    expect(isHumanized(dir, '')).toBe(false);
    expect(isHumanized(dir, '  ')).toBe(false);
  });

  it('stores kind full with a timestamp, in humanized.json', () => {
    recordHumanized(dir, ['A tailored bullet that is long enough.']);
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'humanized.json'), 'utf8'));
    expect(raw.version).toBe(1);
    const entry = raw.entries[hashText('A tailored bullet that is long enough.')];
    expect(entry.kind).toBe('full');
    expect(Number.isNaN(Date.parse(entry.at))).toBe(false);
    expect(entry.reason).toBeUndefined();
  });

  it('accepts a user skip with a reason and stores the reason', () => {
    recordHumanized(dir, ['Keep this exactly.'], { skippedByUser: { reason: 'owner said keep wording' } });
    expect(isHumanized(dir, 'Keep this exactly.')).toBe(true);
    const entry = readLedger(dir).ledger.entries[hashText('Keep this exactly.')];
    expect(entry).toMatchObject({ kind: 'skipped', reason: 'owner said keep wording' });
  });

  it('refuses a skip without a reason', () => {
    expect(() => recordHumanized(dir, ['x y z'], { skippedByUser: { reason: '   ' } })).toThrow(AppError);
    expect(fs.existsSync(path.join(dir, 'humanized.json'))).toBe(false);
  });

  it('creates the directory when missing and leaves no temp or lock files', () => {
    const nested = path.join(dir, 'a', 'b');
    recordHumanized(nested, ['hello there friend']);
    expect(fs.readdirSync(nested)).toEqual(['humanized.json']);
  });

  it('upgrades a source entry to full but keeps a full entry when the source is registered later', () => {
    const text = 'Led a team of five engineers on the billing rewrite.';
    registerSource(dir, text);
    expect(readLedger(dir).ledger.entries[hashText(text)]?.kind).toBe('source');
    recordHumanized(dir, [text]);
    expect(readLedger(dir).ledger.entries[hashText(text)]?.kind).toBe('full');
    registerSource(dir, text);
    expect(readLedger(dir).ledger.entries[hashText(text)]?.kind).toBe('full');
  });
});

describe('registerSource', () => {
  const resume = [
    '\\section{Experience}',
    '',
    '\\resumeItem{Cut p95 latency by forty percent across the checkout path}',
    '- Mentored four junior engineers through their first on-call rotation',
    '',
    'Short line',
  ].join('\n');

  it('makes the identical file content pass', () => {
    expect(isHumanized(dir, resume)).toBe(false);
    registerSource(dir, resume);
    expect(isHumanized(dir, resume)).toBe(true);
    expect(readLedger(dir).ledger.entries[hashText(resume)]?.kind).toBe('source');
  });

  it('makes non-trivial lines and paragraphs pass, including bullet-stripped lines', () => {
    registerSource(dir, resume);
    expect(isHumanized(dir, 'Mentored four junior engineers through their first on-call rotation')).toBe(true);
    expect(isHumanized(dir, '- Mentored four junior engineers through their first on-call rotation')).toBe(true);
    expect(isHumanized(dir, 'Cut p95 latency by forty percent across the checkout path}')).toBe(false);
  });

  it('skips trivial pieces (under 20 chars)', () => {
    registerSource(dir, resume);
    expect(isHumanized(dir, 'Short line')).toBe(false);
  });

  it('does not make an edited line pass', () => {
    registerSource(dir, resume);
    expect(isHumanized(dir, 'Mentored five junior engineers through their first on-call rotation')).toBe(false);
  });

  it('pieces() lists the whole text plus non-trivial paragraphs, lines and bullet-stripped lines', () => {
    const p = pieces('\\item Built the ingestion pipeline end to end\n\nOk');
    expect(p).toContain('\\item Built the ingestion pipeline end to end');
    expect(p).toContain('Built the ingestion pipeline end to end');
    expect(p).not.toContain('Ok');
    expect(p[0]).toBe(normalizeText('\\item Built the ingestion pipeline end to end\n\nOk'));
  });
});

describe('corrupt ledger', () => {
  it('reads as empty without overwriting, then the next record writes a fresh file and keeps a copy', () => {
    const file = path.join(dir, 'humanized.json');
    fs.writeFileSync(file, '{ not json');
    expect(isHumanized(dir, 'anything at all here')).toBe(false);
    expect(readLedger(dir).corrupt).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).toBe('{ not json');

    recordHumanized(dir, ['anything at all here']);
    expect(isHumanized(dir, 'anything at all here')).toBe(true);
    expect(readLedger(dir).corrupt).toBe(false);
    expect(fs.readFileSync(path.join(dir, 'humanized.json.corrupt'), 'utf8')).toBe('{ not json');
  });

  it('does not call a read error corrupt: record throws, leaves the ledger alone and makes no .corrupt copy', () => {
    // A directory where the ledger should be gives EISDIR, the same shape of failure as EACCES or EIO.
    const file = path.join(dir, 'humanized.json');
    fs.mkdirSync(file);
    fs.writeFileSync(path.join(file, 'marker'), 'x');
    const read = readLedger(dir);
    expect(read.corrupt).toBe(false);
    expect(read.readError?.code).toBe('EISDIR');
    expect(isHumanized(dir, 'anything at all here')).toBe(false);
    expect(() => recordHumanized(dir, ['anything at all here'])).toThrow(AppError);
    expect(() => registerSource(dir, 'A line long enough to be a piece of a file.')).toThrow(/humanizer ledger/);
    expect(fs.statSync(file).isDirectory()).toBe(true);
    expect(fs.readFileSync(path.join(file, 'marker'), 'utf8')).toBe('x');
    expect(fs.existsSync(`${file}.corrupt`)).toBe(false);
    expect(fs.existsSync(`${file}.lock`)).toBe(false);
  });

  it('reports no readError for a missing or readable ledger', () => {
    expect(readLedger(dir).readError).toBeUndefined();
    recordHumanized(dir, ['some text that is recorded']);
    expect(readLedger(dir).readError).toBeUndefined();
  });

  it('treats a valid JSON file with the wrong shape as corrupt', () => {
    fs.writeFileSync(path.join(dir, 'humanized.json'), JSON.stringify({ version: 1, entries: [1, 2] }));
    expect(readLedger(dir).corrupt).toBe(true);
    expect(isHumanized(dir, 'whatever text')).toBe(false);
  });

  it('ignores individual malformed entries', () => {
    const hash = hashText('good text here');
    fs.writeFileSync(path.join(dir, 'humanized.json'), JSON.stringify({
      version: 1,
      entries: { [hash]: { at: '2026-01-01T00:00:00Z', kind: 'full' }, [hashText('bad')]: { kind: 'nope' } },
    }));
    expect(isHumanized(dir, 'good text here')).toBe(true);
    expect(isHumanized(dir, 'bad')).toBe(false);
  });

  it('does not create the directory or file on a read', () => {
    const missing = path.join(dir, 'nope');
    expect(isHumanized(missing, 'text text text')).toBe(false);
    expect(fs.existsSync(missing)).toBe(false);
  });
});

describe('concurrent recording', () => {
  it('does not lose entries across many parallel calls in one process', async () => {
    const texts = Array.from({ length: 40 }, (_, i) => `Concurrent message number ${i}`);
    await Promise.all(texts.map((t) => Promise.resolve().then(() => recordHumanized(dir, [t]))));
    for (const t of texts) expect(isHumanized(dir, t)).toBe(true);
    expect(Object.keys(readLedger(dir).ledger.entries)).toHaveLength(40);
  });

  it('does not lose entries across child processes', async () => {
    const script = path.join(dir, 'child.mts');
    const ledgerPath = path.resolve('src/humanize/ledger.ts');
    fs.writeFileSync(script, `import { recordHumanized } from ${JSON.stringify(ledgerPath)};
const [dir, tag] = process.argv.slice(2);
for (let i = 0; i < 8; i += 1) recordHumanized(dir, [tag + ' entry ' + i]);
`);
    const run = (tag: string) => new Promise<number>((resolve) => {
      const child = spawn(process.execPath, ['--import', 'tsx', script, path.join(dir, 'led'), tag], { cwd: path.resolve('.'), stdio: 'ignore' });
      child.on('close', (code) => resolve(code ?? 1));
    });
    const codes = await Promise.all(['a', 'b', 'c', 'd'].map(run));
    expect(codes).toEqual([0, 0, 0, 0]);
    expect(Object.keys(readLedger(path.join(dir, 'led')).ledger.entries)).toHaveLength(32);
  }, 60_000);

  it('recovers from a stale lock file', () => {
    fs.writeFileSync(path.join(dir, 'humanized.json.lock'), 'dead');
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(path.join(dir, 'humanized.json.lock'), old, old);
    recordHumanized(dir, ['after a crashed writer']);
    expect(isHumanized(dir, 'after a crashed writer')).toBe(true);
    expect(fs.existsSync(path.join(dir, 'humanized.json.lock'))).toBe(false);
  });
});

describe('assertHumanized', () => {
  const cfg = (over: Partial<{ jobhuntDir: string; requireHumanizer: boolean }> = {}) => ({ config: { jobhuntDir: dir, requireHumanizer: true, ...over } });

  it('throws HUMANIZER_REQUIRED with the exact hint when unrecorded', () => {
    try {
      assertHumanized(cfg(), 'Hello there, quick note.');
      throw new Error('expected a throw');
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      const e = err as AppError;
      expect(e.code).toBe('HUMANIZER_REQUIRED');
      expect(e.remedy).toBe('Run the full humanizer skill on this text, then call record_humanized with the final text.');
      expect(e.message.length).toBeGreaterThan(10);
    }
  });

  it('passes once recorded, and for a user skip', () => {
    recordHumanized(dir, ['Hello there, quick note.']);
    expect(() => assertHumanized(cfg(), 'Hello there, quick note.')).not.toThrow();
    recordHumanized(dir, ['Skipped text.'], { skippedByUser: { reason: 'user asked' } });
    expect(() => assertHumanized(cfg(), 'Skipped text.')).not.toThrow();
  });

  it('is bypassed when requireHumanizer is false', () => {
    expect(() => assertHumanized(cfg({ requireHumanizer: false }), 'never recorded')).not.toThrow();
  });
});
