// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyTheme, readTheme, storedTheme } from '../../src/web/lib/tabs';

function systemIs(dark: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: dark && query.includes('dark'), media: query, addEventListener: () => {}, removeEventListener: () => {} }));
}

describe('theme', () => {
  beforeEach(() => { localStorage.clear(); document.documentElement.removeAttribute('data-theme'); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('follows the system until the reader picks one', () => {
    systemIs(true);
    expect(storedTheme()).toBeNull();
    expect(readTheme()).toBe('dark');
    systemIs(false);
    expect(readTheme()).toBe('light');
  });

  it('keeps the reader\'s pick over the system, and stores it', () => {
    systemIs(true);
    applyTheme('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(storedTheme()).toBe('light');
    expect(readTheme()).toBe('light');
  });

  it('paints without storing when it is only following the system', () => {
    systemIs(true);
    applyTheme('dark', false);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(storedTheme()).toBeNull();
  });
});
