import { useSyncExternalStore } from 'react';
import { applyTheme, readTheme, watchSystemTheme, type ThemePref } from './tabs.js';

/**
 * Themes: one preset (System, Light, Dark, Dim, Sepia or Slate) shared by Settings and the header toggle.
 * The versioned /assets/theme-boot-v2.js applies the same mapping before first paint, so there is no flash.
 */
export type ThemePreset = 'system' | 'light' | 'dark' | 'dim' | 'sepia' | 'slate';

export interface PresetInfo {
  id: ThemePreset;
  name: string;
  note: string;
  /** Literal colours for the card preview; the same values as tokens.css and palettes.css. */
  swatch: { canvas: string; surface: string; accent: string; ink: string };
}

export const DEFAULT_PRESET: ThemePreset = 'system';

export const PRESETS: readonly PresetInfo[] = [
  { id: 'system', name: 'System', note: 'Follows this computer.', swatch: { canvas: '#f7f7f5', surface: '#ffffff', accent: '#3f3f43', ink: '#18181a' } },
  { id: 'light', name: 'Light', note: 'Quiet paper and ink.', swatch: { canvas: '#f7f7f5', surface: '#ffffff', accent: '#3f3f43', ink: '#18181a' } },
  { id: 'dark', name: 'Dark', note: 'Deep charcoal, low glare.', swatch: { canvas: '#111112', surface: '#1a1a1c', accent: '#d4d4d0', ink: '#ededeb' } },
  { id: 'dim', name: 'Dim', note: 'Softer dark, warmer grey.', swatch: { canvas: '#191919', surface: '#222224', accent: '#d9d9d5', ink: '#ececea' } },
  { id: 'sepia', name: 'Sepia', note: 'Warm paper, dark ink.', swatch: { canvas: '#f4f1ea', surface: '#fbf9f4', accent: '#4a443c', ink: '#1d1b17' } },
  { id: 'slate', name: 'Slate', note: 'Cool graphite, crisp light.', swatch: { canvas: '#15181c', surface: '#1c2025', accent: '#d8dde4', ink: '#eceef2' } },
];

const PRESET_KEY = 'jh-theme-preset';
const isPreset = (value: unknown): value is ThemePreset => PRESETS.some((p) => p.id === value);
const TONE_PRESETS = new Set<ThemePreset>(['dim', 'sepia', 'slate']);
const DARK_PRESETS = new Set<ThemePreset>(['dark', 'dim', 'slate']);

/** New key wins; old jh-theme + jh-palette map onto the closest preset. Midnight in dark mode becomes Dim. */
export function readPreset(): ThemePreset {
  let stored: string | null = null;
  let theme: string | null = null;
  let palette: string | null = null;
  try {
    stored = localStorage.getItem(PRESET_KEY);
    theme = localStorage.getItem('jh-theme');
    palette = localStorage.getItem('jh-palette');
  } catch {
    return DEFAULT_PRESET;
  }
  // A new key that is present but unknown is ignored outright; it never falls back to the old keys.
  if (stored !== null) return isPreset(stored) ? stored : DEFAULT_PRESET;
  if (theme === 'dark' && palette === 'midnight') return 'dim';
  if (theme === 'light' || theme === 'dark') return theme;
  return DEFAULT_PRESET;
}

export function resolvedTheme(preset: ThemePreset): ThemePref {
  if (preset === 'system') return readTheme();
  return DARK_PRESETS.has(preset) ? 'dark' : 'light';
}

/** Paints the preset. `persist` is false while following the system or applying at boot. */
export function applyPreset(preset: ThemePreset, persist = true): void {
  applyTheme(resolvedTheme(preset), false);
  const tone = TONE_PRESETS.has(preset) ? preset : null;
  if (tone === null) document.documentElement.removeAttribute('data-tone');
  else document.documentElement.setAttribute('data-tone', tone);
  if (persist) {
    try { localStorage.setItem(PRESET_KEY, preset); } catch { /* still applied for this page */ }
  }
}

/** Reads the old keys once into the new key, then forgets them so System never follows a stale pick. */
export function migrateLegacy(): void {
  try {
    const preset = readPreset();
    localStorage.setItem(PRESET_KEY, preset);
    localStorage.removeItem('jh-theme');
    localStorage.removeItem('jh-palette');
  } catch {
    // storage blocked: the current page is already painted
  }
}

const listeners = new Set<() => void>();
const emit = (): void => { for (const listener of listeners) listener(); };

export function setPreset(preset: ThemePreset): void {
  applyPreset(preset);
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const stop = watchSystemTheme(() => {
    if (readPreset() !== 'system') return;
    applyPreset('system', false);
    listener();
  });
  return () => { listeners.delete(listener); stop(); };
}

const snapshot = (): string => `${readPreset()}|${resolvedTheme(readPreset())}`;

export interface Appearance { preset: ThemePreset; theme: ThemePref }

export function useAppearance(): Appearance {
  const value = useSyncExternalStore(subscribe, snapshot, snapshot);
  const [preset, theme] = value.split('|') as [ThemePreset, ThemePref];
  return { preset, theme };
}
