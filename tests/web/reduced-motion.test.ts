import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('component motion and reduced motion', () => {
  it('drops the settling transform for Board, List, and chat panels', () => {
    const css = readFileSync('src/web/index.css', 'utf8');
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\[data-view-panel\],\s*\[data-chat-panel\]\s*\{[^}]*transform:\s*none\s*!important/);
  });
});
