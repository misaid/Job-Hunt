import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = fs.readFileSync(path.resolve(__dirname, '../../src/web/index.css'), 'utf8');

describe('dark: utilities follow the theme toggle', () => {
  it('declares a dark variant keyed on data-theme, with the OS preference as the fallback for "system"', () => {
    expect(css).toMatch(/@custom-variant dark\b/);
    expect(css).toContain('[data-theme="dark"]');
    // "system" removes the attribute: the OS decides, unless the owner picked light.
    expect(css).toMatch(/prefers-color-scheme: dark[\s\S]*:not\(\[data-theme="light"\]\)/);
  });
});
