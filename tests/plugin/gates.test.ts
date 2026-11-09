import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(__dirname, '..', '..');
const skillsDir = path.join(root, 'skills');

const scripts = {
  'tailor-resume': path.join(skillsDir, 'tailor-resume', 'scripts', 'compile-latex.sh'),
  'cover-letter': path.join(skillsDir, 'cover-letter', 'scripts', 'compile-latex.sh'),
};

const skillText = (name: string): string => readFileSync(path.join(skillsDir, name, 'SKILL.md'), 'utf8');
const checkCall = /node "\$CLI" humanize check/;

describe('compile scripts: static shape', () => {
  for (const [skill, file] of Object.entries(scripts)) {
    describe(skill, () => {
      it('exists, is executable and starts with a shebang', () => {
        expect(existsSync(file)).toBe(true);
        expect(statSync(file).mode & 0o111).not.toBe(0);
        expect(readFileSync(file, 'utf8').startsWith('#!')).toBe(true);
      });

      it('uses set -eu and never eval', () => {
        const text = readFileSync(file, 'utf8');
        expect(text).toMatch(/^set -eu$/m);
        expect(text).not.toMatch(/\beval\b/);
      });

      it('runs the humanize check before the compiler', () => {
        const text = readFileSync(file, 'utf8');
        const check = text.search(checkCall);
        const compiler = text.indexOf('pdflatex');
        expect(check).toBeGreaterThan(-1);
        expect(compiler).toBeGreaterThan(-1);
        expect(check).toBeLessThan(compiler);
      });

      it('finds the CLI beside the plugin and allows JOBHUNT_CLI to override it', () => {
        const text = readFileSync(file, 'utf8');
        expect(text).toContain('JOBHUNT_CLI');
        expect(text).toContain('dist/cli-main.js');
      });
    });
  }
});

