import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PALETTES } from '../../src/web/lib/appearance';

/**
 * Every palette defines the tokens it owns in both modes, and the text and accent pairs meet WCAG AA. Graphite (the
 * default) comes from tokens.css; the rest from palettes.css. The contrast is computed here from the hex values.
 */

const tokensCss = readFileSync('src/web/tokens.css', 'utf8');
const palettesCss = readFileSync('src/web/palettes.css', 'utf8');
const OWNED = ['canvas', 'surface', 'surface-2', 'line', 'ink', 'ink-muted', 'violet', 'on-violet', 'violet-soft', 'violet-ink', 'brand'] as const;

function varsIn(block: string): Record<string, string> {
  return Object.fromEntries([...block.matchAll(/--jh-([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1]!, m[2]!.toLowerCase()]));
}
function blockAfter(css: string, selector: string): string {
  const at = css.indexOf(`${selector} {`);
  if (at === -1) throw new Error(`missing ${selector}`);
  return css.slice(at, css.indexOf('}', at));
}
function tokensFor(id: string, mode: 'light' | 'dark'): Record<string, string> {
  if (id === 'graphite') return varsIn(blockAfter(tokensCss, mode === 'light' ? ':root' : ':root[data-theme="dark"]'));
  return varsIn(blockAfter(palettesCss, mode === 'light' ? `:root[data-palette="${id}"]` : `:root[data-palette="${id}"][data-theme="dark"]`));
}
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe('palettes', () => {
  it('lists Graphite as the default and keeps Midnight (the old indigo) as an option', () => {
    expect(PALETTES[0]?.id).toBe('graphite');
    expect(PALETTES.map((p) => p.id)).toEqual(expect.arrayContaining(['graphite', 'midnight', 'forest', 'sand', 'slate']));
  });

  for (const { id } of PALETTES) {
    for (const mode of ['light', 'dark'] as const) {
      describe(`${id} ${mode}`, () => {
        const t = tokensFor(id, mode);
        it('defines every token a palette owns', () => {
          for (const name of OWNED) expect(t[name], `--jh-${name}`).toMatch(/^#[0-9a-f]{6}$/);
        });
        it('has the system-dark block match the forced-dark block', () => {
          if (mode === 'light') return;
          const sys = id === 'graphite'
            ? varsIn(blockAfter(tokensCss, ':root:not([data-theme="light"])'))
            : varsIn(blockAfter(palettesCss, `:root[data-palette="${id}"]:not([data-theme="light"])`));
          for (const name of OWNED) expect(sys[name], name).toBe(t[name]);
        });
        it('meets AA for body and secondary text, links, and text on the filled accent', () => {
          for (const bg of ['canvas', 'surface', 'surface-2'] as const) {
            expect(contrast(t.ink!, t[bg]!), `ink on ${bg}`).toBeGreaterThanOrEqual(4.5);
            expect(contrast(t['ink-muted']!, t[bg]!), `ink-muted on ${bg}`).toBeGreaterThanOrEqual(4.5);
            expect(contrast(t['violet-ink']!, t[bg]!), `accent ink on ${bg}`).toBeGreaterThanOrEqual(4.5);
          }
          expect(contrast(t['on-violet']!, t.violet!), 'text on the accent fill').toBeGreaterThanOrEqual(4.5);
          expect(contrast(t['violet-ink']!, t['violet-soft']!), 'accent ink on accent soft').toBeGreaterThanOrEqual(4.5);
          // The accent as a focus ring or a filled control against the card: at least 3:1 (non-text).
          expect(contrast(t.violet!, t.surface!), 'accent on surface').toBeGreaterThanOrEqual(3);
        });
        it('matches the preview swatch shown in Settings', () => {
          const swatch = PALETTES.find((p) => p.id === id)!.swatch[mode];
          expect(swatch.canvas).toBe(t.canvas);
          expect(swatch.surface).toBe(t.surface);
          expect(swatch.accent).toBe(t.violet);
          expect(swatch.ink).toBe(t.ink);
        });
      });
    }
  }
});
