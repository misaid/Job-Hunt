/** The tab names the pre-v2 views navigate with. */
export type LegacyTab = 'today' | 'performance' | 'campaigns' | 'jobs' | 'applied' | 'people' | 'variants' | 'settings';

export type Tab = 'board' | 'outreach' | 'campaigns' | 'people' | 'insights' | 'settings';

export const TABS: readonly { id: Tab; label: string }[] = [
  { id: 'board', label: 'Board' },
  { id: 'outreach', label: 'Outreach' },
  { id: 'campaigns', label: 'Campaigns' },
  { id: 'people', label: 'People' },
  { id: 'insights', label: 'Insights' },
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

export type ThemePref = 'system' | 'light' | 'dark';
const THEME_KEY = 'jh-theme';

export function readTheme(): ThemePref {
  try {
    const value = localStorage.getItem(THEME_KEY);
    if (value === 'light' || value === 'dark') return value;
  } catch {
    // storage unavailable: follow the system
  }
  return 'system';
}

export function applyTheme(pref: ThemePref): void {
  const root = document.documentElement;
  if (pref === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', pref);
  try {
    if (pref === 'system') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, pref);
  } catch {
    // not persisted; still applied for this page
  }
}
