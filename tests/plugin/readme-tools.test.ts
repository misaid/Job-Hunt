import { readAllDocs } from './doc-text.js';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildServer } from '../../src/mcp/build-server.js';

const root = path.resolve(import.meta.dirname, '..', '..');
const readme = readAllDocs();
const registered = Object.keys((buildServer({} as never) as unknown as { _registeredTools: Record<string, unknown> })._registeredTools).sort();

describe('README tool table', () => {
  it('names every tool the server registers', () => {
    const missing = registered.filter((name) => !readme.includes('`' + name + '`') && !readme.includes('`' + name + ' '));
    expect(missing).toEqual([]);
  });
});
