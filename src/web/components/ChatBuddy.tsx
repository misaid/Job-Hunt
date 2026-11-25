import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Check, ChevronDown, Maximize2, Plus, X } from 'lucide-react';
import { ChatComposer, ChatErrorNote, ChatSuggestions, ChatThread, ChatUnavailable, composerDisabledReason } from '@/components/ChatThread';
import { chatTitleOf, modelLabel, useChat } from '@/lib/chat';
import { formatAge } from '@/lib/format';
import { isTypingTarget } from '@/lib/outreach';
import type { Tab } from '@/lib/tabs';

/**
 * The corner buddy: the header's brand tile, fixed bottom-right on every tab but Chat, and the small chat that opens
 * from it. Its mood says what chat is doing: ready, working (the tile breathes and the spark turns while a run streams),
 * drafts waiting (a coral count) and no key (faded and grey). The popover grows out of the buddy's corner; opened from
 * the keyboard (the / key) it appears at once, since motion would only delay the answer. All chat state lives in the
 * provider, so closing the popover or changing tabs never stops a run. The header names the open chat; its title opens a
 * short list of recent chats to switch to, and the plus starts a new one.
 */

export type BuddyMood = 'ready' | 'working' | 'drafts' | 'nokey';

/** The brand mark drawn inline (the same artwork as brand/favicon.svg), so the spark can turn on its own. */
function BrandTile() {
  const gradient = useId();
  return (
    <svg viewBox="0 0 512 512" className="buddy-svg" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#7A5CFF" /><stop offset="1" stopColor="#5A3BF0" /></linearGradient>
      </defs>
      <rect width="512" height="512" rx="116" fill={`url(#${gradient})`} />
      <path d="M192 196v-24a24 24 0 0 1 24-24h80a24 24 0 0 1 24 24v24" fill="none" stroke="#FFF8EC" strokeWidth="28" strokeLinecap="round" />
      <rect x="96" y="196" width="320" height="208" rx="36" fill="#FFF8EC" />
      <g stroke="#FF5470" strokeWidth="22" strokeLinecap="round"><path d="M256 242v96" /><path d="M214 266l84 48" /><path d="M298 266l-84 48" /></g>
      <path className="buddy-spark" d="M400 62q4 46 50 50-46 4-50 50-4-46-50-50 46-4 50-50z" fill="#FFB300" />
    </svg>
  );
}

const CLOSE_MS = 140;
/** How many recent chats the header list offers; the rest are a click away in the Chat tab. */
const RECENT = 6;
type Phase = 'closed' | 'entering' | 'open' | 'leaving';

export function buddyLabel(drafts: number): string {
  return drafts > 0 ? `Ask J*b Hunt, ${drafts} ${drafts === 1 ? 'draft' : 'drafts'} waiting` : 'Ask J*b Hunt';
}

export interface ChatBuddyProps {
  /** The open tab; leaving Settings re-reads the connection, since the key or model may have changed there. */
  tab: Tab;
  onExpand: () => void;
  onOpenSettings: () => void;
  onReview: (personId: string | null) => void;
  onOpenJob?: (jobId: string) => void;
}

