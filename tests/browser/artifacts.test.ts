import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { withArtifacts } from '../../src/browser/artifacts.js';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const fakePage = () => ({
  screenshot: async ({ path: target }: { path: string }) => fs.writeFileSync(target, 'png'),
  content: async () => '<html><body>broken</body></html>',
});

describe('withArtifacts', () => {
  it('passes results through untouched on success', async () => {
    expect(await withArtifacts(fakePage(), dir, 'search', async () => 42)).toBe(42);
  });

  it('writes screenshot and HTML, then throws SELECTOR_FAILED with the path', async () => {
    try {
      await withArtifacts(fakePage(), dir, 'search', async () => { throw new Error('no such element'); });
      throw new Error('expected a throw');
    } catch (err) {
      expect((err as { code?: string }).code).toBe('SELECTOR_FAILED');
      const artifactPath = (err as { details?: { artifactPath?: string } }).details?.artifactPath;
      expect(artifactPath).toBeTruthy();
      expect(fs.existsSync(path.join(artifactPath as string, 'page.png'))).toBe(true);
      expect(fs.readFileSync(path.join(artifactPath as string, 'page.html'), 'utf8')).toContain('broken');
    }
  });

  it('writes a JSON page-state dump when the page provides one', async () => {
    const dump = { url: 'https://www.linkedin.com/feed/', messageControls: [{ text: 'Message', visible: true }] };
    const page = { ...fakePage(), diagnostics: async () => dump };
    try {
      await withArtifacts(page, dir, 'message', async () => { throw new Error('wrong thread'); });
      throw new Error('expected a throw');
    } catch (err) {
      const artifactPath = (err as { details?: { artifactPath?: string } }).details?.artifactPath as string;
      expect(JSON.parse(fs.readFileSync(path.join(artifactPath, 'diagnostics.json'), 'utf8'))).toEqual(dump);
    }
  });

  it('does not swallow AppErrors that already carry a code', async () => {
    const original = Object.assign(new Error('rate limited'), { code: 'RATE_LIMITED' });
    try {
      await withArtifacts(fakePage(), dir, 'search', async () => { throw original; });
      throw new Error('expected a throw');
    } catch (err) {
      expect(err).toBe(original);
    }
  });
});
