import { TABS, type Tab } from './tabs.js';

/** Where the dashboard is: enough to restore the same view from a URL, a reload or the Back button. */
export interface Route {
  tab: Tab;
  campaignId: string | null;
  personId: string | null;
}

const DEFAULT_TAB: Tab = 'board';
const ID = /^[A-Za-z0-9_-]+$/;

/** `#/campaigns/cmp_1` → the campaigns tab on that campaign. Anything unrecognised falls back to the board. */
export function parseHash(hash: string): Route {
  const [, first = '', second = ''] = hash.replace(/^#/, '').split('/');
  const tab = TABS.find((candidate) => candidate.id === first)?.id ?? DEFAULT_TAB;
  const id = ID.test(second) ? second : null;
  return {
    tab,
    campaignId: tab === 'campaigns' ? id : null,
    personId: tab === 'people' ? id : null,
  };
}

export function formatHash(route: Route): string {
  const id = route.tab === 'campaigns' ? route.campaignId : route.tab === 'people' ? route.personId : null;
  return id === null ? `#/${route.tab}` : `#/${route.tab}/${id}`;
}
