import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const src = path.resolve(__dirname, '../../src');

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'web' ? [] : walk(full);
    return full.endsWith('.ts') ? [full] : [];
  });
}

describe('user-visible product name', () => {
  it('says jobhunt, not linkedin-mcp, in messages and logs (resource URIs and the default data folder keep the old name)', () => {
    const offenders: string[] = [];
    for (const file of walk(src)) {
      fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (!line.includes('linkedin-mcp')) return;
        if (line.includes('linkedin-mcp://')) return;
        if (line.includes("'share', 'linkedin-mcp'")) return;
        offenders.push(`${path.relative(src, file)}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});
