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

  it('sepia gives the light palette warm paper and crisp ink', () => {
    const sepia = varsIn(blockAfter(palettesCss, ':root[data-tone="sepia"]'));
    expect(sepia).toEqual({
      canvas: '#f4f1ea',
      surface: '#fbf9f4',
      'surface-2': '#eeeade',
      line: '#ded8ca',
      ink: '#1d1b17',
      'ink-muted': '#625c52',
      accent: '#4a443c',
      'on-accent': '#fbf9f4',
      'accent-soft': '#e8e2d6',
      'accent-ink': '#37322b',
      brand: '#4a443c',
    });
    for (const name of OWNED) expect(sepia[name], `--jh-${name}`).toMatch(/^#[0-9a-f]{6}$/);
    assertAA(sepia, 'sepia');
  });

  it('slate gives the dark palette cool graphite and crisp ink', () => {
    const slate = varsIn(blockAfter(palettesCss, ':root[data-tone="slate"]'));
    expect(slate).toEqual({
      canvas: '#15181c',
      surface: '#1c2025',
      'surface-2': '#23282f',
      line: '#313842',
      ink: '#eceef2',
      'ink-muted': '#a7afba',
      accent: '#d8dde4',
      'on-accent': '#15181c',
      'accent-soft': '#282e36',
      'accent-ink': '#d8dde4',
      brand: '#a9b2bd',
    });
    for (const name of OWNED) expect(slate[name], `--jh-${name}`).toMatch(/^#[0-9a-f]{6}$/);
    assertAA(slate, 'slate');
  });

  for (const [tone, expected] of [
    ['rose-pine', {
      canvas: '#191724', surface: '#1f1d2e', 'surface-2': '#26233a', line: '#3b3653',
      ink: '#e0def4', 'ink-muted': '#908caa', accent: '#9ccfd8', 'on-accent': '#191724',
      'accent-soft': '#26233a', 'accent-ink': '#9ccfd8', brand: '#c4a7e7',
    }],
    ['nord', {
      canvas: '#2e3440', surface: '#3b4252', 'surface-2': '#434c5e', line: '#4c566a',
      ink: '#eceff4', 'ink-muted': '#d8dee9', accent: '#88c0d0', 'on-accent': '#2e3440',
      'accent-soft': '#434c5e', 'accent-ink': '#a8d8e6', brand: '#5e81ac',
    }],
    ['gruvbox', {
      canvas: '#1d2021', surface: '#282828', 'surface-2': '#3c3836', line: '#504945',
      ink: '#fbf1c7', 'ink-muted': '#d5c4a1', accent: '#fabd2f', 'on-accent': '#1d2021',
      'accent-soft': '#3c3836', 'accent-ink': '#fabd2f', brand: '#b8bb26',
    }],
    ['dracula', {
      canvas: '#191a21', surface: '#282a36', 'surface-2': '#44475a', line: '#6272a4',
      ink: '#f8f8f2', 'ink-muted': '#d8c9ff', accent: '#bd93f9', 'on-accent': '#282a36',
      'accent-soft': '#44475a', 'accent-ink': '#d8c9ff', brand: '#ff79c6',
    }],
    ['tokyo-night', {
      canvas: '#16161e', surface: '#1a1b26', 'surface-2': '#1f2335', line: '#292e42',
      ink: '#c0caf5', 'ink-muted': '#a9b1d6', accent: '#7aa2f7', 'on-accent': '#16161e',
      'accent-soft': '#1f2335', 'accent-ink': '#7aa2f7', brand: '#bb9af7',
    }],
    ['catppuccin', {
      canvas: '#1e1e2e', surface: '#313244', 'surface-2': '#45475a', line: '#585b70',
      ink: '#cdd6f4', 'ink-muted': '#bac2de', accent: '#89b4fa', 'on-accent': '#1e1e2e',
      'accent-soft': '#45475a', 'accent-ink': '#a6c8ff', brand: '#cba6f7',
    }],
    ['solarized-light', {
      canvas: '#eee8d5', surface: '#fdf6e3', 'surface-2': '#e2ddca', line: '#d6cfb8',
      ink: '#073642', 'ink-muted': '#4d6570', accent: '#1c6fa8', 'on-accent': '#fdf6e3',
      'accent-soft': '#dce9e5', 'accent-ink': '#155f88', brand: '#b58900',
    }],
    ['solarized-dark', {
      canvas: '#002b36', surface: '#073642', 'surface-2': '#0d3b47', line: '#185269',
      ink: '#eee8d5', 'ink-muted': '#93a1a1', accent: '#2aa198', 'on-accent': '#002b36',
      'accent-soft': '#0d3b47', 'accent-ink': '#56d6c9', brand: '#b58900',
    }],
  ] as const) {
    it(`${tone} gives a complete AA palette`, () => {
      const block = varsIn(blockAfter(palettesCss, `:root[data-tone="${tone}"]`));
      expect(block).toEqual(expected);
      for (const name of OWNED) expect(block[name], `--jh-${name}`).toMatch(/^#[0-9a-f]{6}$/);
      assertAA(block, tone);
    });
  }

  it('keeps light and dark surfaces quiet while secondary text stays crisp', () => {
    const light = varsIn(blockAfter(tokensCss, ':root'));
    expect(light['surface-2']).toBe('#f2f2ef');
    expect(light.line).toBe('#e8e8e4');
    expect(light['ink-muted']).toBe('#555551');
    expect(light['accent-soft']).toBe('#efefed');
    const dark = varsIn(blockAfter(tokensCss, ':root[data-theme="dark"]'));
    expect(dark['surface-2']).toBe('#202023');
    expect(dark.line).toBe('#2c2c31');
    expect(dark['ink-muted']).toBe('#a8a8a3');
    expect(dark['accent-soft']).toBe('#242428');
  });

  it('has no palette blocks for removed palettes', () => {
    for (const id of ['graphite', 'midnight', 'forest', 'sand']) {
      expect(palettesCss).not.toContain(`data-palette="${id}"`);
    }
  });
});

const LIGHT_VARIANTS = [
  ['rose-pine-dawn', {
    canvas: '#faf4ed', surface: '#fffaf3', 'surface-2': '#f2e9e1', line: '#e4d9d0',
    ink: '#575279', 'ink-muted': '#5d5878', accent: '#3b7b86', 'on-accent': '#fffaf3',
    'accent-soft': '#e0ebeb', 'accent-ink': '#286983', brand: '#907aa9',
  }],
  ['nord-light', {
    canvas: '#eceff4', surface: '#f8f9fb', 'surface-2': '#e5e9f0', line: '#d8dee9',
    ink: '#2e3440', 'ink-muted': '#4c566a', accent: '#4c6f9c', 'on-accent': '#f8f9fb',
    'accent-soft': '#d8e2ef', 'accent-ink': '#3b5b82', brand: '#5e81ac',
  }],
  ['catppuccin-latte', {
    canvas: '#eff1f5', surface: '#ffffff', 'surface-2': '#e6e9ef', line: '#ccd0da',
    ink: '#4c4f69', 'ink-muted': '#5c5f77', accent: '#1757d1', 'on-accent': '#ffffff',
    'accent-soft': '#e0e8ff', 'accent-ink': '#1757d1', brand: '#8839ef',
  }],
  ['dracula-light', {
    canvas: '#f8f8f2', surface: '#ffffff', 'surface-2': '#eeeef0', line: '#d6d6df',
    ink: '#282a36', 'ink-muted': '#525f8f', accent: '#7c5cbf', 'on-accent': '#ffffff',
    'accent-soft': '#efe9fb', 'accent-ink': '#6846a3', brand: '#ff79c6',
  }],
  ['gruvbox-light', {
    canvas: '#fbf1c7', surface: '#f2e5bc', 'surface-2': '#ebdbb2', line: '#d5c4a1',
    ink: '#282828', 'ink-muted': '#665c54', accent: '#076678', 'on-accent': '#fbf1c7',
    'accent-soft': '#d8e0c8', 'accent-ink': '#076678', brand: '#b57614',
  }],
  ['tokyo-night-light', {
    canvas: '#e1e2e7', surface: '#ffffff', 'surface-2': '#d4d6df', line: '#c0c5d0',
    ink: '#343b58', 'ink-muted': '#4b5478', accent: '#34548a', 'on-accent': '#ffffff',
    'accent-soft': '#d9e4f2', 'accent-ink': '#34548a', brand: '#745aa6',
  }],
] as const;

describe('family light companions', () => {
  for (const [tone, expected] of LIGHT_VARIANTS) {
    it(`${tone} gives a complete AA light palette`, () => {
      const block = varsIn(blockAfter(palettesCss, `:root[data-tone="${tone}"]`));
      expect(block).toEqual(expected);
      for (const name of OWNED) expect(block[name], `--jh-${name}`).toMatch(/^#[0-9a-f]{6}$/);
      assertAA(block, tone);
    });
  }
});

const heatCss = readFileSync('src/web/heat.css', 'utf8');
const TONES = ['light', 'dark', 'dim', 'sepia', 'slate', 'rose-pine', 'nord', 'catppuccin', 'dracula', 'gruvbox', 'tokyo-night', 'solarized-light', 'solarized-dark', ...LIGHT_VARIANTS.map(([id]) => id)];

describe('heat ramp tokens', () => {
  for (const tone of TONES) {
    it(`${tone} has five readable, distinct heat steps`, () => {
      const selector = tone === 'light' ? ':root' : tone === 'dark' ? ':root[data-theme="dark"]' : `:root[data-tone="${tone}"]`;
      const block = varsIn(blockAfter(heatCss, selector));
      const grounds: string[] = [];
      for (let step = 1; step <= 5; step++) {
        const ground = block[`heat-${step}`];
        const ink = block[`heat-${step}-ink`];
        expect(ground, `--jh-heat-${step}`).toMatch(/^#[0-9a-f]{6}$/);
        expect(ink, `--jh-heat-${step}-ink`).toMatch(/^#[0-9a-f]{6}$/);
        expect(contrast(ground!, ink!), `step ${step}`).toBeGreaterThanOrEqual(4.5);
        grounds.push(ground!);
      }
      expect(new Set(grounds).size).toBe(5);
    });
  }
});
