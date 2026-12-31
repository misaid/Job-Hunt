import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderTokensCss, type TokensJson } from '../../scripts/gen-tokens';

const json = JSON.parse(readFileSync('docs/redesign/design-system/tokens.json', 'utf8')) as TokensJson;

describe('design tokens', () => {
  it('tokens.css is up to date with tokens.json', () => {
    expect(readFileSync('src/web/tokens.css', 'utf8')).toBe(renderTokensCss(json));
  });
});
