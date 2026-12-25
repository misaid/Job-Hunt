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

export type ThemePref = 'light' | 'dark';

function systemTheme(): ThemePref {
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function readTheme(): ThemePref {
  return systemTheme();
}

export function applyTheme(pref: ThemePref): void {
  document.documentElement.setAttribute('data-theme', pref);
}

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
