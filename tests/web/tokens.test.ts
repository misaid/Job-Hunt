import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderTokensCss, type TokensJson } from '../../scripts/gen-tokens';

const json = JSON.parse(readFileSync('docs/redesign/design-system/tokens.json', 'utf8')) as TokensJson;

describe('design tokens', () => {
  it('tokens.css is up to date with tokens.json', () => {
    expect(readFileSync('src/web/tokens.css', 'utf8')).toBe(renderTokensCss(json));
  });

  it('emits light, system-dark and forced-theme blocks', () => {
    const css = renderTokensCss(json);
    expect(css).toContain(':root {');
    expect(css).toContain('@media (prefers-color-scheme: dark)');
    expect(css).toContain(':root:not([data-theme="light"])');
    expect(css).toContain(':root[data-theme="dark"]');
    expect(css).toContain('--jh-canvas: #f7f7f5');
    expect(css).toContain('--jh-canvas: #111112');
    expect(css).toContain('--color-accent-soft: var(--jh-accent-soft)');
  });

  it('has no violet-named token left', () => {
    const css = renderTokensCss(json);
    expect(css).not.toContain('--jh-violet');
    expect(css).not.toContain('--color-violet');
  });
});
