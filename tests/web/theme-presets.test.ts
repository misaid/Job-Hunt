// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from '@testing-library/react';
import { DEFAULT_PRESET, readPreset, resolvedTheme, setPreset } from '@/lib/appearance';

function systemIs(dark: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: dark && query.includes('dark'), media: query, addEventListener: () => {}, removeEventListener: () => {} }));
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-tone');
  systemIs(false);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('theme presets', () => {
  it('defaults to System and persists an explicit preset', () => {
    expect(DEFAULT_PRESET).toBe('system');
    expect(readPreset()).toBe('system');
    setPreset('dim');
    expect(readPreset()).toBe('dim');
    expect(localStorage.getItem('jh-theme-preset')).toBe('dim');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-tone')).toBe('dim');
    setPreset('light');
    expect(document.documentElement.getAttribute('data-tone')).toBeNull();
  });

  it('applies Sepia and Slate tones with their base themes', () => {
    setPreset('sepia');
    expect(readPreset()).toBe('sepia');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.getAttribute('data-tone')).toBe('sepia');
    setPreset('slate');
    expect(readPreset()).toBe('slate');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-tone')).toBe('slate');
  });

  it('ignores an unknown stored value and the retired jh-theme keys', () => {
    localStorage.setItem('jh-theme', 'dark');
    localStorage.setItem('jh-palette', 'midnight');
    expect(readPreset()).toBe('system');
    localStorage.setItem('jh-theme-preset', 'neon');
    expect(readPreset()).toBe('system');
  });

  it('system preset follows a later OS change', () => {
    let notify: (() => void) | null = null;
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false, media: query,
      addEventListener: (_: string, fn: () => void) => { notify = fn; },
      removeEventListener: () => {},
    }));
    setPreset('system');
    expect(resolvedTheme('system')).toBe('light');
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('dark'), media: query, addEventListener: () => {}, removeEventListener: () => {} }));
    act(() => { notify?.(); });
    expect(readPreset()).toBe('system');
  });

  it('applies each community preset with its base theme and tone', () => {
    const cases = [
      ['rose-pine', 'dark', 'rose-pine'],
      ['nord', 'dark', 'nord'],
      ['catppuccin', 'dark', 'catppuccin'],
      ['dracula', 'dark', 'dracula'],
      ['gruvbox', 'dark', 'gruvbox'],
      ['tokyo-night', 'dark', 'tokyo-night'],
      ['solarized-light', 'light', 'solarized-light'],
      ['solarized-dark', 'dark', 'solarized-dark'],
    ] as const;
    for (const [preset, theme, tone] of cases) {
      setPreset(preset);
      expect(readPreset()).toBe(preset);
      expect(document.documentElement.getAttribute('data-theme')).toBe(theme);
      expect(document.documentElement.getAttribute('data-tone')).toBe(tone);
    }
  });

  it('the shipped boot script applies every preset, including companions, before React runs', async () => {
    const { readFileSync } = await import('node:fs');
    const boot = readFileSync('src/web/public/assets/theme-boot-v5.js', 'utf8');
    const cases = [
      ['system', 'light', null],
      ['light', 'light', null],
      ['dark', 'dark', null],
      ['dim', 'dark', 'dim'],
      ['sepia', 'light', 'sepia'],
      ['slate', 'dark', 'slate'],
      ['rose-pine', 'dark', 'rose-pine'],
      ['nord', 'dark', 'nord'],
      ['catppuccin', 'dark', 'catppuccin'],
      ['dracula', 'dark', 'dracula'],
      ['gruvbox', 'dark', 'gruvbox'],
      ['tokyo-night', 'dark', 'tokyo-night'],
      ['solarized-light', 'light', 'solarized-light'],
      ['solarized-dark', 'dark', 'solarized-dark'],
      ['rose-pine-dawn', 'light', 'rose-pine-dawn'],
      ['nord-light', 'light', 'nord-light'],
      ['catppuccin-latte', 'light', 'catppuccin-latte'],
      ['dracula-light', 'light', 'dracula-light'],
      ['gruvbox-light', 'light', 'gruvbox-light'],
      ['tokyo-night-light', 'light', 'tokyo-night-light'],
    ] as const;
    for (const [preset, theme, tone] of cases) {
      localStorage.setItem('jh-theme-preset', preset);
      document.documentElement.removeAttribute('data-tone');
      // eslint-disable-next-line no-new-func
      new Function(boot)();
      expect(document.documentElement.getAttribute('data-theme')).toBe(theme);
      expect(document.documentElement.getAttribute('data-tone')).toBe(tone);
    }
  });
});