describe('skill text', () => {
  it('both skills require the full humanizer, once', () => {
    for (const name of ['tailor-resume', 'cover-letter']) {
      const text = skillText(name);
      expect(text, name).toContain('full humanizer');
      expect(text, name).toMatch(/\bonce\b/);
      expect(text, name).toContain('jobhunt humanize record');
      expect(text, name).toContain('compile-latex.sh');
    }
  });

  it('tailor-resume has a Prerequisites heading that registers the variants as sources', () => {
    const text = skillText('tailor-resume');
    expect(text).toMatch(/^#{2,3} Prerequisites/m);
    expect(text).toContain('jobhunt humanize register-source');
  });

  it('tailor-resume exempts facts and placeholders and allows a recorded user skip', () => {
    const text = skillText('tailor-resume');
    expect(text).toMatch(/facts/i);
    expect(text).toContain('--skipped-by-user');
  });

  it('cover-letter fills placeholders after the body is recorded', () => {
    const text = skillText('cover-letter');
    const record = text.indexOf('jobhunt humanize record');
    const fill = text.search(/fill(s|ed|ing)? (in )?(the )?placeholders/i);
    expect(record).toBeGreaterThan(-1);
    expect(fill).toBeGreaterThan(record);
    expect(text).toMatch(/placeholders[^.]*after[^.]*recorded|after[^.]*body[^.]*recorded[^.]*placeholders/i);
    expect(text).toMatch(/no second (humanizer )?pass|does not need a second pass/i);
    expect(text).toContain('--skipped-by-user');
  });
});

describe.skipIf(process.platform === 'win32')('compile scripts: behaviour with stubs', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  interface Rig {
    tmp: string;
    tex: string;
    marker: string;
    run: (script: string, env?: Record<string, string>) => ReturnType<typeof spawnSync>;
  }

  function rig(opts: { checkExit: number }): Rig {
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'jobhunt-gates-'));
    dirs.push(tmp);
    const bin = path.join(tmp, 'bin');
    mkdirSync(bin);
    const marker = path.join(tmp, 'pdflatex-called');
    const checkLog = path.join(tmp, 'check-args');
    // A fake pdflatex records its flags and working directory.
    writeFileSync(path.join(bin, 'pdflatex'), `#!/bin/sh\necho "$PWD :: $*" >> "${marker}"\nexit 0\n`);
    chmodSync(path.join(bin, 'pdflatex'), 0o755);
    // A fake CLI: records its arguments and exits with the chosen code.
    const cli = path.join(tmp, 'fake-cli.js');
    writeFileSync(
      cli,
      `require('node:fs').appendFileSync(${JSON.stringify(checkLog)}, process.argv.slice(2).join(' ') + '\\n');\n` +
        `if (${opts.checkExit} !== 0) console.error('jobhunt: stub says the text has not been through the humanizer');\n` +
        `process.exit(${opts.checkExit});\n`,
    );
    const sub = path.join(tmp, 'work dir');
    mkdirSync(sub);
    const tex = path.join(sub, 'resume one.tex');
    writeFileSync(tex, '\\documentclass{article}\\begin{document}Hi\\end{document}\n');
    return {
      tmp,
      tex,
      marker,
      run: (script, env = {}) =>
        spawnSync('/bin/sh', [script, tex], {
          encoding: 'utf8',
          cwd: tmp,
          env: { PATH: `${bin}:${process.env.PATH ?? ''}`, HOME: tmp, JOBHUNT_CLI: cli, ...env },
        }),
    };
  }

  for (const [skill, script] of Object.entries(scripts)) {
    describe(skill, () => {
      it('exits 1 and never runs the compiler when the check fails', () => {
        const r = rig({ checkExit: 1 });
        const out = r.run(script);
        expect(out.status).toBe(1);
        expect(out.stderr).toContain('has not been through the humanizer');
        expect(existsSync(r.marker)).toBe(false);
      });

      it('exits 1 when the check exits with a usage error too', () => {
        const r = rig({ checkExit: 2 });
        expect(r.run(script).status).toBe(1);
        expect(existsSync(r.marker)).toBe(false);
      });

      it('runs the compiler twice with the right flags in the file directory when the check passes', () => {
        const r = rig({ checkExit: 0 });
        const out = r.run(script);
        expect(out.status).toBe(0);
        const calls = readFileSync(r.marker, 'utf8').trim().split('\n');
        expect(calls).toHaveLength(2);
        for (const call of calls) {
          expect(call).toContain('-interaction=nonstopmode -halt-on-error');
          expect(call).toContain('resume one.tex');
          expect(call.startsWith(path.join(r.tmp, 'work dir'))).toBe(true);
        }
        const args = readFileSync(path.join(r.tmp, 'check-args'), 'utf8');
        expect(args).toContain('humanize check');
        expect(args).toContain('resume one.tex');
      });

      it('exits 1 without running the compiler when the CLI is missing', () => {
        const r = rig({ checkExit: 0 });
        const out = r.run(script, { JOBHUNT_CLI: path.join(r.tmp, 'no-such-cli.js') });
        expect(out.status).toBe(1);
        expect(out.stderr).toMatch(/first-run build|npm run build|bootstrap/i);
        expect(existsSync(r.marker)).toBe(false);
      });

      it('exits 1 with an install hint when pdflatex is not installed', () => {
        const r = rig({ checkExit: 0 });
        // A PATH holding only node, dirname and basename, so pdflatex cannot be found.
        const min = path.join(r.tmp, 'minbin');
        mkdirSync(min);
        for (const tool of ['dirname', 'basename']) {
          const found = ['/usr/bin', '/bin'].map((d) => path.join(d, tool)).find((p) => existsSync(p));
          if (found) symlinkSync(found, path.join(min, tool));
        }
        symlinkSync(process.execPath, path.join(min, 'node'));
        const out = spawnSync('/bin/sh', [script, r.tex], {
          encoding: 'utf8',
          cwd: r.tmp,
          env: { PATH: min, HOME: r.tmp, JOBHUNT_CLI: path.join(r.tmp, 'fake-cli.js') },
        });
        expect(out.status).toBe(1);
        expect(out.stderr).toMatch(/TeX/);
        expect(out.stderr).toMatch(/texlive/i);
      });

      it('exits 2 with a usage line when no file is given, and 1 when the file does not exist', () => {
        const r = rig({ checkExit: 0 });
        const noArg = spawnSync('/bin/sh', [script], { encoding: 'utf8', cwd: r.tmp, env: { PATH: process.env.PATH ?? '', JOBHUNT_CLI: path.join(r.tmp, 'fake-cli.js') } });
        expect(noArg.status).toBe(2);
        const missing = spawnSync('/bin/sh', [script, path.join(r.tmp, 'nope.tex')], { encoding: 'utf8', cwd: r.tmp, env: { PATH: process.env.PATH ?? '', JOBHUNT_CLI: path.join(r.tmp, 'fake-cli.js') } });
        expect(missing.status).toBe(1);
      });
    });
  }
});
