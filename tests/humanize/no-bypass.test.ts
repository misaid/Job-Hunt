import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(__dirname, '../../src');

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });
}

describe('humanizer gate bypass', () => {
  it('skipHumanizerGate: true appears only in the dashboard review() path for owner-typed text', () => {
    const hits: string[] = [];
    for (const file of walk(SRC)) {
      fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (/skipHumanizerGate\s*:\s*true/.test(line)) hits.push(`${path.relative(SRC, file)}:${i + 1}`);
      });
    }
    expect(hits.map((h) => h.split(':')[0])).toEqual(['dashboard/actions-impl.ts']);
    expect(hits).toHaveLength(1);
  });
});
