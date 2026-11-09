import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildServer } from '../../src/mcp/build-server.js';

const root = path.resolve(import.meta.dirname, '..', '..');
const prompt = fs.readFileSync(path.join(root, 'docs', 'jobhunt-agent-prompt.md'), 'utf8');

// The tool names the real server registers (the handlers are never called, so empty dependencies are enough).
const registered = Object.keys((buildServer({} as never) as unknown as { _registeredTools: Record<string, unknown> })._registeredTools).sort();

describe('docs/jobhunt-agent-prompt.md', () => {
  it('documents every tool the server registers', () => {
    const missing = registered.filter((name) => !new RegExp('`' + name + '(\\(|`)').test(prompt));
    expect(missing).toEqual([]);
  });

  it('states the right tool count', () => {
    expect(prompt).toContain(`Tool catalog (${registered.length} tools)`);
  });

  it('does not document a tool that does not exist', () => {
    // A catalog row starts with a backticked name; every one must be a registered tool.
    const rows = [...prompt.matchAll(/^\| `([a-z_]+)(?:\(|`)/gm)].map((m) => m[1]!);
    const unknown = rows.filter((name) => !registered.includes(name));
    expect(unknown).toEqual([]);
  });

  it('carries the rules an agent must not break', () => {
    for (const phrase of [
      'Never click Submit',
      'Never tick privacy',
      'Use only tabs you opened',
      'record_humanized',
      'HUMANIZER_REQUIRED',
      'campaign_started',
      'record_submission',
      'alreadyRecorded',
    ]) {
      expect(prompt, phrase).toContain(phrase);
    }
  });

  it('is linked from the README', () => {
    expect(fs.readFileSync(path.join(root, 'README.md'), 'utf8')).toContain('docs/jobhunt-agent-prompt.md');
  });
});
