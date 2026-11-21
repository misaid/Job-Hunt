import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Command } from 'cmdk';
import { BarChart3, Briefcase, Columns3, CornerDownLeft, HelpCircle, Megaphone, Search, Send, Settings, User, Users, X, type LucideIcon } from 'lucide-react';
import { useEndpoint } from '@/lib/api';
import { useModalFocus } from '@/lib/modal-focus';
import { GROUP_ORDER, SHORTCUTS, searchEntries, type PaletteData, type PaletteEntry, type PaletteTarget } from '@/lib/palette';
import type { CampaignsPayload, JobsPayload, PeoplePayload } from '../../shared/api-contract';

interface Props {
  /** 'help' opens straight on the shortcut sheet. */
  initial: 'search' | 'help';
  onClose: () => void;
  /** Called after the sheet closes, with where to go. Navigation only. */
  onPick: (target: PaletteTarget) => void;
}

const GROUP_ICON: Record<(typeof GROUP_ORDER)[number], LucideIcon> = { 'Go to': Columns3, Jobs: Briefcase, People: User, Campaigns: Megaphone, Help: HelpCircle };
const TAB_ICON: Record<string, LucideIcon> = { board: Columns3, outreach: Send, campaigns: Megaphone, people: Users, insights: BarChart3, settings: Settings };
const kbdClass = 'rounded-md border border-line bg-surface-2 px-1.5 py-0.5 text-[11px] font-bold leading-none text-ink-muted';

