import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { Download, Ellipsis, Moon, PanelLeft, Plus, RefreshCw, Search, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PixelLoader } from '@/components/PixelLoader';
import { Segmented } from '@/components/Segmented';
import { ChatList } from '@/components/ChatList';
import { ChatComposer, ChatErrorNote, ChatSuggestions, ChatThread, ChatUnavailable, composerDisabledReason, lastRunOf, RunInfo } from '@/components/ChatThread';
import { chatTitleOf, downloadFile, finishOf, toolLabel, useChat, type ChatChangeEntry, type ChatState, type ChatSummary } from '@/lib/chat';
import { errorMessageFrom } from '@/lib/api';
import { formatAge } from '@/lib/format';
import { useIsPhone } from '@/lib/media';
import type { ThemePref } from '@/lib/tabs';
import { authHeaders } from '@/lib/token';
import { cn } from '@/lib/utils';
import type { ChatChangesPayload, SummaryPayload } from '../../shared/api-contract';

export interface ChatProps {
  onOpenSettings: () => void;
  /** Opens the Outreach review, on this person when known. */
  onReview: (personId: string | null) => void;
  onOpenJob?: (jobId: string) => void;
  /** Shell actions that move into the phone's chat options menu. */
  onRefresh: () => void;
  refreshing: boolean;
  onPalette: () => void;
  theme: ThemePref;
  onTheme: (next: ThemePref) => void;
  goals: SummaryPayload['goals'] | null;
}

/**
 * The Chat tab, laid out like the frontier chat pages: the conversation list on the left (New chat at the top, grouped by
 * recency, searchable, rename and delete on each row), the thread in one centred reading column, and the composer pinned
 * under it. The run's numbers, changes and trace sit behind the (i) by the model chip. On a phone the list is a drawer
 * opened from the thread header. 
 */
