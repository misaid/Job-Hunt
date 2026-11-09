import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { commands, runCli } from '../../src/cli/main.js';
import { isHumanized, readLedger, hashText } from '../../src/humanize/ledger.js';
import { fakeIo } from './helpers.js';

let dir: string;
let work: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-hcli-'));
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-hcli-work-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(work, { recursive: true, force: true });
});

const io = () => fakeIo({ env: { JOBHUNT_DIR: dir } });
const write = (name: string, text: string) => { const p = path.join(work, name); fs.writeFileSync(p, text); return p; };

describe('jobhunt humanize', () => {
  it('is registered in the command table', () => {
    expect(commands['humanize']).toBeTypeOf('function');
  });

  it('prints usage and returns 2 without a subcommand or with an unknown one', async () => {
    const a = io();
    expect(await runCli(['humanize'], a)).toBe(2);
    expect(a.errLines.join('\n')).toContain('record');
    const b = io();
    expect(await runCli(['humanize', 'frob'], b)).toBe(2);
  });

  it('check fails for an unrecorded file, naming the first failing paragraph', async () => {
    const f = write('letter.txt', 'First paragraph that is certainly recorded.\n\nSecond paragraph nobody has humanized yet.\n');
    const first = write('first.txt', 'First paragraph that is certainly recorded.');
    expect(await runCli(['humanize', 'record', first], io())).toBe(0);
    const j = io();
    expect(await runCli(['humanize', 'check', f], j)).toBe(1);
    const msg = j.errLines.join('\n');
    expect(msg).toContain('Second paragraph nobody');
    expect(msg).not.toContain('First paragraph');
    expect(msg).toContain('humanizer');
  });

  it('check passes with a note when JOBHUNT_REQUIRE_HUMANIZER=0, but still fails on an unreadable file', async () => {
    const f = write('off.txt', 'Text that nobody has humanized, long enough to count.');
    expect(await runCli(['humanize', 'check', f], io())).toBe(1);
    const off = fakeIo({ env: { JOBHUNT_DIR: dir, JOBHUNT_REQUIRE_HUMANIZER: '0' } });
    expect(await runCli(['humanize', 'check', f], off)).toBe(0);
    expect(off.outLines.join('\n')).toContain('humanizer enforcement is off (JOBHUNT_REQUIRE_HUMANIZER=0)');
    const missing = fakeIo({ env: { JOBHUNT_DIR: dir, JOBHUNT_REQUIRE_HUMANIZER: '0' } });
    expect(await runCli(['humanize', 'check', path.join(work, 'nope.txt')], missing)).toBe(1);
  });

  it('check accepts a paragraph whose only long line is recorded, even with a short LaTeX line beside it', async () => {
    const line = write('line.txt', 'Regards, Sam Example');
    expect(await runCli(['humanize', 'register-source', line], io())).toBe(0);
    const f = write('closing.tex', 'Regards, Sam Example\n\\end{document}\n');
    expect(await runCli(['humanize', 'check', f], io())).toBe(0);
    const g = write('other.tex', 'Regards, Someone Else Entirely\n\\end{document}\n');
    expect(await runCli(['humanize', 'check', g], io())).toBe(1);
  });

  it('record then check passes for the whole file, and for each paragraph separately', async () => {
    const text = 'Dear team,\n\nI built the ingestion pipeline at my last job and ran it for years.\n\nI would like to do the same for you.\n';
    const f = write('letter.txt', text);
    expect(await runCli(['humanize', 'check', f], io())).toBe(1);
    const rec = io();
    expect(await runCli(['humanize', 'record', f], rec)).toBe(0);
    expect(rec.outLines.join('\n')).toMatch(/recorded/i);
    expect(await runCli(['humanize', 'check', f], io())).toBe(0);
    const part = write('part.txt', 'I would like to do the same for you.');
    expect(await runCli(['humanize', 'check', part], io())).toBe(0);
    expect(isHumanized(dir, text)).toBe(true);
  });

  it('check ignores trivial paragraphs but still needs the long ones recorded', async () => {
    const f = write('x.txt', 'Dear team,\n\nThis paragraph is long enough to need a check.\n');
    expect(await runCli(['humanize', 'check', f], io())).toBe(1);
    const rec = write('y.txt', 'This paragraph is long enough to need a check.');
    await runCli(['humanize', 'record', rec], io());
    expect(await runCli(['humanize', 'check', f], io())).toBe(0);
  });

  it('check on an edited resume passes unedited lines from a registered source and fails the edited one', async () => {
    const variant = ['\\begin{itemize}', '\\item Cut p95 latency by forty percent across checkout', '\\item Mentored four junior engineers on call', '\\end{itemize}'].join('\n');
    const src = write('variant.tex', variant);
    expect(await runCli(['humanize', 'register-source', src], io())).toBe(0);
    expect(await runCli(['humanize', 'check', src], io())).toBe(0);

    const edited = variant.replace('four junior engineers', 'five junior engineers');
    const ef = write('edited.tex', edited);
    const bad = io();
    expect(await runCli(['humanize', 'check', ef], bad)).toBe(1);
    expect(bad.errLines.join('\n')).toContain('five junior engineers');

    const edits = write('edits.txt', '\\item Mentored five junior engineers on call');
    expect(await runCli(['humanize', 'record', edits], io())).toBe(0);
    expect(await runCli(['humanize', 'check', ef], io())).toBe(0);
  });

  it('register-source accepts several files', async () => {
    const a = write('a.tex', 'Alpha line that is long enough to count.');
    const b = write('b.tex', 'Beta line that is long enough to count.');
    expect(await runCli(['humanize', 'register-source', a, b], io())).toBe(0);
    expect(isHumanized(dir, 'Alpha line that is long enough to count.')).toBe(true);
    expect(isHumanized(dir, 'Beta line that is long enough to count.')).toBe(true);
    expect(readLedger(dir).ledger.entries[hashText('Alpha line that is long enough to count.')]?.kind).toBe('source');
  });

  it('reports a missing file or no file argument', async () => {
    const a = io();
    expect(await runCli(['humanize', 'check', path.join(work, 'missing.txt')], a)).toBe(1);
    expect(a.errLines.join('\n')).toContain('missing.txt');
    expect(await runCli(['humanize', 'check'], io())).toBe(2);
    expect(await runCli(['humanize', 'register-source'], io())).toBe(2);
  });

  it('check fails on an empty file', async () => {
    const f = write('empty.txt', '  \n');
    expect(await runCli(['humanize', 'check', f], io())).toBe(1);
  });

  it('writes under JOBHUNT_DIR only, never the home directory', async () => {
    const f = write('p.txt', 'A long enough paragraph to be recorded here.');
    const i = fakeIo({ env: { JOBHUNT_DIR: dir }, home: path.join(work, 'home') });
    await runCli(['humanize', 'record', f], i);
    expect(fs.existsSync(path.join(work, 'home'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'humanized.json'))).toBe(true);
  });
});