/** Search-and-jump palette plus the shortcut sheet. Lazy-loaded: it stays out of the first load. */
export default function CommandPalette({ initial, onClose, onPick }: Props) {
  const [mode, setMode] = useState<'search' | 'help'>(initial);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const dialog = useRef<HTMLDivElement>(null);
  const uid = useId();
  // The records come from the endpoints the tabs already use; nothing new is asked of the server.
  const jobs = useEndpoint<JobsPayload>('/api/jobs');
  const people = useEndpoint<PeoplePayload>('/api/people');
  const campaigns = useEndpoint<CampaignsPayload>('/api/campaigns');
  const loading = jobs.loading || people.loading || campaigns.loading;
  const data: PaletteData | null = useMemo(() => (
    jobs.data === null && people.data === null && campaigns.data === null
      ? null
      : { jobs: jobs.data?.jobs ?? [], people: people.data?.people ?? [], campaigns: campaigns.data?.campaigns ?? [] }
  ), [jobs.data, people.data, campaigns.data]);
  const entries = useMemo(() => searchEntries(query, data), [query, data]);

  useModalFocus(dialog, { initialFocus: '[data-autofocus]', onEscape: onClose });
  // Switching sheets moves focus to the new sheet's first control.
  useEffect(() => { dialog.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus(); }, [mode]);
  useEffect(() => { setActive(0); }, [query]);

  const choose = (entry: PaletteEntry | undefined): void => {
    if (entry === undefined) return;
    if (entry.target.kind === 'help') { setMode('help'); return; }
    onPick(entry.target);
  };
  const searching = query.trim() !== '';
  const status = mode === 'help' ? '' : searching ? (entries.length === 0 ? (loading ? 'Searching…' : 'No matches') : `${entries.length} ${entries.length === 1 ? 'result' : 'results'}`) : '';

  return (
    <div className="palette-scrim fixed inset-0 z-50 flex items-start justify-center bg-scrim-ink/40 p-3 pt-[10vh] sm:p-4 sm:pt-[14vh]" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-label={mode === 'help' ? 'Keyboard shortcuts' : 'Search and jump'} className="palette-panel flex max-h-[72vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-line bg-surface text-ink shadow-lg">
        {mode === 'help' ? (
          <>
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
              <h2 className="text-base font-extrabold">Keyboard shortcuts</h2>
              <button type="button" data-autofocus aria-label="Close" onClick={onClose} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-violet-ink"><X className="h-4 w-4" aria-hidden="true" /></button>
            </div>
            <ul className="divide-y divide-line overflow-y-auto px-4 py-1">
              {SHORTCUTS.map((row) => (
                <li key={row.does} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0"><div className="text-sm font-bold">{row.does}</div><div className="text-xs text-ink-muted">{row.scope}</div></div>
                  <span className="flex shrink-0 items-center gap-1">{row.keys.map((key) => <kbd key={key} className="rounded-md border border-line bg-surface-2 px-1.5 py-0.5 text-xs font-bold text-ink">{key}</kbd>)}</span>
                </li>
              ))}
            </ul>
            <div className="border-t border-line px-4 py-2.5"><button type="button" onClick={() => setMode('search')} className="text-xs font-bold text-violet-ink outline-none hover:underline focus-visible:ring-2 focus-visible:ring-violet-ink">Back to search</button></div>
          </>
        ) : (
          <>
            <Command shouldFilter={false} loop value={entries[active]?.key ?? ''} onValueChange={(key) => { const next = entries.findIndex((entry) => entry.key === key); if (next >= 0) setActive(next); }} label="Search tabs, jobs, people and campaigns" className="flex min-h-0 flex-1 flex-col">
              <div className="flex items-center gap-3 border-b border-line px-4 py-3">
                <Search className="h-[18px] w-[18px] shrink-0 text-ink-muted" aria-hidden="true" />
                <Command.Input
                  data-autofocus
                  aria-label="Search tabs, jobs, people and campaigns"
                  placeholder="Search or jump to…"
                  autoComplete="off"
                  spellCheck={false}
                  value={query}
                  onValueChange={setQuery}
                  className="min-w-0 flex-1 bg-transparent py-1 text-base text-ink outline-none placeholder:text-ink-muted"
                />
                <button type="button" aria-label="Close" onClick={onClose} className="shrink-0 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-violet-ink"><kbd className={kbdClass}>Esc</kbd></button>
              </div>
              <Command.List aria-label="Results" className="min-h-0 flex-1 overflow-y-auto p-2">
                {GROUP_ORDER.map((group) => {
                  const rows = entries.filter((entry) => entry.group === group);
                  if (rows.length === 0) return null;
                  return (
                    <Command.Group key={group} heading={group} className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-ink-muted">
                      {rows.map((entry) => {
                        const on = entries.indexOf(entry) === active;
                        const Icon = entry.target.kind === 'tab' ? (TAB_ICON[entry.target.tab] ?? GROUP_ICON[group]) : GROUP_ICON[group];
                        return (
                          <Command.Item
                            key={entry.key}
                            value={entry.key}
                            onSelect={() => choose(entry)}
                            className={`flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm text-ink ${on ? 'bg-surface-2' : ''}`}
                          >
                            <Icon className={`h-4 w-4 shrink-0 ${on ? 'text-violet-ink' : 'text-ink-muted'}`} aria-hidden="true" />
                            <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:gap-3">
                              <span className="min-w-0 truncate font-semibold">{entry.label}</span>
                              <span className="min-w-0 truncate text-xs text-ink-muted sm:ml-auto sm:shrink-0 sm:max-w-[45%]">{entry.hint}</span>
                            </span>
                            <CornerDownLeft className={`h-3.5 w-3.5 shrink-0 text-ink-muted ${on ? '' : 'invisible'}`} aria-hidden="true" />
                          </Command.Item>
                        );
                      })}
                    </Command.Group>
                  );
                })}
                {entries.length === 0 ? <p className="px-3 py-8 text-center text-sm text-ink-muted">{loading ? 'Searching…' : `Nothing matches “${query.trim()}”.`}</p> : null}
              </Command.List>
            </Command>
            <div className="flex items-center gap-4 border-t border-line px-4 py-2.5 text-xs text-ink-muted max-sm:hidden">
              <span className="inline-flex items-center gap-1.5"><kbd className={kbdClass}>↑</kbd><kbd className={kbdClass}>↓</kbd>Move</span>
              <span className="inline-flex items-center gap-1.5"><kbd className={kbdClass}>↵</kbd>Open</span>
              {searching && loading ? <span className="ml-auto">Loading records…</span> : null}
            </div>
            <div role="status" aria-live="polite" className="sr-only">{status}</div>
          </>
        )}
      </div>
    </div>
  );
}