export default function ChatBuddy({ tab, onExpand, onOpenSettings, onReview, onOpenJob }: ChatBuddyProps) {
  const chat = useChat();
  const { reload } = chat;
  const [phase, setPhase] = useState<Phase>('closed');
  const [instant, setInstant] = useState(false);
  const buddyRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<number | null>(null);
  const popId = useId();
  const menuId = useId();
  const [menu, setMenu] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const runStart = useRef<number>(Date.now());

  const offline = chat.connection === null ? chat.connectionError !== null : !chat.ready;
  const mood: BuddyMood = chat.running ? 'working' : offline ? 'nokey' : chat.draftsWaiting > 0 ? 'drafts' : 'ready';
  const visible = phase !== 'closed';
  const expanded = phase === 'entering' || phase === 'open';

  const clearTimer = (): void => {
    if (closeTimer.current !== null) { window.clearTimeout(closeTimer.current); closeTimer.current = null; }
  };
  useEffect(() => clearTimer, []);

  const open = useCallback((fromKeyboard: boolean): void => {
    clearTimer();
    setInstant(fromKeyboard);
    // From the keyboard, or when reopening mid-close, it goes straight to open; a fresh click starts from the scaled-down state.
    setPhase((prev) => (fromKeyboard || prev === 'leaving' ? 'open' : prev === 'closed' ? 'entering' : prev));
  }, []);

  const close = useCallback((fromKeyboard: boolean, refocus: boolean): void => {
    clearTimer();
    setInstant(fromKeyboard);
    if (fromKeyboard) setPhase('closed');
    else {
      setPhase('leaving');
      closeTimer.current = window.setTimeout(() => { closeTimer.current = null; setPhase('closed'); }, CLOSE_MS);
    }
    if (refocus) buddyRef.current?.focus({ preventScroll: true });
  }, []);

  // The first frame shows the start state (scale .95, transparent); reading layout commits it, so the switch to open transitions.
  useLayoutEffect(() => {
    if (phase !== 'entering') return;
    void popRef.current?.offsetWidth;
    setPhase('open');
  }, [phase]);

  // On open: fresh connection (Settings may have changed it) and focus in the composer, or on the way to connect.
  useEffect(() => {
    if (!visible) return;
    reload();
  }, [visible, reload]);
  // Keyed on `expanded`, not `visible`: reopening during the close (still visible, never closed) refocuses the composer too.
  useEffect(() => {
    if (!expanded) return;
    const root = popRef.current;
    if (root === null) return;
    const target = root.querySelector<HTMLElement>('input:not(:disabled)') ?? root.querySelector<HTMLElement>('[role="log"] button') ?? root;
    target.focus({ preventScroll: true });
  }, [expanded, chat.ready]);
  useEffect(() => { if (!visible) setMenu(false); }, [visible]);
  // The list opens with focus on the open chat (or the first row), so arrows and Enter work at once.
  useEffect(() => {
    if (!menu) return;
    const list = menuRef.current;
    (list?.querySelector<HTMLElement>('[aria-current="true"]') ?? list?.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
  }, [menu]);
  // A press anywhere outside the list (or its title button, which toggles it) closes it.
  useEffect(() => {
    if (!menu) return undefined;
    const onDown = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (target !== null && (menuRef.current?.contains(target) || menuButtonRef.current?.contains(target))) return;
      setMenu(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [menu]);

  const lastTab = useRef(tab);
  useEffect(() => {
    if (lastTab.current === 'settings' && tab !== 'settings') reload();
    lastTab.current = tab;
  }, [tab, reload]);

  // `/` outside a field opens the popover (or returns to its composer). Not over another dialog: stacked layers fight over focus.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        // Esc with focus on the page (not in another layer) still closes it; inside the popover its own handler runs first.
        const active = document.activeElement;
        const onPage = active === null || active === document.body || (buddyRef.current?.contains(active) ?? false);
        if (!event.defaultPrevented && onPage && phase !== 'closed' && phase !== 'leaving') close(true, true);
        return;
      }
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
      if (isTypingTarget(event.target)) return;
      if (document.querySelector('[role="dialog"]:not([data-chat-popover])') !== null) return;
      event.preventDefault();
      if (phase === 'closed' || phase === 'leaving') open(true);
      else popRef.current?.querySelector<HTMLElement>('input:not(:disabled)')?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, open, close]);

  const focusComposer = (): void => {
    // After the click that switched chats has settled, so the composer is the one that ends up focused.
    window.requestAnimationFrame(() => popRef.current?.querySelector<HTMLElement>('input:not(:disabled)')?.focus({ preventScroll: true }));
  };
  const onPopKey = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    // Esc closes the innermost layer first: the chat list, then the popover.
    if (menu) { setMenu(false); menuButtonRef.current?.focus({ preventScroll: true }); return; }
    close(true, true);
  };
  const onMenuKey = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return;
    const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
    if (items.length === 0) return;
    event.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  };
  const pick = (id: string | null): void => {
    setMenu(false);
    if (id === null) void chat.newChat();
    else if (id !== chat.activeId) chat.select(id);
    focusComposer();
  };

  const showLive = chat.pendingText !== null && chat.runChatId === chat.activeId;
  const liveKey = chat.pendingText;
  useEffect(() => { if (liveKey !== null) runStart.current = Date.now(); }, [liveKey]);
  const turns = chat.active?.turns ?? [];
  const model = chat.connection?.model ?? null;
  const drafts = chat.draftsWaiting;
  const title = chatTitleOf(chat);
  const recent = chat.chats.filter((c) => c.unreadable !== true).slice(0, RECENT);
  const now = new Date();

  return (
    <>
      <div className="buddy-dock" data-chat-buddy>
        <button
          ref={buddyRef}
          type="button"
          className="buddy outline-none focus-visible:ring-2 focus-visible:ring-violet-ink focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
          data-mood={mood}
          aria-label={buddyLabel(drafts)}
          aria-haspopup="dialog"
          aria-expanded={expanded}
          aria-controls={visible ? popId : undefined}
          aria-keyshortcuts="/"
          onClick={() => (expanded ? close(false, false) : open(false))}
        >
          <span className="buddy-face"><BrandTile /></span>
          {drafts > 0 ? <span data-buddy-badge aria-hidden="true" className="buddy-badge tabular-nums">{drafts > 99 ? '99+' : drafts}</span> : null}
        </button>
      </div>
      {visible ? (
        <div
          ref={popRef}
          id={popId}
          role="dialog"
          aria-label="Ask J*b Hunt"
          data-chat-popover
          data-open={phase === 'open'}
          data-instant={instant}
          tabIndex={-1}
          onKeyDown={onPopKey}
          className="buddy-pop outline-none"
        >
          <div className="buddy-head">
            <span className="buddy-mini" data-mood={mood}><span className="buddy-face"><BrandTile /></span></span>
            <div className="min-w-0 flex-1">
              <button
                ref={menuButtonRef}
                type="button"
                aria-expanded={menu}
                aria-controls={menu ? menuId : undefined}
                aria-label={`Chat: ${title}. Switch chats`}
                onClick={() => setMenu((v) => !v)}
                className="buddy-switch outline-none focus-visible:ring-2 focus-visible:ring-violet-ink"
              >
                <span data-chat-title className="min-w-0 truncate">{title}</span>
                <ChevronDown className="buddy-switch-chev h-3.5 w-3.5 flex-none" aria-hidden="true" />
              </button>
              <small className="block truncate pl-1.5 text-xs text-ink-muted">{chat.ready ? `${modelLabel(model)} · draft only` : 'Not connected'}</small>
            </div>
            <div className="flex flex-none gap-1">
              <button type="button" aria-label="New chat" title="New chat" onClick={() => pick(null)} className="buddy-icon-btn chat-icon-btn outline-none focus-visible:ring-2 focus-visible:ring-violet-ink">
                <Plus className="h-4 w-4" aria-hidden="true" />
              </button>
              <button type="button" aria-label="Open full chat" title="Open full chat" onClick={onExpand} className="buddy-icon-btn chat-icon-btn outline-none focus-visible:ring-2 focus-visible:ring-violet-ink">
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button type="button" aria-label="Close" title="Close" onClick={() => close(false, true)} className="buddy-icon-btn chat-icon-btn outline-none focus-visible:ring-2 focus-visible:ring-violet-ink">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {menu ? (
              <div ref={menuRef} id={menuId} role="group" aria-label="Recent chats" onKeyDown={onMenuKey} className="buddy-menu">
                {recent.length === 0 ? <p className="px-2.5 py-2 text-sm text-ink-muted">No saved chats yet. This one is saved when you send the first message.</p> : (
                  <ul className="space-y-0.5">
                    {recent.map((c) => {
                      const on = c.id === chat.activeId;
                      return (
                        <li key={c.id}>
                          <button type="button" aria-current={on ? 'true' : undefined} onClick={() => pick(c.id)} className="buddy-menu-row outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-ink">
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-bold text-ink">{c.title}</span>
                              <span className="block truncate text-xs text-ink-muted">{formatAge(c.updatedAt, now)}</span>
                            </span>
                            {on ? <Check className="h-4 w-4 flex-none text-violet-ink" strokeWidth={2.5} aria-hidden="true" /> : null}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <div className="mt-1 border-t border-line pt-1">
                  <button type="button" onClick={() => { setMenu(false); onExpand(); }} className="buddy-menu-row text-sm font-bold text-violet-ink outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-ink">
                    All chats
                  </button>
                </div>
              </div>
            ) : null}
          </div>
          <div className="flex min-h-0 flex-1 flex-col px-3 pt-3">
            <ChatThread
              className="flex-1"
              turns={turns}
              live={showLive ? { text: chat.pendingText as string, events: chat.liveEvents, startedAt: runStart.current } : null}
              connection={chat.connection}
              onReview={(id) => { close(false, false); onReview(id); }}
              {...(onOpenJob === undefined ? {} : { onOpenJob })}
              empty={chat.ready
                ? <ChatSuggestions compact onPick={(text) => { void chat.send(text); }} />
                : <ChatUnavailable compact chat={chat} onOpenSettings={() => { close(false, false); onOpenSettings(); }} />}
            />
          </div>
          {chat.error === null ? null : <ChatErrorNote className="mx-3 mt-2" error={chat.error} onOpenSettings={() => { close(false, false); onOpenSettings(); }} onDismiss={chat.dismissError} />}
          <ChatComposer
            className="m-2.5"
            ready={chat.ready}
            running={chat.running}
            model={model}
            onSend={(text) => { void chat.send(text); }}
            onStop={chat.cancel}
            onOpenSettings={() => { close(false, false); onOpenSettings(); }}
            placeholder="Ask anything"
            disabledReason={chat.connection === null ? composerDisabledReason(null) : 'Connect chat in Settings to start'}
            showDraftOnly={false}
          />
        </div>
      ) : null}
    </>
  );
}
