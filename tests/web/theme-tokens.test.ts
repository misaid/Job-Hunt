import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const tokensCss = readFileSync('src/web/tokens.css', 'utf8');
const palettesCss = readFileSync('src/web/palettes.css', 'utf8');

const OWNED = ['canvas', 'surface', 'surface-2', 'line', 'ink', 'ink-muted', 'accent', 'on-accent', 'accent-soft', 'accent-ink', 'brand'] as const;

function varsIn(block: string): Record<string, string> {
  return Object.fromEntries([...block.matchAll(/--jh-([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1]!, m[2]!.toLowerCase()]));
}
function blockAfter(css: string, selector: string): string {
  const at = css.indexOf(`${selector} {`);
  if (at === -1) throw new Error(`missing ${selector}`);
  return css.slice(at, css.indexOf('}', at));
}
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
function assertAA(t: Record<string, string>, label: string): void {
  for (const bg of ['canvas', 'surface', 'surface-2'] as const) {
    expect(contrast(t.ink!, t[bg]!), `${label} ink on ${bg}`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t['ink-muted']!, t[bg]!), `${label} muted on ${bg}`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t['accent-ink']!, t[bg]!), `${label} accent ink on ${bg}`).toBeGreaterThanOrEqual(4.5);
  }
  expect(contrast(t['on-accent']!, t.accent!), `${label} text on accent`).toBeGreaterThanOrEqual(4.5);
  expect(contrast(t['accent-ink']!, t['accent-soft']!), `${label} accent ink on soft`).toBeGreaterThanOrEqual(4.5);
  expect(contrast(t.accent!, t.surface!), `${label} accent on surface`).toBeGreaterThanOrEqual(3);
}

describe('neutral theme tokens', () => {
  for (const [label, selector] of [
    ['light', ':root'],
    ['dark', ':root[data-theme="dark"]'],
    ['system dark', ':root:not([data-theme="light"])'],
  ] as const) {
    it(`${label} defines every token and meets AA`, () => {
      const t = varsIn(blockAfter(tokensCss, selector));
      for (const name of OWNED) expect(t[name], `--jh-${name}`).toMatch(/^#[0-9a-f]{6}$/);
      assertAA(t, label);
    });
  }

  it('dim overrides both dark paths', () => {
    expect(palettesCss).toContain(':root[data-tone="dim"] {');
    const dim = varsIn(blockAfter(palettesCss, ':root[data-tone="dim"]'));
    const dark = varsIn(blockAfter(tokensCss, ':root[data-theme="dark"]'));
    expect(dim.canvas).toBe('#191919');
    expect(dim.surface).toBe('#222224');
    expect(dim['surface-2']).toBe('#2b2b2e');
    expect(dim.line).toBe('#38383c');
    expect(dim.ink).toBe('#ececea');
    expect(dim['ink-muted']).toBe('#a8a8a4');
    expect(dim.accent).toBe('#d9d9d5');
    expect(dim['on-accent']).toBe('#1a1a1c');
    expect(dim['accent-soft']).toBe('#2e2e32');
    expect(dim['accent-ink']).toBe('#e8e8e4');
    expect(dim.brand).toBe('#d9d9d5');
    for (const name of OWNED) expect(dim[name], `--jh-${name}`).toMatch(/^#[0-9a-f]{6}$/);
    assertAA(dim, 'dim');
    expect(dim.canvas).not.toBe(dark.canvas);
  });

  it('has no palette blocks for removed palettes', () => {
    for (const id of ['graphite', 'midnight', 'forest', 'sand', 'slate']) {
      expect(palettesCss).not.toContain(`data-palette="${id}"`);
    }
  });
});
