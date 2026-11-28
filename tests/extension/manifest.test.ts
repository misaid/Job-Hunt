import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('MV3 extension manifest', () => {
  it('declares a module worker with the APIs the bridge uses', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join('extension', 'manifest.json'), 'utf8')) as {
      manifest_version: number;
      background: { service_worker: string; type?: string };
      permissions: string[];
      host_permissions: string[];
    };

    expect(manifest.manifest_version).toBe(3);
    expect(manifest.background).toMatchObject({ service_worker: 'background.js', type: 'module' });
    expect(manifest.permissions).toEqual(expect.arrayContaining([
      'debugger', 'tabs', 'tabGroups', 'nativeMessaging', 'storage',
    ]));
    expect(manifest.permissions).not.toContain('cookies');
    expect(manifest.host_permissions).toEqual(['https://www.linkedin.com/*']);
  });

  it('is included in the published package', () => {
    const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8')) as { files: string[] };
    expect(pkg.files).toContain('extension');
  });
});
