// Stale-dist caveat: the real-CLI tests below run `dist/cli-main.js`, not src/. They pass or fail against
// whatever was last built, so rebuild (`npm run build`) after editing src/ before running the plugin tests.
// A build in a vitest globalSetup would slow every run, so this is documented rather than automated.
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

  it('tailor-resume registers only the changed fact line, never the whole resume or reworded prose', () => {
    const text = skillText('tailor-resume');
    expect(text).toContain('ONLY the changed fact line');
    expect(text).toMatch(/Never run `register-source` \(or `record`\) on the whole resume/);
    expect(text).toMatch(/\\input.*\\include|\\include.*\\input/);
  });

  it('tailor-resume orders its steps 3a, 3c, then the save-and-present step', () => {
    const text = skillText('tailor-resume');
    const a = text.indexOf('### Step 3a');
    const c = text.indexOf('### Step 3c');
    const out = text.indexOf('### Step 3d');
    expect(a).toBeGreaterThan(-1);
    expect(c).toBeGreaterThan(a);
    expect(out).toBeGreaterThan(c);
    expect(text.indexOf('Present the resume to the user')).toBeGreaterThan(c);
  });

  it('cover-letter registers the template at setup and only a fills-only file after the body', () => {
    const text = skillText('cover-letter');
    expect(text).toMatch(/^## Prerequisites/m);
    expect(text).toContain('jobhunt humanize register-source <base-letter.tex>');
    expect(text).toContain('Write ONLY the filled-in lines');
    expect(text).toContain('fills.tex');
    expect(text).toContain('NO body prose');
    expect(text).toMatch(/Never run `register-source` \(or `record`\) on a file that contains body prose to get past a failed check/);
    expect(text).not.toMatch(/register-source DATA_DIR\/jobs\/\[folder\]\/cover-letter\.tex/);
    expect(text).toMatch(/\\input.*\\include|\\include.*\\input/);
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

const realCli = path.join(root, 'dist', 'cli-main.js');

describe.skipIf(process.platform === 'win32' || !existsSync(realCli))(
  'humanizer gate with the real built CLI (needs `npm run build`; skipped when dist/cli-main.js is missing)',
  () => {
    const dirs: string[] = [];
    afterEach(() => {
      for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
    });

    const template = [
      '\\documentclass{letter}',
      '\\begin{document}',
      '',
      'Dear Hiring Team at COMPANY_PLACEHOLDER,',
      '',
      'BODY_PLACEHOLDER',
      '',
      'Regards, NAME_PLACEHOLDER',
      '\\end{document}',
      '',
    ].join('\n');
    const body = 'I cut the review time in half at my last job by building an internal tool for the team.';
    const other = 'Something nobody has humanized, in a long enough sentence to count.';

    function cli(data: string, args: string[], env: Record<string, string> = {}) {
      return spawnSync(process.execPath, [realCli, ...args], {
        encoding: 'utf8',
        env: { PATH: process.env.PATH ?? '', HOME: data, JOBHUNT_DIR: path.join(data, 'jh'), ...env },
      });
    }

    // Template registered at setup, body recorded, then ONLY the filled-in lines registered.
    function setup() {
      const data = mkdtempSync(path.join(os.tmpdir(), 'jobhunt-gates-real-'));
      dirs.push(data);
      const f = (name: string, text: string): string => {
        const p = path.join(data, name);
        writeFileSync(p, text);
        return p;
      };
      const letter = (b: string): string =>
        template.replace('COMPANY_PLACEHOLDER', 'Acme Robotics').replace('NAME_PLACEHOLDER', 'Sam Example').replace('BODY_PLACEHOLDER', b);
      expect(cli(data, ['humanize', 'register-source', f('template.tex', template)]).status).toBe(0);
      expect(cli(data, ['humanize', 'record', f('body.tex', `${body}\n`)]).status).toBe(0);
      const fills = f('fills.tex', 'Dear Hiring Team at Acme Robotics,\n\nRegards, Sam Example\n');
      expect(cli(data, ['humanize', 'register-source', fills]).status).toBe(0);
      return { data, f, letter };
    }

    it('passes when the template is registered, the body recorded and the fills registered', () => {
      const { data, f, letter } = setup();
      const r = cli(data, ['humanize', 'check', f('letter.tex', letter(body))]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      // The same letter with the body sentence reworded must fail (see the next test); here the pass is the point.
    });

    it('fails when a body sentence was reworded after recording', () => {
      const { data, f, letter } = setup();
      const reworded = letter(body.replace('cut the review time in half', 'slashed review time by 50%'));
      const out = cli(data, ['humanize', 'check', f('reworded.tex', reworded)]);
      expect(out.status).toBe(1);
      expect(out.stderr).toContain('has not been through the humanizer');
    });

    it('passes the reworded letter with JOBHUNT_REQUIRE_HUMANIZER=0 and says enforcement is off', () => {
      const { data, f, letter } = setup();
      const file = f('reworded.tex', letter(other));
      expect(cli(data, ['humanize', 'check', file]).status).toBe(1);
      const off = cli(data, ['humanize', 'check', file], { JOBHUNT_REQUIRE_HUMANIZER: '0' });
      expect(off.status).toBe(0);
      expect(off.stdout).toContain('humanizer enforcement is off');
    });

    it('the compile script honors the off switch end to end (stub pdflatex)', () => {
      const { data, f, letter } = setup();
      const bin = path.join(data, 'bin');
      mkdirSync(bin);
      const marker = path.join(data, 'compiled');
      writeFileSync(path.join(bin, 'pdflatex'), `#!/bin/sh\necho x >> "${marker}"\n`);
      chmodSync(path.join(bin, 'pdflatex'), 0o755);
      const file = f('unhumanized.tex', letter(other));
      const run = (extra: Record<string, string>) =>
        spawnSync('/bin/sh', [scripts['cover-letter'], file], {
          encoding: 'utf8',
          env: { PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: data, JOBHUNT_DIR: path.join(data, 'jh'), JOBHUNT_CLI: realCli, ...extra },
        });
      expect(run({}).status).toBe(1);
      expect(existsSync(marker)).toBe(false);
      expect(run({ JOBHUNT_REQUIRE_HUMANIZER: '0' }).status).toBe(0);
      expect(existsSync(marker)).toBe(true);
    });
  },
);
