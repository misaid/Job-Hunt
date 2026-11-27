import { useSyncExternalStore } from 'react';
import { applyTheme, readTheme, storedTheme, watchSystemTheme, type ThemePref } from './tabs.js';

/**
 * Appearance: the mode (System, Light, Dark) and the palette. One small store, so the header's theme toggle and the
 * Settings card always agree. The mode keeps the old storage key (jh-theme; absent means System), the palette is
 * jh-palette. Both are applied to <html> before first paint by /assets/theme-boot-v1.js, so there is no flash.
 */

export type ThemeMode = 'system' | ThemePref;
export type PaletteId = 'graphite' | 'midnight' | 'forest' | 'sand' | 'slate';

export interface PaletteInfo {
  id: PaletteId;
  name: string;
  /** One line under the name in Settings. */
  note: string;
  /** The preview swatch: page, card and accent, per mode. The same hex values as tokens.css and palettes.css. */
  swatch: Record<ThemePref, { canvas: string; surface: string; accent: string; ink: string }>;
}

export const DEFAULT_PALETTE: PaletteId = 'graphite';

export const PALETTES: readonly PaletteInfo[] = [
  { id: 'graphite', name: 'Graphite', note: 'The default. Graphite, steel-blue accent.', swatch: {
    dark: { canvas: '#131315', surface: '#1b1b1e', accent: '#8fb3e6', ink: '#ececea' },
    light: { canvas: '#f5f5f3', surface: '#ffffff', accent: '#2f5fae', ink: '#1b1b1d' } } },
  { id: 'forest', name: 'Forest', note: 'Green-tinted neutrals with a birch accent.', swatch: {
    dark: { canvas: '#111613', surface: '#18201b', accent: '#dccfa6', ink: '#e8eee9' },
    light: { canvas: '#f3f5f2', surface: '#ffffff', accent: '#6b5530', ink: '#17201a' } } },
  { id: 'sand', name: 'Sand', note: 'Warm sand neutrals with a clay accent.', swatch: {
    dark: { canvas: '#171411', surface: '#1f1b17', accent: '#e0976b', ink: '#efe8df' },
    light: { canvas: '#f7f3ee', surface: '#fffdfa', accent: '#a5502b', ink: '#241d16' } } },
  { id: 'slate', name: 'Slate', note: 'Cool blue-grey with a silver accent.', swatch: {
    dark: { canvas: '#101419', surface: '#171c23', accent: '#d3dce8', ink: '#e6ebf1' },
    light: { canvas: '#f3f5f8', surface: '#ffffff', accent: '#2d3b4f', ink: '#151b23' } } },
  { id: 'midnight', name: 'Midnight', note: 'The original indigo and violet look.', swatch: {
    dark: { canvas: '#14122b', surface: '#1e1b3f', accent: '#9a85ff', ink: '#f3f1ff' },
    light: { canvas: '#f6f6fa', surface: '#ffffff', accent: '#6c4dff', ink: '#1d1a3a' } } },
];

const PALETTE_KEY = 'jh-palette';
const THEME_KEY = 'jh-theme';
const isPalette = (value: unknown): value is PaletteId => PALETTES.some((p) => p.id === value);

export function readMode(): ThemeMode {
  return storedTheme() ?? 'system';
}

export function readPalette(): PaletteId {
  try {
    const value = localStorage.getItem(PALETTE_KEY);
    if (isPalette(value)) return value;
  } catch {
    // storage unavailable: the default
  }
  return DEFAULT_PALETTE;
}

/** Puts the palette on <html>. The default needs no attribute, but it is set anyway so the page says what it shows. */
export function applyPalette(id: PaletteId): void {
  document.documentElement.setAttribute('data-palette', id);
}

const listeners = new Set<() => void>();
const emit = (): void => { for (const listener of listeners) listener(); };

/** System clears the stored pick (the OS decides and keeps deciding); Light or Dark stores it. Applies at once. */
export function setMode(mode: ThemeMode): void {
  if (mode === 'system') {
    try { localStorage.removeItem(THEME_KEY); } catch { /* still applied for this page */ }
    applyTheme(readTheme(), false);
  } else {
    applyTheme(mode);
  }
  emit();
}

export function setPalette(id: PaletteId): void {
  applyPalette(id);
  try { localStorage.setItem(PALETTE_KEY, id); } catch { /* still applied for this page */ }
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // While the mode is System, a change in the OS setting repaints and re-renders.
  const stop = watchSystemTheme((pref) => {
    if (storedTheme() !== null) return;
    applyTheme(pref, false);
    listener();
  });
  return () => { listeners.delete(listener); stop(); };
}

const snapshot = (): string => `${readMode()}|${readTheme()}|${readPalette()}`;

export interface Appearance { mode: ThemeMode; theme: ThemePref; palette: PaletteId }

export function useAppearance(): Appearance {
  const value = useSyncExternalStore(subscribe, snapshot, snapshot);
  const [mode, theme, palette] = value.split('|') as [ThemeMode, ThemePref, PaletteId];
  return { mode, theme, palette };
}
