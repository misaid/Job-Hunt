import { describe, expect, it } from 'vitest';
import { GROUP_ORDER, SHORTCUTS, dataEntries, globalShortcut, scoreEntry, searchEntries, staticEntries, stepIndex, type PaletteData } from '@/lib/palette';
import { triageAction } from '@/lib/outreach';
import type { CampaignRow, JobPayload, PersonPayload } from '../../src/shared/api-contract';

const data = {
  jobs: [{ id: 'j1', title: 'Backend Developer', company: 'Acme', location: 'Edmonton', status: 'applied' }] as unknown as JobPayload[],
  people: [
    { id: 'p1', name: 'Priya Raman', headline: 'Engineering Manager', company: 'Acme', campaignCompany: null },
    { id: 'p2', name: 'Sam Lee', headline: 'Recruiter', company: '', campaignCompany: 'Globex' },
  ] as unknown as PersonPayload[],
  campaigns: [{ campaignId: 'c1', company: 'Globex', roleTitle: 'Platform Engineer', status: 'active', archivedAt: null }] as unknown as CampaignRow[],
} satisfies PaletteData;

describe('palette entries', () => {
  it('lists the seven tabs, New chat and the help entry with no query', () => {
    const labels = searchEntries('', data).map((e) => e.label);
    expect(labels).toEqual(['Board', 'Outreach', 'Campaigns', 'People', 'Insights', 'Chat', 'Settings', 'New chat', 'Keyboard shortcuts']);
  });

  it('finds people, jobs and campaigns, grouped in a fixed order', () => {
    const out = searchEntries('acme', data);
    expect(out.map((e) => e.key)).toEqual(['job-j1', 'person-p1']);
    expect(searchEntries('globex', data).map((e) => e.key)).toEqual(['person-p2', 'campaign-c1']);
    const groups = searchEntries('e', data).map((e) => GROUP_ORDER.indexOf(e.group));
    expect(groups).toEqual([...groups].sort((a, b) => a - b));
  });

  it('requires every word, and ranks a label that starts with the word first', () => {
    expect(searchEntries('priya acme', data).map((e) => e.key)).toEqual(['person-p1']);
    expect(searchEntries('priya zzz', data)).toEqual([]);
    const [board, people] = [staticEntries()[0]!, staticEntries()[3]!];
    expect(scoreEntry(board, 'bo')).toBeGreaterThan(scoreEntry(people, 'go'));
  });

  it('keeps the Go to rows uncluttered except for the New chat hint', () => {
    const goTo = staticEntries().filter((e) => e.group === 'Go to');
    expect(goTo).toHaveLength(8);
    expect(goTo.filter((e) => e.hint === '').map((e) => e.label)).toEqual(['Board', 'Outreach', 'Campaigns', 'People', 'Insights', 'Chat', 'Settings']);
    expect(goTo.find((e) => e.label === 'New chat')?.hint).toBe('Start a fresh conversation');
  });

  it('only offers navigation or starting a chat: no entry sends, approves, archives or deletes', () => {
    const kinds = new Set([...staticEntries(), ...dataEntries(data)].map((e) => e.target.kind));
    expect([...kinds].sort()).toEqual(['campaign', 'help', 'job', 'new-chat', 'person', 'tab']);
  });

  it('wraps arrow movement', () => {
    expect(stepIndex(0, -1, 3)).toBe(2);
    expect(stepIndex(2, 1, 3)).toBe(0);
    expect(stepIndex(0, 1, 0)).toBe(-1);
  });
});

describe('global shortcuts', () => {
  const key = (k: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, ...mods });
  it('Ctrl/Cmd+K opens the palette, even while typing', () => {
    expect(globalShortcut(key('k', { ctrlKey: true }), true)).toBe('palette');
    expect(globalShortcut(key('K', { metaKey: true }), false)).toBe('palette');
  });
  it('? opens help only outside a field', () => {
    expect(globalShortcut(key('?'), false)).toBe('help');
    expect(globalShortcut(key('?'), true)).toBeNull();
  });
  it('does not take the bare triage letters, and triage ignores Ctrl/Cmd+K', () => {
    for (const letter of ['j', 'k', 'd', 'r', 's']) expect(globalShortcut(key(letter), false)).toBeNull();
    expect(triageAction('k', { ctrl: true, meta: false, alt: false })).toBeNull();
    expect(triageAction('k', { ctrl: false, meta: true, alt: false })).toBeNull();
  });
  it('the help sheet lists every triage key', () => {
    const keys = SHORTCUTS.flatMap((row) => row.keys);
    for (const k of ['J', 'K', 'D', 'R', 'S', '?']) expect(keys).toContain(k);
  });
});
