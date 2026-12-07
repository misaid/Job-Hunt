import { CENSORED_NAME } from './brand.js';
import { TABS, type Tab } from './tabs.js';
import type { CampaignRow, JobPayload, PersonPayload } from '../../shared/api-contract.js';

/** What choosing an entry does. Every one only navigates: nothing here sends, approves, archives or deletes. */
export type PaletteTarget =
  | { kind: 'tab'; tab: Tab }
  | { kind: 'job'; id: string }
  | { kind: 'person'; id: string }
  | { kind: 'campaign'; id: string }
  | { kind: 'new-chat' }
  | { kind: 'help' };

export type PaletteGroup = 'Go to' | 'Jobs' | 'People' | 'Campaigns' | 'Help';

export interface PaletteEntry {
  /** Unique within one list; also the option's DOM id suffix. */
  key: string;
  group: PaletteGroup;
  label: string;
  /** A second line: company, headline, status. Empty when the group heading already says it. */
  hint: string;
  /** Lower-cased text the query is matched against. */
  haystack: string;
  target: PaletteTarget;
}

export const GROUP_ORDER: readonly PaletteGroup[] = ['Go to', 'Jobs', 'People', 'Campaigns', 'Help'];
const PER_GROUP = 6;

export interface PaletteData {
  jobs: readonly JobPayload[];
  people: readonly PersonPayload[];
  campaigns: readonly CampaignRow[];
}

const join = (...parts: (string | null | undefined)[]): string => parts.filter((part): part is string => part !== null && part !== undefined && part.trim() !== '').join(' · ');

/** The fixed entries: one per tab, plus the shortcut sheet. */
export function staticEntries(): PaletteEntry[] {
  return [
    ...TABS.map(({ id, label }): PaletteEntry => ({ key: `tab-${id}`, group: 'Go to', label, hint: '', haystack: `${label} go to tab`.toLowerCase(), target: { kind: 'tab', tab: id } })),
    { key: 'new-chat', group: 'Go to', label: 'New chat', hint: 'Start a fresh conversation', haystack: 'new chat start fresh conversation ask', target: { kind: 'new-chat' } },
    { key: 'help', group: 'Help', label: 'Keyboard shortcuts', hint: 'Press ? anywhere', haystack: 'keyboard shortcuts help keys', target: { kind: 'help' } },
  ];
}

/** Entries for the records the dashboard already serves. */
export function dataEntries(data: PaletteData): PaletteEntry[] {
  return [
    ...data.jobs.map((job): PaletteEntry => {
      const hint = join(job.company, job.status);
      return { key: `job-${job.id}`, group: 'Jobs', label: job.title, hint, haystack: `${job.title} ${job.company} ${job.location}`.toLowerCase(), target: { kind: 'job', id: job.id } };
    }),
    ...data.people.map((person): PaletteEntry => {
      const company = person.company !== '' ? person.company : person.campaignCompany;
      return { key: `person-${person.id}`, group: 'People', label: person.name, hint: join(person.headline, company), haystack: `${person.name} ${person.headline} ${company ?? ''}`.toLowerCase(), target: { kind: 'person', id: person.id } };
    }),
    ...data.campaigns.map((campaign): PaletteEntry => ({
      key: `campaign-${campaign.campaignId}`, group: 'Campaigns', label: `${campaign.company} · ${campaign.roleTitle}`,
      hint: campaign.archivedAt === null ? campaign.status : 'archived', haystack: `${campaign.company} ${campaign.roleTitle}`.toLowerCase(),
      target: { kind: 'campaign', id: campaign.campaignId },
    })),
  ];
}

/** 0 = no match. Every word of the query must appear; a match at the start of the label or of a word ranks higher. */
export function scoreEntry(entry: PaletteEntry, query: string): number {
  const words = query.toLowerCase().split(/\s+/).filter((word) => word !== '');
  if (words.length === 0) return 1;
  const label = entry.label.toLowerCase();
  let total = 0;
  for (const word of words) {
    const at = entry.haystack.indexOf(word);
    if (at < 0) return 0;
    const wordStart = at === 0 || /[^a-z0-9]/.test(entry.haystack.charAt(at - 1));
    total += label.startsWith(word) ? 4 : wordStart ? 2 : 1;
  }
  return total;
}

/**
 * What the list shows for a query. With no query only the tabs and the help entry (records appear once there is
 * something to match); otherwise matching entries, best first, a handful per group, groups in a fixed order.
 */
export function searchEntries(query: string, data: PaletteData | null): PaletteEntry[] {
  const trimmed = query.trim();
  const statics = staticEntries();
  if (trimmed === '') return statics;
  const pool = [...statics, ...(data === null ? [] : dataEntries(data))];
  const scored = pool.map((entry, index) => ({ entry, index, score: scoreEntry(entry, trimmed) })).filter((row) => row.score > 0);
  const out: PaletteEntry[] = [];
  for (const group of GROUP_ORDER) {
    scored
      .filter((row) => row.entry.group === group)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, PER_GROUP)
      .forEach((row) => out.push(row.entry));
  }
  return out;
}

/** Wraps an index around a list of `count`, so the arrows loop. */
export function stepIndex(current: number, delta: 1 | -1, count: number): number {
  if (count <= 0) return -1;
  return (current + delta + count) % count;
}

export type GlobalShortcut = 'palette' | 'help';

/**
 * Ctrl/Cmd+K opens the palette from anywhere, even inside a field. "?" opens the sheet only when the reader is not typing.
 * The triage letters (J K D R S) are bare keys and never match here; Ctrl/Cmd+K is ignored by the triage handler.
 */
export function globalShortcut(event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }, typing: boolean): GlobalShortcut | null {
  if (event.key.toLowerCase() === 'k' && (event.ctrlKey || event.metaKey) && !event.altKey) return 'palette';
  if (event.key === '?' && !typing && !event.ctrlKey && !event.metaKey && !event.altKey) return 'help';
  return null;
}

/** The shortcuts the help sheet lists. */
export function shortcuts(brand: string = CENSORED_NAME): readonly { keys: readonly string[]; does: string; scope: string }[] {
  return [
  { keys: ['Ctrl/⌘', 'K'], does: 'Open search, jump or start a new chat', scope: 'Anywhere' },
  { keys: ['?'], does: 'Show this sheet', scope: 'Anywhere, outside a field' },
  { keys: ['Esc'], does: 'Close a sheet, drawer or search', scope: 'Anywhere' },
  { keys: ['/'], does: `Ask ${brand} (opens the small chat in the corner)`, scope: 'Anywhere outside a field, except Chat' },
  { keys: ['J'], does: 'Next person', scope: 'Outreach, triage on' },
  { keys: ['K'], does: 'Previous person', scope: 'Outreach, triage on' },
  { keys: ['D'], does: 'Read the thread and draft a reply', scope: 'Outreach, triage on' },
  { keys: ['R'], does: 'Review the draft (opens the check before any send)', scope: 'Outreach, triage on' },
  { keys: ['S'], does: 'Snooze this person', scope: 'Outreach, triage on' },
  ];
}

/** The sheet as written with the filter on; the palette itself asks for the current name. */
export const SHORTCUTS = shortcuts();