export default function Chat({ onOpenSettings, onReview, onOpenJob, onRefresh, refreshing, onPalette, theme, onTheme, goals }: ChatProps) {
  const chat = useChat();
  const phone = useIsPhone();
  const [view, setView] = useState<'chat' | 'changes'>('chat');
  // A deliberate chat switch changes the panel key; saving the unsaved chat mid-stream must not remount its thread.
  const [threadKey, setThreadKey] = useState(chat.activeId ?? 'new');
  const [drawer, setDrawer] = useState(false);
  const [instant, setInstant] = useState(false);
  const drawerButton = useRef<HTMLButtonElement>(null);
  const side = useRef<HTMLElement>(null);
  const runStart = useRef<number>(Date.now());

  // Settings may have changed the key or model since the tab was last open.
  const { reload } = chat;
  useEffect(() => { reload(); }, [reload]);

  const showLive = chat.pendingText !== null && chat.runChatId === chat.activeId;
  const liveKey = chat.pendingText;
  useEffect(() => { if (liveKey !== null) runStart.current = Date.now(); }, [liveKey]);
  const turns = chat.active?.turns ?? [];
  const last = lastRunOf(turns);
  // The open chat is on screen here: a reply that finished in it is seen.
  const { markSeen, unreadReplyChatId, activeId } = chat;
  useEffect(() => { if (unreadReplyChatId !== null && unreadReplyChatId === activeId) markSeen(); }, [unreadReplyChatId, activeId, markSeen]);

  // The drawer (phone): focus moves into it on open, Esc closes it, and focus returns to the button that opened it.
  useEffect(() => {
    if (!drawer) return undefined;
    side.current?.querySelector<HTMLElement>('button, input')?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeDrawer(true);
        return;
      }
      if (event.key !== 'Tab' || side.current === null) return;
      const focusable = [...side.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')];
      if (focusable.length === 0) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !side.current.contains(active)) { event.preventDefault(); last.focus(); }
      } else if (active === last || !side.current.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawer]);
  // The frame fills the screen below wherever it starts: re-measured when the page above it changes height.
  const frame = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = frame.current;
    if (el === null) return undefined;
    const measure = (): void => { el.style.setProperty('--chat-top', `${Math.max(0, el.getBoundingClientRect().top + window.scrollY)}px`); };
    measure();
    window.addEventListener('resize', measure);
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    const above = el.closest('main')?.parentElement;
    if (watch !== null && above) watch.observe(above.querySelector('header') ?? above);
    return () => { window.removeEventListener('resize', measure); watch?.disconnect(); };
  }, [view]);
  const openDrawer = (fromKeyboard: boolean): void => { setInstant(fromKeyboard); setDrawer(true); };
  const closeDrawer = (fromKeyboard: boolean): void => {
    setInstant(fromKeyboard);
    setDrawer(false);
    drawerButton.current?.focus({ preventScroll: true });
  };
  const select = (id: string): void => { setThreadKey(id); chat.select(id); if (drawer) closeDrawer(false); };
  const startNew = (): void => { setThreadKey('new'); setView('chat'); void chat.newChat(); if (drawer) closeDrawer(false); };

  const empty = <ChatUnavailable chat={chat} onOpenSettings={onOpenSettings} />;
  const options = (
    <ChatOptions
      view={view}
      onView={setView}
      onRefresh={onRefresh}
      refreshing={refreshing}
      onPalette={onPalette}
      theme={theme}
      onTheme={onTheme}
      goals={goals}
    />
  );

  return (
    <LayoutGroup id="chat-motion">
      <section className="page-stack">
      <div className="surface-card page-bar text-sm text-ink-muted">
        <Segmented label="Chat view" value={view} options={[['chat', 'Chat'], ['changes', 'Changes']]} onChange={setView} />
        <span className="ml-auto flex items-center gap-x-4">
          <span><b className="font-extrabold tabular-nums text-ink">{chat.chats.length}</b> {chat.chats.length === 1 ? 'chat' : 'chats'}</span>
          <span><b className={cn('font-extrabold tabular-nums', chat.draftsWaiting === 0 ? 'text-ink-muted' : 'text-ink')}>{chat.draftsWaiting}</b> {chat.draftsWaiting === 1 ? 'draft waiting' : 'drafts waiting'}</span>
        </span>
      </div>

      {view === 'changes' ? <ChangesView chats={chat.chats} options={options} /> : (
        <div ref={frame} className="chat-frame grid grid-rows-[minmax(0,1fr)] gap-3 md:grid-cols-[16.5rem_minmax(0,1fr)]">
          <div aria-hidden="true" data-open={drawer} data-instant={instant} className="chat-scrim" onClick={() => closeDrawer(false)} />
          <ChatSide
            ref={side}
            chat={chat}
            open={drawer}
            instant={instant}
            onSelect={select}
            onNew={startNew}
          />
          <section aria-labelledby="chat-open-title" className="surface-card flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl bg-surface">
            <header className="flex min-w-0 items-center gap-2 px-3 py-2.5 shadow-[inset_0_-1px_0_var(--jh-line)] sm:px-4">
              <button
                ref={drawerButton}
                type="button"
                aria-label="Chats"
                title="Chats"
                aria-expanded={drawer}
                aria-controls="chat-side"
                onClick={(event) => openDrawer(event.detail === 0)}
                className="chat-icon-btn inline-flex h-10 w-10 flex-none items-center justify-center rounded-xl text-ink-muted outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 pointer-coarse:w-11 md:hidden"
              >
                <PanelLeft className="h-5 w-5" aria-hidden="true" />
              </button>
              <div className="min-w-0 flex-1">
                <h2 id="chat-open-title" data-chat-title className="card-h truncate">
                  {phone && chat.connection === null && chat.activeId === null
                    ? 'Chat unavailable'
                    : chatTitleOf(chat)}
                </h2>
                <small className="block truncate max-md:whitespace-normal max-md:break-words text-xs text-ink-muted">
                  {phone && chat.connection === null && chat.activeId === null
                    ? 'Open in Claude Code on your computer'
                    : openMeta(chat.activeId, chat.chats)}
                </small>
              </div>
              {options}
            </header>
            <div data-chat-transition className="relative min-h-0 flex-1">
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.div
                  key={threadKey}
                  data-chat-panel={threadKey}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
                  className="absolute inset-0 flex min-h-0 flex-col"
                >
                  <ChatThread
                    className="min-h-0 flex-1"
                    turns={turns}
                    live={showLive ? { text: chat.pendingText as string, events: chat.liveEvents, startedAt: runStart.current } : null}
                    connection={chat.connection}
                    onReview={onReview}
                    {...(onOpenJob === undefined ? {} : { onOpenJob })}
                    empty={chat.ready ? <ChatSuggestions onPick={(text) => { void chat.send(text); }} /> : empty}
                  />
                </motion.div>
              </AnimatePresence>
            </div>
            <div className="mx-auto w-full max-w-[46rem] px-3 pb-3 sm:px-4 md:pb-4 max-md:pb-6">
              {chat.error === null ? null : <ChatErrorNote className="mb-2" error={chat.error} onOpenSettings={onOpenSettings} onDismiss={chat.dismissError} />}
              {/* The phone's empty state already says why chat is off; an unusable composer only wastes the small screen. */}
              {phone && chat.connection === null ? null : <ChatComposer
                ready={chat.ready}
                running={chat.running}
                model={chat.connection?.model ?? null}
                modelMissing={chat.connection !== null && chat.connection.connected && chat.connection.model === null}
                onSend={(text) => { void chat.send(text); }}
                onStop={chat.cancel}
                onOpenSettings={onOpenSettings}
                disabledReason={composerDisabledReason(chat.connection)}
                info={(
                  <RunInfo
                    chatId={chat.activeId}
                    events={showLive ? chat.liveEvents : last?.events ?? []}
                    summary={showLive ? finishOf(chat.liveEvents) : last?.run ?? null}
                    live={showLive}
                    maxSteps={chat.connection?.maxSteps ?? null}
                    maxSpendUsd={chat.connection?.maxSpendUsd ?? null}
                    changes={chat.changes}
                  />
                )}
              />}
            </div>
          </section>
        </div>
      )}
      </section>
    </LayoutGroup>
  );
}

