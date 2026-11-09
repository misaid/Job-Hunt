import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// `jobhunt doctor` and the other CLI commands must run on a Node that has no node:sqlite, so nothing
// reachable from src/cli-main.ts may import it or live in src/store/ (which does). This walks the
// static import graph, so it also sees imports that only run lazily.

const SRC = path.resolve(__dirname, '../../src');

/** Source text without block comments and whole-line comments, so commented-out imports do not count. */
function stripComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n');
}

/** Every module specifier a file names: `import ... from`, `export ... from`, `import 'x'`, and `import('x')`. */
export function specifiersOf(text: string): string[] {
  const code = stripComments(text);
  const found: string[] = [];
  const patterns = [
    /\b(?:import|export)\b[^'";]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of code.matchAll(pattern)) found.push(match[1]!);
  }
  return found;
}

/** The .ts file a relative specifier points at (`./x.js` names `./x.ts`), or null when it is not one of ours. */
function resolveRelative(from: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = path.resolve(path.dirname(from), specifier);
  const candidates = [
    base.replace(/\.(?:m|c)?js$/, '.ts'),
    `${base}.ts`,
    path.join(base, 'index.ts'),
  ];
  return candidates.find((file) => file.endsWith('.ts') && fs.existsSync(file) && fs.statSync(file).isFile()) ?? null;
}

/** Walk the graph from `entry`; report each reachable file under `storeDir`, and each import of node:sqlite. */
export function findViolations(entry: string, storeDir: string): string[] {
  const seen = new Set<string>();
  const violations: string[] = [];
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    if (file.startsWith(storeDir + path.sep)) violations.push(`${file} is under the store directory`);
    for (const specifier of specifiersOf(fs.readFileSync(file, 'utf8'))) {
      if (specifier === 'node:sqlite' || specifier === 'sqlite') violations.push(`${file} imports ${specifier}`);
      const next = resolveRelative(file, specifier);
      if (next !== null) queue.push(next);
    }
  }
  return violations;
}

describe('specifiersOf', () => {
  it('reads static, multi-line, type, re-export, side-effect and dynamic imports', () => {
    const text = [
      "import a from './a.js';",
      "import { b,\n  c } from \"./b.js\";",
      "import type { T } from './t.js';",
      "export { d } from './d.js';",
      "export * from './e.js';",
      "import './side.js';",
      "const x = await import('./lazy.js');",
      "// import nope from './commented.js';",
      "/* import nope2 from './block.js'; */",
    ].join('\n');
    expect(specifiersOf(text).sort()).toEqual(['./a.js', './b.js', './d.js', './e.js', './lazy.js', './side.js', './t.js'].sort());
  });
});

describe('the CLI import graph', () => {
  it('reaches no node:sqlite import and nothing under src/store from src/cli-main.ts', () => {
    expect(fs.existsSync(path.join(SRC, 'cli-main.ts'))).toBe(true);
    expect(findViolations(path.join(SRC, 'cli-main.ts'), path.join(SRC, 'store'))).toEqual([]);
  });
});

describe('findViolations (self-test on a seeded graph)', () => {
  let tmp: string;
  beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-graph-')); });
  afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });
  const write = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
    fs.writeFileSync(path.join(tmp, rel), text);
  };

  it('is clean for a graph that avoids both', () => {
    write('main.ts', "import { a } from './a.js';\n");
    write('a.ts', "import fs from 'node:fs';\nexport const a = fs;\n");
    write('store/state.ts', "import { DatabaseSync } from 'node:sqlite';\nexport const s = DatabaseSync;\n");
    expect(findViolations(path.join(tmp, 'main.ts'), path.join(tmp, 'store'))).toEqual([]);
  });

  it('finds a node:sqlite import behind a lazy dynamic import', () => {
    write('main.ts', "const { run } = await import('./cli/run.js');\n");
    write('cli/run.ts', "import { open } from '../deep.js';\nexport const run = open;\n");
    write('deep.ts', "import { DatabaseSync } from 'node:sqlite';\nexport const open = DatabaseSync;\n");
    const violations = findViolations(path.join(tmp, 'main.ts'), path.join(tmp, 'store'));
    expect(violations).toEqual([`${path.join(tmp, 'deep.ts')} imports node:sqlite`]);
  });

  it('finds a file under the store directory reached through a re-export and a directory index', () => {
    write('main.ts', "export { thing } from './mid/index.js';\n");
    write('mid/index.ts', "import { read } from '../store/read.js';\nexport const thing = read;\n");
    write('store/read.ts', 'export const read = 1;\n');
    const violations = findViolations(path.join(tmp, 'main.ts'), path.join(tmp, 'store'));
    expect(violations).toEqual([`${path.join(tmp, 'store', 'read.ts')} is under the store directory`]);
  });

  it('survives an import cycle', () => {
    write('main.ts', "import './a.js';\n");
    write('a.ts', "import './b.js';\n");
    write('b.ts', "import './a.js';\n");
    expect(findViolations(path.join(tmp, 'main.ts'), path.join(tmp, 'store'))).toEqual([]);
  });
});
