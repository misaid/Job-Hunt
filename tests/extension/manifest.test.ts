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

  it('injects the apply panel only on the ATS allowlist, with no new permissions', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join('extension', 'manifest.json'), 'utf8')) as {
      permissions: string[];
      host_permissions: string[];
      web_accessible_resources?: unknown;
      content_scripts: Array<{ matches: string[]; js: string[]; css?: string[]; run_at: string; all_frames: boolean }>;
    };

    expect(manifest.content_scripts).toHaveLength(1);
    const cs = manifest.content_scripts[0]!;
    expect(cs.matches).toEqual([
      'https://boards.greenhouse.io/*',
      'https://job-boards.greenhouse.io/*',
      'https://jobs.lever.co/*',
      'https://jobs.eu.lever.co/*',
      'https://*.ashbyhq.com/*',
      'https://*.workable.com/*',
      'https://*.myworkdayjobs.com/*',
      'https://*.icims.com/*',
      'https://jobs.smartrecruiters.com/*',
      'https://*.indeed.com/*',
      'https://smartapply.indeed.com/*',
      'https://www.linkedin.com/jobs/*',
    ]);
    expect(cs.js).toEqual(['apply/engine.js', 'apply/adapters.js', 'apply/autopilot.js', 'apply/queue.js', 'apply/content.js']);
    // The panel styles live inside its closed shadow root, so no stylesheet is injected into ATS pages.
    expect(cs.css).toBeUndefined();
    expect(fs.existsSync(path.join('extension', 'apply', 'panel.css'))).toBe(false);
    expect(cs.run_at).toBe('document_idle');
    expect(cs.matches.join(' ')).not.toMatch(/<all_urls>|http:\/\/|\*:\/\/\*/);
    for (const file of cs.js) expect(fs.existsSync(path.join('extension', file))).toBe(true);
    // The ATS sites are content-script matches only: no extra host or API permissions.
    expect(manifest.host_permissions).toEqual(['https://www.linkedin.com/*']);
    expect([...manifest.permissions].sort()).toEqual(['debugger', 'nativeMessaging', 'storage', 'tabGroups', 'tabs']);
    expect(manifest.web_accessible_resources).toBeUndefined();
  });

  it('is included in the published package', () => {
    const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8')) as { files: string[] };
    expect(pkg.files).toContain('extension');
  });
});
