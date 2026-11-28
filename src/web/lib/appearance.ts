import { useSyncExternalStore } from 'react';
import { applyTheme, readTheme, watchSystemTheme, type ThemePref } from './tabs.js';

/**
 * Themes: one preset shared by Settings and the header toggle. The versioned /assets/theme-boot-v4.js
 * applies the same mapping before first paint, so there is no flash.
 */
export type ThemePreset = 'system' | 'light' | 'dark' | 'dim' | 'sepia' | 'slate'
  | 'rose-pine' | 'nord' | 'catppuccin' | 'dracula' | 'gruvbox' | 'tokyo-night'
  | 'solarized-light' | 'solarized-dark'
  /** Family companions are toggled to, never shown as separate picker cards. */
  | 'rose-pine-dawn' | 'nord-light' | 'catppuccin-latte' | 'dracula-light' | 'gruvbox-light' | 'tokyo-night-light';

export interface ThemeSwatch {
  canvas: string;
  surface: string;
  accent: string;
  ink: string;
}

export interface PresetInfo {
  id: ThemePreset;
  name: string;
  note: string;
  /** Literal colours for the card preview; the same values as tokens.css and palettes.css. */
  swatch: ThemeSwatch;
  /** A family's hidden light half, shown beside the dark half in one card. */
  companion?: ThemeSwatch;
}

export const DEFAULT_PRESET: ThemePreset = 'system';

export const PRESETS: readonly PresetInfo[] = [
  { id: 'system', name: 'System', note: 'Follows this computer.', swatch: { canvas: '#f7f7f5', surface: '#ffffff', accent: '#3f3f43', ink: '#18181a' } },
  {
    id: 'dark', name: 'Light / Dark', note: 'Quiet paper or deep charcoal.',
    swatch: { canvas: '#111112', surface: '#1a1a1c', accent: '#d4d4d0', ink: '#ededeb' },
    companion: { canvas: '#f7f7f5', surface: '#ffffff', accent: '#3f3f43', ink: '#18181a' },
  },
  {
    id: 'dim', name: 'Dim / Sepia', note: 'Warm grey or warm paper.',
    swatch: { canvas: '#191919', surface: '#222224', accent: '#d9d9d5', ink: '#ececea' },
    companion: { canvas: '#f4f1ea', surface: '#fbf9f4', accent: '#4a443c', ink: '#1d1b17' },
  },
  { id: 'slate', name: 'Slate', note: 'Cool graphite, crisp light.', swatch: { canvas: '#15181c', surface: '#1c2025', accent: '#d8dde4', ink: '#eceef2' } },
  {
    id: 'rose-pine', name: 'Rose Pine', note: 'Soft rose and pine, low glare.',
    swatch: { canvas: '#191724', surface: '#1f1d2e', accent: '#9ccfd8', ink: '#e0def4' },
    companion: { canvas: '#faf4ed', surface: '#fffaf3', accent: '#3b7b86', ink: '#575279' },
  },
  {
    id: 'nord', name: 'Nord', note: 'Cool arctic blue, crisp contrast.',
    swatch: { canvas: '#2e3440', surface: '#3b4252', accent: '#88c0d0', ink: '#eceff4' },
    companion: { canvas: '#eceff4', surface: '#f8f9fb', accent: '#4c6f9c', ink: '#2e3440' },
  },
  {
    id: 'catppuccin', name: 'Catppuccin', note: 'Pastel dark with gentle colour.',
    swatch: { canvas: '#1e1e2e', surface: '#313244', accent: '#89b4fa', ink: '#cdd6f4' },
    companion: { canvas: '#eff1f5', surface: '#ffffff', accent: '#1757d1', ink: '#4c4f69' },
  },
  {
    id: 'dracula', name: 'Dracula', note: 'Purple-pink neon on deep slate.',
    swatch: { canvas: '#191a21', surface: '#282a36', accent: '#bd93f9', ink: '#f8f8f2' },
    companion: { canvas: '#f8f8f2', surface: '#ffffff', accent: '#7c5cbf', ink: '#282a36' },
  },
  {
    id: 'gruvbox', name: 'Gruvbox', note: 'Warm retro green and amber.',
    swatch: { canvas: '#1d2021', surface: '#282828', accent: '#fabd2f', ink: '#fbf1c7' },
    companion: { canvas: '#fbf1c7', surface: '#f2e5bc', accent: '#076678', ink: '#282828' },
  },
  {
    id: 'tokyo-night', name: 'Tokyo Night', note: 'Deep blue with electric accents.',
    swatch: { canvas: '#16161e', surface: '#1a1b26', accent: '#7aa2f7', ink: '#c0caf5' },
    companion: { canvas: '#e1e2e7', surface: '#ffffff', accent: '#34548a', ink: '#343b58' },
  },
  {
    id: 'solarized-dark', name: 'Solarized', note: 'Classic blue-green, paper or low glare.',
    swatch: { canvas: '#002b36', surface: '#073642', accent: '#2aa198', ink: '#eee8d5' },
    companion: { canvas: '#eee8d5', surface: '#fdf6e3', accent: '#1c6fa8', ink: '#073642' },
  },
];

const PRESET_KEY = 'jh-theme-preset';
/** One entry per light/dark family: the key is the card's canonical dark preset. */
const FAMILY_LIGHT = {
  'dark': 'light', 'dim': 'sepia',
  'rose-pine': 'rose-pine-dawn', 'nord': 'nord-light', 'catppuccin': 'catppuccin-latte',
  'dracula': 'dracula-light', 'gruvbox': 'gruvbox-light', 'tokyo-night': 'tokyo-night-light',
  'solarized-dark': 'solarized-light',
} as const;
const FAMILY_DARK: Partial<Record<ThemePreset, ThemePreset>> = Object.fromEntries(
  Object.entries(FAMILY_LIGHT).map(([dark, light]) => [light, dark]),
);

/** The picker card a preset belongs to: either half selects the family's dark card. */
export function familyPreset(preset: ThemePreset): ThemePreset {
  return FAMILY_DARK[preset] ?? preset;
}

/** The other half of a themed family, or null when this preset has no companion. */
export function familyToggle(preset: ThemePreset): ThemePreset | null {
  return FAMILY_LIGHT[preset as keyof typeof FAMILY_LIGHT] ?? FAMILY_DARK[preset] ?? null;
}

/** Toggles within a family; themes without a companion fall back to plain Light or Dark. */
export function togglePreset(preset: ThemePreset): ThemePreset {
  return familyToggle(preset) ?? (DARK_PRESETS.has(preset) ? 'light' : 'dark');
}

const ALL_PRESETS = new Set<ThemePreset>([
  ...PRESETS.map((p) => p.id), ...Object.values(FAMILY_LIGHT),
]);
const isPreset = (value: unknown): value is ThemePreset => ALL_PRESETS.has(value as ThemePreset);
const TONE_PRESETS = new Set<ThemePreset>([
  'dim', 'sepia', 'slate', 'rose-pine', 'nord', 'catppuccin', 'dracula',
  'gruvbox', 'tokyo-night', 'solarized-light', 'solarized-dark',
  // Plain Light is the base theme, not a named tone; every other companion is a tone. Dark is only a card key.
  ...Object.values(FAMILY_LIGHT).filter((preset) => preset !== 'light'),
]);
const DARK_PRESETS = new Set<ThemePreset>([
  'dark', 'dim', 'slate', 'rose-pine', 'nord', 'catppuccin', 'dracula',
  'gruvbox', 'tokyo-night', 'solarized-dark',
]);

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
