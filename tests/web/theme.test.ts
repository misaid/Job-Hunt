// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyTheme, readTheme } from '../../src/web/lib/tabs';

function systemIs(dark: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: dark && query.includes('dark'), media: query, addEventListener: () => {}, removeEventListener: () => {} }));
}

describe('theme', () => {
  beforeEach(() => { localStorage.clear(); document.documentElement.removeAttribute('data-theme'); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('follows the system setting', () => {
    systemIs(true);
    expect(readTheme()).toBe('dark');
    systemIs(false);
    expect(readTheme()).toBe('light');
  });

  it('paints the theme without storing anything', () => {
    systemIs(true);
    applyTheme('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(localStorage.length).toBe(0);
  });
});
