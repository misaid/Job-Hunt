// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '@/App';
import AppearanceCard from '@/views/AppearanceCard';
import { DEFAULT_PALETTE, readMode, readPalette, setMode, setPalette } from '@/lib/appearance';

function systemIs(dark: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: dark && query.includes('dark'), media: query, addEventListener: () => {}, removeEventListener: () => {} }));
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-palette');
  systemIs(false);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.location.hash = ''; });

describe('appearance state', () => {
  it('defaults to Graphite and System', () => {
    expect(DEFAULT_PALETTE).toBe('graphite');
    expect(readPalette()).toBe('graphite');
    expect(readMode()).toBe('system');
  });

  it('applies and remembers the palette', () => {
    setPalette('forest');
    expect(document.documentElement.getAttribute('data-palette')).toBe('forest');
    expect(localStorage.getItem('jh-palette')).toBe('forest');
    expect(readPalette()).toBe('forest');
  });

  it('ignores a stored palette it does not know', () => {
    localStorage.setItem('jh-palette', 'neon');
    expect(readPalette()).toBe('graphite');
  });

  it('Light and Dark are stored; System clears the pick and follows the computer', () => {
    setMode('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem('jh-theme')).toBe('dark');
    systemIs(true);
    setMode('system');
    expect(localStorage.getItem('jh-theme')).toBeNull();
    expect(readMode()).toBe('system');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('the boot script applies the stored theme and palette before React runs', async () => {
    localStorage.setItem('jh-theme', 'dark');
    localStorage.setItem('jh-palette', 'sand');
    const { readFileSync } = await import('node:fs');
    // eslint-disable-next-line no-new-func
    new Function(readFileSync('src/web/public/assets/theme-boot-v1.js', 'utf8'))();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-palette')).toBe('sand');
  });
});

describe('Appearance card', () => {
  it('is a radio group: one tab stop, arrows move and pick, and the name is shown as text', () => {
    render(<AppearanceCard />);
    const group = screen.getByRole('radiogroup', { name: 'Palette' });
    const radios = within(group).getAllByRole('radio');
    // Each option names its palette in text, so colour is never the only cue.
    expect(radios.map((r) => r.querySelector('.text-sm')?.textContent)).toEqual(['Graphite', 'Forest', 'Sand', 'Slate', 'Midnight']);
    const graphite = within(group).getByRole('radio', { name: /Graphite/ });
    expect(graphite.getAttribute('aria-checked')).toBe('true');
    expect(radios.filter((r) => r.tabIndex === 0)).toEqual([graphite]);
    graphite.focus();
    fireEvent.keyDown(graphite, { key: 'ArrowRight' });
    const next = within(group).getByRole('radio', { name: /Forest/ });
    expect(next.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(next);
    expect(document.documentElement.getAttribute('data-palette')).toBe('forest');
    fireEvent.keyDown(next, { key: 'End' });
    expect(within(group).getByRole('radio', { name: /Midnight/ }).getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(graphite.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(within(group).getByRole('radio', { name: /Slate/ }));
    expect(localStorage.getItem('jh-palette')).toBe('slate');
  });

  it('stays in sync with the header theme toggle', async () => {
    window.location.hash = '#/settings';
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
    render(<App />);
    const nav = await screen.findByRole('navigation', { name: 'Sections' });
    expect(nav).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Appearance' }));
    const mode = await screen.findByRole('group', { name: 'Mode' });
    expect(within(mode).getByRole('button', { name: 'System' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /^Theme: light/ }));
    await waitFor(() => expect(within(mode).getByRole('button', { name: 'Dark' }).getAttribute('aria-pressed')).toBe('true'));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    act(() => { fireEvent.click(within(mode).getByRole('button', { name: 'Light' })); });
    await waitFor(() => expect(screen.getByRole('button', { name: /^Theme: light/ })).toBeTruthy());
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });
});
