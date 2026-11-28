// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '@/App';
import AppearanceCard from '@/views/AppearanceCard';
import { PRESETS, setPreset, togglePreset } from '@/lib/appearance';
import { readFileSync } from 'node:fs';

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
  it('is a radio group of eleven presets with one card per light/dark family', () => {
    render(<AppearanceCard />);
    const group = screen.getByRole('radiogroup', { name: 'Theme' });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((r) => r.querySelector('.text-sm')?.textContent)).toEqual([
      'System', 'Light / Dark', 'Dim / Sepia', 'Slate',
      'Rose Pine', 'Nord', 'Catppuccin', 'Dracula', 'Gruvbox', 'Tokyo Night', 'Solarized',
    ]);
    expect(radios.filter((r) => r.tabIndex === 0)).toEqual([within(group).getByRole('radio', { name: 'System' })]);
    expect(PRESETS).toHaveLength(11);
  });

  it('arrow keys move and pick without animating focus', () => {
    render(<AppearanceCard />);
    const group = screen.getByRole('radiogroup', { name: 'Theme' });
    const system = within(group).getByRole('radio', { name: 'System' });
    system.focus();
    fireEvent.keyDown(system, { key: 'ArrowRight' });
    const basic = within(group).getByRole('radio', { name: 'Light / Dark' });
    expect(basic.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(basic);
    expect(localStorage.getItem('jh-theme-preset')).toBe('dark');
    expect(system.className).not.toMatch(/transition/);
    fireEvent.keyDown(basic, { key: 'End' });
    expect(within(group).getByRole('radio', { name: 'Solarized' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(within(group).getByRole('radio', { name: 'Light / Dark' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('stays in sync with the header theme toggle between Dim and Sepia', async () => {
    window.location.hash = '#/settings';
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
    render(<App />);
    const nav = await screen.findByRole('navigation', { name: 'Sections' });
    expect(nav).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Themes' }));
    const group = await screen.findByRole('radiogroup', { name: 'Theme' });
    act(() => { setPreset('dim'); });
    const card = within(group).getByRole('radio', { name: 'Dim / Sepia' });
    expect(card.getAttribute('aria-checked')).toBe('true');
    expect(within(card).getByText('Dark', { selector: '[data-variant]' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Theme: dark/ }));
    await waitFor(() => expect(localStorage.getItem('jh-theme-preset')).toBe('sepia'));
    expect(card.getAttribute('aria-checked')).toBe('true');
    expect(within(card).getByText('Light', { selector: '[data-variant]' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Theme: light/ }));
    await waitFor(() => expect(localStorage.getItem('jh-theme-preset')).toBe('dim'));
    expect(card.getAttribute('aria-checked')).toBe('true');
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
    expect(within(group).getByRole('radio', { name: 'Slate' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /^Theme: dark/ }));
    await waitFor(() => expect(within(group).getByRole('radio', { name: 'Light / Dark' }).getAttribute('aria-checked')).toBe('true'));
    fireEvent.click(screen.getByRole('button', { name: /^Theme: light/ }));
    await waitFor(() => expect(within(group).getByRole('radio', { name: 'Slate' }).getAttribute('aria-checked')).toBe('true'));
  });

  it('toggles Light / Dark directly without keeping a stale pick', async () => {
    window.location.hash = '#/settings';
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
    render(<App />);
    const nav = await screen.findByRole('navigation', { name: 'Sections' });
    expect(nav).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Themes' }));
    const group = await screen.findByRole('radiogroup', { name: 'Theme' });
    const card = within(group).getByRole('radio', { name: 'Light / Dark' });
    act(() => { setPreset('dark'); });
    fireEvent.click(screen.getByRole('button', { name: /^Theme: dark/ }));
    await waitFor(() => expect(localStorage.getItem('jh-theme-preset')).toBe('light'));
    expect(card.getAttribute('aria-checked')).toBe('true');
    expect(within(card).getByText('Light', { selector: '[data-variant]' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Theme: light/ }));
    await waitFor(() => expect(localStorage.getItem('jh-theme-preset')).toBe('dark'));
    expect(within(card).getByText('Dark', { selector: '[data-variant]' })).toBeTruthy();
    act(() => { setPreset('sepia'); });
    fireEvent.click(screen.getByRole('button', { name: /^Theme: light/ }));
    await waitFor(() => expect(localStorage.getItem('jh-theme-preset')).toBe('dim'));
  });
});

describe('theme families', () => {
  it('pairs each imported dark theme with its own light version', () => {
    expect(togglePreset('rose-pine')).toBe('rose-pine-dawn');
    expect(togglePreset('nord')).toBe('nord-light');
    expect(togglePreset('catppuccin')).toBe('catppuccin-latte');
    expect(togglePreset('dracula')).toBe('dracula-light');
    expect(togglePreset('gruvbox')).toBe('gruvbox-light');
    expect(togglePreset('tokyo-night')).toBe('tokyo-night-light');
    expect(togglePreset('solarized-dark')).toBe('solarized-light');
    expect(togglePreset('dark')).toBe('light');
    expect(togglePreset('dim')).toBe('sepia');
    expect(togglePreset('rose-pine-dawn')).toBe('rose-pine');
    expect(togglePreset('nord-light')).toBe('nord');
    expect(togglePreset('catppuccin-latte')).toBe('catppuccin');
    expect(togglePreset('dracula-light')).toBe('dracula');
    expect(togglePreset('gruvbox-light')).toBe('gruvbox');
    expect(togglePreset('tokyo-night-light')).toBe('tokyo-night');
    expect(togglePreset('solarized-light')).toBe('solarized-dark');
    expect(togglePreset('light')).toBe('dark');
    expect(togglePreset('sepia')).toBe('dim');
  });

  it('falls back to plain Light or Dark only when a preset has no companion', () => {
    expect(togglePreset('system')).toBe('dark');
    expect(togglePreset('slate')).toBe('light');
  });

  it('keeps every light companion out of the picker but paints it when selected', () => {
    render(<AppearanceCard />);
    for (const name of [
      'Light', 'Sepia', 'Solarized Light', 'Solarized Dark', 'Rose Pine Dawn', 'Nord Light',
      'Catppuccin Latte', 'Dracula Light', 'Gruvbox Light', 'Tokyo Night Light',
    ]) expect(screen.queryByRole('radio', { name })).toBeNull();
    act(() => { setPreset('rose-pine-dawn'); });
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.getAttribute('data-tone')).toBe('rose-pine-dawn');
    expect(localStorage.getItem('jh-theme-preset')).toBe('rose-pine-dawn');
  });

  it('marks the family card and quietly names the active half for every pair', () => {
    render(<AppearanceCard />);
    const group = screen.getByRole('radiogroup', { name: 'Theme' });
    const cases = [
      ['light', 'Light / Dark', 'Light'], ['dark', 'Light / Dark', 'Dark'],
      ['sepia', 'Dim / Sepia', 'Light'], ['dim', 'Dim / Sepia', 'Dark'],
      ['solarized-light', 'Solarized', 'Light'], ['solarized-dark', 'Solarized', 'Dark'],
      ['catppuccin-latte', 'Catppuccin', 'Light'], ['catppuccin', 'Catppuccin', 'Dark'],
    ] as const;
    for (const [presetId, cardName, label] of cases) {
      act(() => { setPreset(presetId); });
      const card = within(group).getByRole('radio', { name: cardName });
      expect(card.getAttribute('aria-checked')).toBe('true');
      const caption = within(card).getByText(label, { selector: '[data-variant]' });
      expect(caption.className).toContain('text-ink-muted');
      expect(caption.className).not.toContain('bg-accent-soft');
    }
  });

  it('reserves the variant line on every paired card so rows never resize on selection', () => {
    render(<AppearanceCard />);
    const group = screen.getByRole('radiogroup', { name: 'Theme' });
    for (const name of [
      'Light / Dark', 'Dim / Sepia', 'Rose Pine', 'Nord', 'Catppuccin',
      'Dracula', 'Gruvbox', 'Tokyo Night', 'Solarized',
    ]) {
      const slot = within(group).getByRole('radio', { name }).querySelector('[data-variant-slot]');
      expect(slot).not.toBeNull();
      expect(slot?.className).toContain('invisible');
    }
    expect(within(group).getByRole('radio', { name: 'System' }).querySelector('[data-variant-slot]')).toBeNull();
    expect(within(group).getByRole('radio', { name: 'Slate' }).querySelector('[data-variant-slot]')).toBeNull();
    act(() => { setPreset('catppuccin'); });
    const active = within(group).getByRole('radio', { name: 'Catppuccin' }).querySelector('[data-variant-slot]')!;
    expect(active.className).not.toContain('invisible');
    expect(active.getAttribute('data-variant')).toBe('Dark');
  });

  it('shows each companion in its family preview when the light half is active', () => {
    render(<AppearanceCard />);
    const group = screen.getByRole('radiogroup', { name: 'Theme' });
    const cases = [
      ['light', 'dark', 'rgb(247, 247, 245)'],
      ['sepia', 'dim', 'rgb(244, 241, 234)'],
      ['solarized-light', 'solarized-dark', 'rgb(238, 232, 213)'],
      ['catppuccin-latte', 'catppuccin', 'rgb(239, 241, 245)'],
    ] as const;
    for (const [lightId, darkId, canvas] of cases) {
      act(() => { setPreset(lightId); });
      const card = group.querySelector<HTMLElement>(`[data-preset-option="${darkId}"]`)!;
      const halves = [...card.querySelectorAll('[data-swatch-half]')];
      expect(halves).toHaveLength(2);
      expect(halves.map((half) => half.getAttribute('data-active'))).toEqual(['false', 'true']);
      expect((halves[1] as HTMLElement).style.backgroundColor).toBe(canvas);
    }
  });

  it('continues keyboard navigation from the family card while a companion is active', () => {
    render(<AppearanceCard />);
    const group = screen.getByRole('radiogroup', { name: 'Theme' });
    const cases = [
      ['light', 'Light / Dark', 'Dim / Sepia', 'dim'],
      ['sepia', 'Dim / Sepia', 'Slate', 'slate'],
      ['solarized-light', 'Solarized', 'System', 'system'],
      ['catppuccin-latte', 'Catppuccin', 'Dracula', 'dracula'],
    ] as const;
    for (const [lightId, cardName, nextName, nextId] of cases) {
      act(() => { setPreset(lightId); });
      const card = within(group).getByRole('radio', { name: cardName });
      card.focus();
      fireEvent.keyDown(card, { key: 'ArrowRight' });
      expect(within(group).getByRole('radio', { name: nextName }).getAttribute('aria-checked')).toBe('true');
      expect(localStorage.getItem('jh-theme-preset')).toBe(nextId);
    }
  });

  it('toggles Rose Pine to its dawn palette and back from the header', async () => {
    window.location.hash = '#/settings';
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
    render(<App />);
    await screen.findByRole('navigation', { name: 'Sections' });
    act(() => { setPreset('rose-pine'); });
    fireEvent.click(screen.getByRole('button', { name: /^Theme: dark/ }));
    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('light');
      expect(document.documentElement.getAttribute('data-tone')).toBe('rose-pine-dawn');
      expect(localStorage.getItem('jh-theme-preset')).toBe('rose-pine-dawn');
    });
    fireEvent.click(screen.getByRole('button', { name: /^Theme: light/ }));
    await waitFor(() => expect(localStorage.getItem('jh-theme-preset')).toBe('rose-pine'));
  });

  it('toggles Solarized between its two halves from the header', async () => {
    window.location.hash = '#/settings';
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
    render(<App />);
    await screen.findByRole('navigation', { name: 'Sections' });
    fireEvent.click(await screen.findByRole('button', { name: 'Themes' }));
    const group = await screen.findByRole('radiogroup', { name: 'Theme' });
    act(() => { setPreset('solarized-dark'); });
    const card = within(group).getByRole('radio', { name: 'Solarized' });
    expect(card.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /^Theme: dark/ }));
    await waitFor(() => {
      expect(localStorage.getItem('jh-theme-preset')).toBe('solarized-light');
      expect(document.documentElement.getAttribute('data-tone')).toBe('solarized-light');
      expect(within(card).getByText('Light', { selector: '[data-variant]' })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /^Theme: light/ }));
    await waitFor(() => {
      expect(localStorage.getItem('jh-theme-preset')).toBe('solarized-dark');
      expect(within(card).getByText('Dark', { selector: '[data-variant]' })).toBeTruthy();
    });
  });

  it('the v4 boot script paints a family companion before React runs', () => {
    const boot = readFileSync('src/web/public/assets/theme-boot-v4.js', 'utf8');
    localStorage.setItem('jh-theme-preset', 'catppuccin-latte');
    // eslint-disable-next-line no-new-func
    new Function(boot)();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.getAttribute('data-tone')).toBe('catppuccin-latte');
  });
});
