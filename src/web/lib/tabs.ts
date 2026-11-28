/** The tab names the pre-v2 views navigate with. */
export type LegacyTab = 'today' | 'performance' | 'campaigns' | 'jobs' | 'applied' | 'people' | 'variants' | 'settings';

export type Tab = 'board' | 'outreach' | 'campaigns' | 'people' | 'insights' | 'chat' | 'settings';

export const TABS: readonly { id: Tab; label: string }[] = [
  { id: 'board', label: 'Board' },
  { id: 'outreach', label: 'Outreach' },
  { id: 'campaigns', label: 'Campaigns' },
  { id: 'people', label: 'People' },
  { id: 'insights', label: 'Insights' },
  { id: 'chat', label: 'Chat' },
  { id: 'settings', label: 'Settings' },
];

/** The old views still navigate with their own tab names; this maps them onto the v2 tabs. */
export function fromLegacyTab(tab: LegacyTab): Tab {
  switch (tab) {
    case 'today': return 'outreach';
    case 'performance': return 'insights';
    case 'jobs':
    case 'applied': return 'board';
    case 'variants': return 'settings';
    default: return tab;
  }
}

export type ThemePref = 'light' | 'dark';
const THEME_KEY = 'jh-theme';

function systemTheme(): ThemePref {
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

/** The theme the reader picked with the toggle, or null while they have not (then the system decides). */
export function storedTheme(): ThemePref | null {
  try {
    const value = localStorage.getItem(THEME_KEY);
    if (value === 'light' || value === 'dark') return value;
  } catch {
    // storage unavailable: follow the system
  }
  return null;
}

/** What to show: the reader's pick, else whatever the system is set to. */
export function readTheme(): ThemePref {
  return storedTheme() ?? systemTheme();
}

/** Paints a theme. `persist` is for the reader's own pick; following the system never writes anything, so it keeps following. */
export function applyTheme(pref: ThemePref, persist = true): void {
  document.documentElement.setAttribute('data-theme', pref);
  if (!persist) return;
  try {
    localStorage.setItem(THEME_KEY, pref);
  } catch {
    // not persisted; still applied for this page
  }
}

/** Calls back when the system's light/dark setting changes. Returns the unsubscribe. */
export function watchSystemTheme(onChange: (pref: ThemePref) => void): () => void {
  try {
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => onChange(query.matches ? 'dark' : 'light');
    query.addEventListener('change', handler);
    return () => query.removeEventListener('change', handler);
  } catch {
    return () => {};
  }
}
