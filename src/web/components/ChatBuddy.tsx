import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ChevronDown, Maximize2, Plus, X } from 'lucide-react';
import { ChatComposer, ChatErrorNote, ChatSuggestions, ChatThread, ChatUnavailable, composerDisabledReason, lastRunOf, RunInfo } from '@/components/ChatThread';
import { ChatList } from '@/components/ChatList';
import { BrandTile } from '@/components/BrandTile';
import { CENSORED_NAME, useBrand } from '@/lib/brand';
import DraftReview from '@/components/DraftReview';
import { chatTitleOf, finishOf, modelLabel, useChat, type DraftView } from '@/lib/chat';
import { isTypingTarget } from '@/lib/outreach';
import type { Tab } from '@/lib/tabs';

/**
 * The corner buddy: the header's brand tile, fixed bottom-right on every tab but Chat, and the small chat that opens
 * from it. Its mood says what chat is doing: ready, working (the tile breathes and the spark turns while a run streams)
 * and no key (faded and grey). A small dot means an answer finished while you were not looking at it. The popover grows out of the buddy's corner; opened from
 * the keyboard (the / key) it appears at once, since motion would only delay the answer. All chat state lives in the
 * provider, so closing the popover or changing tabs never stops a run. The header names the open chat; its title opens a
 * short list of recent chats to switch to, and the plus starts a new one.
 */

export type BuddyMood = 'ready' | 'working' | 'nokey';

const CLOSE_MS = 140;
/** How many recent chats the header list offers; the rest are a click away in the Chat tab. */
const RECENT = 6;
type Phase = 'closed' | 'entering' | 'open' | 'leaving';

/** The buddy's name, plus "new reply" while a finished answer waits unread (the dot says the same, visually). */
export function buddyLabel(newReply: boolean, brand: string = CENSORED_NAME): string {
  return newReply ? `Ask ${brand}, new reply` : `Ask ${brand}`;
}

export interface ChatBuddyProps {
  /** The open tab; leaving Settings re-reads the connection, since the key or model may have changed there. */
  tab: Tab;
  onExpand: () => void;
  onOpenSettings: () => void;
  /** Refetch the summary after a draft was sent from here. */
  onSent?: () => void;
  onOpenJob?: (jobId: string) => void;
}

