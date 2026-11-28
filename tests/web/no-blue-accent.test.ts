import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = 'src/web';
const EXTENSIONS = /\.(tsx?|css|js|html|svg)$/;
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : EXTENSIONS.test(path) ? [path] : [];
  });
}

describe('no blue accent literals remain', () => {
  it('src/web has no violet tokens, classes or old blue hex values', () => {
    const offenders: string[] = [];
    for (const file of files(ROOT)) {
      const source = readFileSync(file, 'utf8');
      if (/jh-violet|bg-violet|text-violet|ring-violet|outline-violet|#2f5fae|#8fb3e6|#264f93|#6c4dff|#5a3bf0|#7a5cff/i.test(source)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });
});
