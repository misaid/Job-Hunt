// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '@/App';
import AppearanceCard from '@/views/AppearanceCard';
import { PRESETS, setPreset } from '@/lib/appearance';

function systemIs(dark: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: dark && query.includes('dark'), media: query, addEventListener: () => {}, removeEventListener: () => {} }));
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-tone');
  systemIs(false);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.location.hash = ''; });

describe('Themes card', () => {
  it('is a radio group of six presets with text names', () => {
    render(<AppearanceCard />);
    const group = screen.getByRole('radiogroup', { name: 'Theme' });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((r) => r.querySelector('.text-sm')?.textContent)).toEqual(['System', 'Light', 'Dark', 'Dim', 'Sepia', 'Slate']);
    expect(radios.filter((r) => r.tabIndex === 0)).toEqual([within(group).getByRole('radio', { name: /System/ })]);
    expect(PRESETS).toHaveLength(6);
  });

  it('arrow keys move and pick without animating focus', () => {
    render(<AppearanceCard />);
    const group = screen.getByRole('radiogroup', { name: 'Theme' });
    const system = within(group).getByRole('radio', { name: /System/ });
    system.focus();
    fireEvent.keyDown(system, { key: 'ArrowRight' });
    const light = within(group).getByRole('radio', { name: /Light/ });
    expect(light.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(light);
    expect(localStorage.getItem('jh-theme-preset')).toBe('light');
    expect(system.className).not.toMatch(/transition/);
    fireEvent.keyDown(light, { key: 'End' });
    expect(within(group).getByRole('radio', { name: /Slate/ }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(within(group).getByRole('radio', { name: /Dark/ }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('stays in sync with the header theme toggle and restores Dim', async () => {
    window.location.hash = '#/settings';
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
    render(<App />);
    const nav = await screen.findByRole('navigation', { name: 'Sections' });
    expect(nav).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Themes' }));
    const group = await screen.findByRole('radiogroup', { name: 'Theme' });
    act(() => { setPreset('dim'); });
    expect(within(group).getByRole('radio', { name: /Dim/ }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /^Theme: dark/ }));
    await waitFor(() => expect(within(group).getByRole('radio', { name: /Light/ }).getAttribute('aria-checked')).toBe('true'));
    fireEvent.click(screen.getByRole('button', { name: /^Theme: light/ }));
    await waitFor(() => expect(within(group).getByRole('radio', { name: /Dim/ }).getAttribute('aria-checked')).toBe('true'));
  });

  it('restores Slate after a Light round-trip', async () => {
    window.location.hash = '#/settings';
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
    render(<App />);
    const nav = await screen.findByRole('navigation', { name: 'Sections' });
    expect(nav).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Themes' }));
    const group = await screen.findByRole('radiogroup', { name: 'Theme' });
    act(() => { setPreset('slate'); });
    expect(within(group).getByRole('radio', { name: /Slate/ }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /^Theme: dark/ }));
    await waitFor(() => expect(within(group).getByRole('radio', { name: /Light/ }).getAttribute('aria-checked')).toBe('true'));
    fireEvent.click(screen.getByRole('button', { name: /^Theme: light/ }));
    await waitFor(() => expect(within(group).getByRole('radio', { name: /Slate/ }).getAttribute('aria-checked')).toBe('true'));
  });

  it('restores Sepia after a Dark round-trip without keeping a stale pick', async () => {
    window.location.hash = '#/settings';
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
    render(<App />);
    const nav = await screen.findByRole('navigation', { name: 'Sections' });
    expect(nav).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Themes' }));
    const group = await screen.findByRole('radiogroup', { name: 'Theme' });
    act(() => { setPreset('sepia'); });
    fireEvent.click(screen.getByRole('button', { name: /^Theme: light/ }));
    await waitFor(() => expect(within(group).getByRole('radio', { name: /Dark/ }).getAttribute('aria-checked')).toBe('true'));
    fireEvent.click(screen.getByRole('button', { name: /^Theme: dark/ }));
    await waitFor(() => expect(within(group).getByRole('radio', { name: /Sepia/ }).getAttribute('aria-checked')).toBe('true'));
    act(() => { setPreset('light'); });
    fireEvent.click(screen.getByRole('button', { name: /^Theme: light/ }));
    await waitFor(() => expect(within(group).getByRole('radio', { name: /Dark/ }).getAttribute('aria-checked')).toBe('true'));
  });
});