export default function ChatBuddy({ tab, onExpand, onOpenSettings, onSent, onOpenJob }: ChatBuddyProps) {
  const brand = useBrand();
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
  // A draft sent from here is reviewed in place. The host sits outside the popover so closing the chat does not drop the send.
  const [reviewDraft, setReviewDraft] = useState<DraftView | null>(null);

  const offline = chat.connection === null ? chat.connectionError !== null : !chat.ready;
  const mood: BuddyMood = chat.running ? 'working' : offline ? 'nokey' : 'ready';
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
    const target = root.querySelector<HTMLElement>('textarea:not(:disabled)') ?? root.querySelector<HTMLElement>('[role="log"] button') ?? root;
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
      else popRef.current?.querySelector<HTMLElement>('textarea:not(:disabled)')?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, open, close]);

  const focusComposer = (): void => {
    // After the click that switched chats has settled, so the composer is the one that ends up focused.
    window.requestAnimationFrame(() => popRef.current?.querySelector<HTMLElement>('textarea:not(:disabled)')?.focus({ preventScroll: true }));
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
  // A dot only for an answer that finished (or failed) while you were not looking at its chat; never a count, never while
  // a run streams (the working mood says that). Opening the popover on that chat clears it.
  const { markSeen, unreadReplyChatId } = chat;
  const seeing = expanded && unreadReplyChatId !== null && unreadReplyChatId === chat.activeId;
  useEffect(() => { if (seeing) markSeen(); }, [seeing, markSeen]);
  const newReply = unreadReplyChatId !== null && !chat.running && !seeing;
  const title = chatTitleOf(chat);
  const last = lastRunOf(turns);

  return (
    <>
      <div className="buddy-dock" data-chat-buddy>
        <button
          ref={buddyRef}
          type="button"
          className="buddy outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
          data-mood={mood}
          aria-label={buddyLabel(newReply, brand)}
          aria-haspopup="dialog"
          aria-expanded={expanded}
          aria-controls={visible ? popId : undefined}
          aria-keyshortcuts="/"
          onClick={() => (expanded ? close(false, false) : open(false))}
        >
          <span className="buddy-face"><BrandTile className="buddy-svg" /></span>
          {newReply ? <span data-buddy-dot aria-hidden="true" className="buddy-dot" /> : null}
        </button>
      </div>
      {visible ? (
        <div
          ref={popRef}
          id={popId}
          role="dialog"
          aria-label={`Ask ${brand}`}
          data-chat-popover
          data-open={phase === 'open'}
          data-instant={instant}
          tabIndex={-1}
          onKeyDown={onPopKey}
          className="buddy-pop outline-none"
        >
          <div className="buddy-head">
            <span className="buddy-mini" data-mood={mood}><span className="buddy-face"><BrandTile className="buddy-svg" /></span></span>
            <div className="min-w-0 flex-1">
              <button
                ref={menuButtonRef}
                type="button"
                aria-expanded={menu}
                aria-controls={menu ? menuId : undefined}
                aria-label={`Chat: ${title}. Switch chats`}
                onClick={() => setMenu((v) => !v)}
                className="buddy-switch outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span data-chat-title className="min-w-0 truncate">{title}</span>
                <ChevronDown className="buddy-switch-chev h-3.5 w-3.5 flex-none" aria-hidden="true" />
              </button>
              <small className="block truncate pl-1.5 text-xs text-ink-muted">{chat.ready ? `${modelLabel(model)} · draft only` : 'Not connected'}</small>
            </div>
            <div className="flex flex-none gap-1">
              <button type="button" aria-label="New chat" title="New chat" onClick={() => pick(null)} className="buddy-icon-btn chat-icon-btn outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Plus className="h-4 w-4" aria-hidden="true" />
              </button>
              <button type="button" aria-label="Open full chat" title="Open full chat" onClick={onExpand} className="buddy-icon-btn chat-icon-btn outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button type="button" aria-label="Close" title="Close" onClick={() => close(false, true)} className="buddy-icon-btn chat-icon-btn outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {menu ? (
              <div ref={menuRef} id={menuId} role="group" aria-label="Recent chats" onKeyDown={onMenuKey} className="buddy-menu">
                {/* The same list as the Chat tab's, cut to the most recent few: same groups, same rows. */}
                <ChatList chats={chat.chats} activeId={chat.activeId} onSelect={pick} limit={RECENT} emptyText="No saved chats yet. This one is saved when you send the first message." />
                <div className="mt-1 border-t border-line pt-1">
                  <button type="button" onClick={() => { setMenu(false); onExpand(); }} className="chat-list-row chat-list-pick text-sm font-bold text-accent-foreground">
                    All chats
                  </button>
                </div>
              </div>
            ) : null}
          </div>
          <div className="flex min-h-0 flex-1 flex-col">
            <ChatThread
              compact
              className="flex-1"
              turns={turns}
              live={showLive ? { text: chat.pendingText as string, events: chat.liveEvents, startedAt: runStart.current } : null}
              connection={chat.connection}
              showDrafts
              onReview={(draft) => setReviewDraft(draft)}
              {...(onOpenJob === undefined ? {} : { onOpenJob })}
              empty={chat.ready
                ? <ChatSuggestions compact onPick={(text) => { void chat.send(text); }} />
                : <ChatUnavailable compact chat={chat} onOpenSettings={() => { close(false, false); onOpenSettings(); }} />}
            />
          </div>
          {chat.error === null ? null : <ChatErrorNote className="mx-3 mb-2" error={chat.error} onOpenSettings={() => { close(false, false); onOpenSettings(); }} onDismiss={chat.dismissError} />}
          <ChatComposer
            className="m-2.5 mt-0"
            ready={chat.ready}
            running={chat.running}
            model={model}
            onSend={(text) => { void chat.send(text); }}
            onStop={chat.cancel}
            onOpenSettings={() => { close(false, false); onOpenSettings(); }}
            placeholder="Ask anything"
            disabledReason={chat.connection === null ? composerDisabledReason(null) : 'Connect chat in Settings to start'}
            showDraftOnly={false}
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
          />
        </div>
      ) : null}
      {reviewDraft === null ? null : (
        <DraftReview
          key={reviewDraft.key}
          draft={reviewDraft}
          onClose={() => setReviewDraft(null)}
          onSent={() => onSent?.()}
        />
      )}
    </>
  );
}