const NEXT_THEME: Record<ThemePref, ThemePref> = { light: 'dark', dark: 'light' };
const GOAL_ROWS = [['applied', 'Applied'], ['invites', 'Invites'], ['messages', 'Messages']] as const;

/**
 * The phone's one place for chat chrome: the view switch and the Shell actions that would otherwise crowd the thread.
 * A plain popover, like RunInfo: Esc or a press outside closes it, focus returns, and keyboard opens skip the motion.
 */
function ChatOptions({ view, onView, onRefresh, refreshing, onPalette, theme, onTheme, goals }: {
  view: 'chat' | 'changes';
  onView: (next: 'chat' | 'changes') => void;
  onRefresh: () => void;
  refreshing: boolean;
  onPalette: () => void;
  theme: ThemePref;
  onTheme: (next: ThemePref) => void;
  goals: SummaryPayload['goals'] | null;
}) {
  const [open, setOpen] = useState(false);
  const [instant, setInstant] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const popId = useId();
  useEffect(() => {
    if (!open) return undefined;
    pop.current?.querySelector<HTMLElement>('button:not([disabled])')?.focus({ preventScroll: true });
    const onDown = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (target !== null && (pop.current?.contains(target) || button.current?.contains(target))) return;
      setOpen(false);
      button.current?.focus({ preventScroll: true });
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);
  const close = (): void => { setOpen(false); button.current?.focus({ preventScroll: true }); };
  const shown = goals === null ? [] : GOAL_ROWS.filter(([id]) => goals[id].goal > 0);
  return (
    <span className="relative inline-flex md:hidden">
      <button
        ref={button}
        type="button"
        aria-label="Chat options"
        title="Chat options"
        data-chat-options-trigger
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popId : undefined}
        onClick={(event) => { setInstant(event.detail === 0); setOpen((value) => !value); }}
        className="chat-icon-btn inline-flex h-10 w-10 flex-none items-center justify-center rounded-xl text-ink-muted outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 pointer-coarse:w-11"
      >
        <Ellipsis className="h-5 w-5" aria-hidden="true" />
      </button>
      {!open ? null : (
        <div
          ref={pop}
          id={popId}
          role="dialog"
          aria-label="Chat options"
          data-chat-popover
          data-instant={instant}
          tabIndex={-1}
          onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } }}
          className="chat-options-pop"
        >
          <div className="flex items-baseline justify-between gap-2">
            <p className="card-sub">Chat options</p>
            <span className="text-xs text-ink-muted">Today</span>
          </div>
          <div className="mt-2">
            <Segmented label="Chat view" value={view} options={[['chat', 'Chat'], ['changes', 'Changes']]} onChange={(next) => {
              // The trigger remounts under the other view: focus the new one after React commits, not the node being removed.
              setOpen(false);
              onView(next);
              requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-chat-options-trigger]')?.focus({ preventScroll: true }));
            }} />
          </div>
          <div className="mt-2 space-y-0.5 border-t border-line pt-2">
            <button
              type="button"
              aria-busy={refreshing ? true : undefined}
              onClick={() => { close(); onRefresh(); }}
              className="chat-option-row"
            >
              {refreshing ? <PixelLoader size="xs" /> : <RefreshCw className="h-4 w-4 flex-none" aria-hidden="true" />}
              <span>Refresh</span>
            </button>
            <button type="button" onClick={() => { close(); onPalette(); }} className="chat-option-row">
              <Search className="h-4 w-4 flex-none" aria-hidden="true" />
              <span>Search and jump</span>
            </button>
            <button type="button" onClick={() => { close(); onTheme(NEXT_THEME[theme]); }} className="chat-option-row">
              {theme === 'dark' ? <Sun className="h-4 w-4 flex-none" aria-hidden="true" /> : <Moon className="h-4 w-4 flex-none" aria-hidden="true" />}
              <span>{`Theme: ${theme}. Switch to ${NEXT_THEME[theme]}`}</span>
            </button>
          </div>
          <div className="mt-2 border-t border-line pt-2">
            <p className="card-sub">Daily goals</p>
            {shown.length === 0 ? <p className="mt-1 text-[13px] text-ink-muted">No daily goals set</p> : (
              <dl className="mt-1 text-[13px]">
                {shown.map(([id, label]) => (
                  <div key={id} className="flex items-baseline justify-between gap-3 py-0.5">
                    <dt className="text-ink-muted">{label}</dt>
                    <dd className="font-semibold tabular-nums text-ink">{`${Math.round(goals?.[id].value ?? 0)} of ${Math.round(goals?.[id].goal ?? 0)}`}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        </div>
      )}
    </span>
  );
}

/** Under the open chat's title: when it was last used, or that it is not saved until the first message. */
function openMeta(activeId: string | null, chats: readonly ChatSummary[]): string {
  if (activeId === null) return 'Saved when you send the first message';
  const item = chats.find((c) => c.id === activeId);
  return item === undefined ? '' : `Updated ${formatAge(item.updatedAt, new Date())}`;
}

/** The conversation list: New chat, a search, then the chats by recency. A column from md up, a drawer on a phone. */
function ChatSide({ ref, chat, open, instant, onSelect, onNew }: {
  ref: React.Ref<HTMLElement>; chat: ChatState; open: boolean; instant: boolean; onSelect: (id: string) => void; onNew: () => void;
}) {
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const shown = needle === '' ? chat.chats : chat.chats.filter((c) => `${c.title} ${c.preview}`.toLowerCase().includes(needle));
  return (
    <aside ref={ref} id="chat-side" {...(open ? { role: 'dialog', 'aria-modal': true } : {})} aria-label="Chats" data-open={open} data-instant={instant} className="chat-side surface-card flex min-h-0 min-w-0 flex-col rounded-2xl bg-surface">
      <div className="space-y-2 p-2 pb-1">
        <Button type="button" variant="soft" className="w-full justify-start gap-2 px-3" onClick={onNew}><Plus aria-hidden="true" />New chat</Button>
        {chat.chats.length === 0 ? null : (
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
            <label className="sr-only" htmlFor="chat-search">Search chats</label>
            <input
              id="chat-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search chats"
              className="h-9 w-full rounded-xl bg-surface-2 pl-8 pr-2.5 text-sm text-ink outline-none placeholder:text-ink-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11"
            />
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 pt-1">
        <LayoutGroup id="chat-side-selection">
          {/* The unsaved new chat has a row of its own while it is open, so the list always marks where you are. */}
          {chat.activeId === null ? (
            <button type="button" aria-current="true" data-animated-selection="true" onClick={onNew} className="chat-list-row chat-list-pick relative isolate mb-2">
              <motion.span
                aria-hidden="true"
                layoutId="chat-side-selection"
                data-chat-selection="chat-side-selection"
                transition={{ type: 'spring', bounce: 0, duration: 0.32 }}
                className="pointer-events-none absolute inset-0 rounded-xl bg-accent-soft"
              />
              <span className="relative z-10 block text-sm font-semibold text-ink">New chat</span>
              <span className="relative z-10 block text-[13px] text-ink-muted">Not saved yet</span>
            </button>
          ) : null}
          <ChatList
            chats={shown}
            activeId={chat.activeId}
            selectionLayoutId="chat-side-selection"
            onSelect={onSelect}
            onRename={chat.rename}
            onDelete={chat.remove}
            emptyText={needle === '' ? 'Your conversations show up here.' : 'No chats match.'}
          />
        </LayoutGroup>
      </div>
    </aside>
  );
}

const OUTCOME: Record<string, { label: string; className: string }> = {
  ok: { label: 'Done', className: 'bg-mint-soft text-mint-ink' },
  refused: { label: 'Refused', className: 'bg-coral-soft text-coral-ink' },
  error: { label: 'Failed', className: 'bg-coral-soft text-coral-ink' },
};

/** The permanent change log: every draft and edit the chat made, and every call it was refused, newest first. */
function ChangesView({ chats, options }: { chats: readonly ChatSummary[]; options?: ReactNode }) {
  const [chatId, setChatId] = useState<string>('');
  const [state, setState] = useState<{ changes: ChatChangeEntry[] | null; error: string | null }>({ changes: null, error: null });
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setState((prev) => ({ changes: prev.changes, error: null }));
    fetch(`/api/chat/changes${chatId === '' ? '' : `?chatId=${encodeURIComponent(chatId)}`}`, { credentials: 'same-origin', headers: authHeaders(), signal: controller.signal })
      .then(async (res) => {
        const text = await res.text();
        if (!res.ok) throw new Error(errorMessageFrom(text, res.status));
        return JSON.parse(text) as ChatChangesPayload;
      })
      .then((payload) => setState({ changes: payload.changes, error: null }))
      .catch((err: unknown) => {
        if ((err as { name?: string }).name === 'AbortError') return;
        setState({ changes: null, error: err instanceof Error ? err.message : String(err) });
      });
    return () => controller.abort();
  }, [chatId]);
  const titles = useMemo(() => new Map(chats.map((c) => [c.id, c.title])), [chats]);
  const download = async (): Promise<void> => {
    setNote(null);
    try {
      await downloadFile('/api/chat/changes/download', 'chat-changes.log');
    } catch (err) {
      setNote(err instanceof Error ? err.message : String(err));
    }
  };
  return (
    <section aria-label="Changes" className="surface-card card-pad rounded-2xl bg-surface">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="card-h">Changes made by chat</h2>
          <p className="mt-1 text-sm text-ink-muted">Every draft and edit chat made, and every call it was refused, newest first. Reads are not listed.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {options}
          <label className="sr-only" htmlFor="chat-changes-filter">Show changes from</label>
          <select id="chat-changes-filter" value={chatId} onChange={(event) => setChatId(event.target.value)} className="h-9 max-w-[16rem] rounded-xl border border-line bg-surface-2 px-2.5 text-sm text-ink outline-none focus-visible:border-accent-ink">
            <option value="">All chats</option>
            {chats.filter((c) => !c.unreadable).map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
          <Button type="button" variant="soft" onClick={() => { void download(); }}><Download aria-hidden="true" />Download log</Button>
        </div>
      </div>
      {note === null ? null : <p role="status" className="mt-3 text-sm text-coral-ink">{note}</p>}
      {state.error !== null ? <p className="mt-4 rounded-xl bg-coral-soft px-3 py-2 text-sm text-coral-ink">{`The change log could not be read. ${state.error}`}</p>
        : state.changes === null ? <p className="mt-4 text-sm text-ink-muted">Loading the change log.</p>
          : state.changes.length === 0 ? <p className="mt-4 text-sm text-ink-muted">No changes yet. Drafts and edits chat makes are listed here.</p>
            : (
              <ul className="mt-4 divide-y divide-line">
                {state.changes.map((c) => {
                  const outcome = OUTCOME[c.outcome ?? ''] ?? { label: 'Started', className: 'bg-surface-2 text-ink-muted' };
                  return (
                    <li key={c.callId} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-ink">{c.summary ?? toolLabel(c.tool)}</p>
                        <p className="truncate text-xs text-ink-muted">{[toolLabel(c.tool), titles.get(c.chatId) ?? 'Deleted chat', formatAge(c.at, new Date())].join(' · ')}{c.reason ? ` · ${c.reason}` : ''}</p>
                      </div>
                      <span className={cn('inline-flex min-h-6 items-center rounded-full px-2.5 py-0.5 text-xs font-semibold', outcome.className)}>{outcome.label}</span>
                    </li>
                  );
                })}
              </ul>
            )}
    </section>
  );
}
