import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { useEndpoint } from '@/lib/api';
import { useModalFocus } from '@/lib/modal-focus';
import { GROUP_ORDER, SHORTCUTS, searchEntries, stepIndex, type PaletteData, type PaletteEntry, type PaletteTarget } from '@/lib/palette';
import type { CampaignsPayload, JobsPayload, PeoplePayload } from '../../shared/api-contract';

interface Props {
  /** 'help' opens straight on the shortcut sheet. */
  initial: 'search' | 'help';
  onClose: () => void;
  /** Called after the sheet closes, with where to go. Navigation only. */
  onPick: (target: PaletteTarget) => void;
}

/** Search-and-jump palette plus the shortcut sheet. Lazy-loaded: it stays out of the first load. */
export default function CommandPalette({ initial, onClose, onPick }: Props) {
  const [mode, setMode] = useState<'search' | 'help'>(initial);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const dialog = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const uid = useId();
  const listId = `${uid}-list`;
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
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' }); }, [active, entries]);

  const choose = (entry: PaletteEntry | undefined): void => {
    if (entry === undefined) return;
    if (entry.target.kind === 'help') { setMode('help'); return; }
    onPick(entry.target);
  };
  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((current) => stepIndex(current, event.key === 'ArrowDown' ? 1 : -1, entries.length));
    } else if (event.key === 'Home' || event.key === 'End') {
      if (event.ctrlKey || event.metaKey) { event.preventDefault(); setActive(event.key === 'Home' ? 0 : entries.length - 1); }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(entries[active]);
    }
  };
  const optionId = (key: string): string => `${uid}-${key}`;
  const searching = query.trim() !== '';
  const status = mode === 'help' ? '' : searching ? (entries.length === 0 ? (loading ? 'Searching…' : 'No matches') : `${entries.length} ${entries.length === 1 ? 'result' : 'results'}`) : '';

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-scrim-ink/50 p-3 pt-[10vh] sm:p-4 sm:pt-[12vh]" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-label={mode === 'help' ? 'Keyboard shortcuts' : 'Search and jump'} className="flex max-h-[76vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-surface text-ink shadow-lg">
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
            <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
              <Search className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
              <input
                data-autofocus
                role="combobox"
                aria-expanded="true"
                aria-controls={listId}
                aria-autocomplete="list"
                aria-activedescendant={entries[active] === undefined ? undefined : optionId(entries[active].key)}
                aria-label="Search tabs, jobs, people and campaigns"
                placeholder="Jump to a tab, job, person or campaign"
                autoComplete="off"
                spellCheck={false}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={onKeyDown}
                className="min-w-0 flex-1 bg-transparent py-1 text-sm text-ink outline-none placeholder:text-ink-muted"
              />
              <button type="button" aria-label="Close" onClick={onClose} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-muted outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-violet-ink"><X className="h-4 w-4" aria-hidden="true" /></button>
            </div>
            <div ref={list} id={listId} role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {GROUP_ORDER.map((group) => {
                const rows = entries.filter((entry) => entry.group === group);
                if (rows.length === 0) return null;
                const headingId = `${uid}-h-${group.replace(/\s/g, '')}`;
                return (
                  <div key={group} role="group" aria-labelledby={headingId}>
                    <div id={headingId} role="presentation" className="px-2.5 pb-1 pt-2 text-[11px] font-bold uppercase tracking-wide text-ink-muted">{group}</div>
                    {rows.map((entry) => {
                      const index = entries.indexOf(entry);
                      const on = index === active;
                      return (
                        <div
                          key={entry.key}
                          id={optionId(entry.key)}
                          role="option"
                          aria-selected={on}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => choose(entry)}
                          onMouseMove={() => { if (!on) setActive(index); }}
                          className={`flex cursor-pointer items-baseline justify-between gap-3 rounded-xl px-2.5 py-2 text-sm ${on ? 'bg-violet-soft text-ink' : 'text-ink'}`}
                        >
                          <span className="min-w-0 truncate font-bold">{entry.label}</span>
                          <span className={`min-w-0 shrink truncate text-xs ${on ? 'text-ink' : 'text-ink-muted'}`}>{entry.hint}</span>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
              {entries.length === 0 ? <p className="px-3 py-6 text-center text-sm text-ink-muted">{loading ? 'Searching…' : 'Nothing matches that.'}</p> : null}
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2 text-[11px] text-ink-muted">
              <span>↑↓ to move · Enter to open · Esc to close</span>
              <span>{searching && loading ? 'Loading records…' : 'Search starts at one letter'}</span>
            </div>
            <div role="status" aria-live="polite" className="sr-only">{status}</div>
          </>
        )}
      </div>
    </div>
  );
}
