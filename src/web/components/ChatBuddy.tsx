import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Maximize2, X } from 'lucide-react';
import { ChatComposer, ChatErrorNote, ChatSuggestions, ChatThread, ChatUnavailable, composerDisabledReason } from '@/components/ChatThread';
import { modelLabel, useChat } from '@/lib/chat';
import { isTypingTarget } from '@/lib/outreach';
import type { Tab } from '@/lib/tabs';

/**
 * The corner buddy: the header's brand tile, fixed bottom-right on every tab but Chat, and the small chat that opens
 * from it. Its mood says what chat is doing: ready, working (the tile breathes and the spark turns while a run streams),
 * drafts waiting (a coral count) and no key (faded and grey). The popover grows out of the buddy's corner; opened from
 * the keyboard (the / key) it appears at once, since motion would only delay the answer. All chat state lives in the
 * provider, so closing the popover or changing tabs never stops a run.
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
  const titleId = useId();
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
  useEffect(() => {
    if (!visible) return;
    const root = popRef.current;
    if (root === null) return;
    const target = root.querySelector<HTMLElement>('input:not(:disabled)') ?? root.querySelector<HTMLElement>('[role="log"] button') ?? root;
    target.focus({ preventScroll: true });
  }, [visible, chat.ready]);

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

  const onPopKey = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close(true, true);
  };

  const showLive = chat.pendingText !== null && chat.runChatId === chat.activeId;
  const liveKey = chat.pendingText;
  useEffect(() => { if (liveKey !== null) runStart.current = Date.now(); }, [liveKey]);
  const turns = chat.active?.turns ?? [];
  const model = chat.connection?.model ?? null;
  const drafts = chat.draftsWaiting;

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
          aria-labelledby={titleId}
          data-chat-popover
          data-open={phase === 'open'}
          data-instant={instant}
          tabIndex={-1}
          onKeyDown={onPopKey}
          className="buddy-pop outline-none"
        >
          <div className="flex items-center gap-2.5 px-3.5 py-3 shadow-[inset_0_-1px_0_var(--jh-line)]">
            <span className="buddy-mini" data-mood={mood}><span className="buddy-face"><BrandTile /></span></span>
            <div className="min-w-0 leading-tight">
              <h2 id={titleId} className="block text-base font-extrabold text-ink">Ask J*b Hunt</h2>
              <small className="block truncate text-xs text-ink-muted">{chat.ready ? `${modelLabel(model)} · draft only` : 'Not connected'}</small>
            </div>
            <div className="ml-auto flex gap-1.5">
              <button type="button" aria-label="Open full chat" onClick={onExpand} className="buddy-icon-btn chat-icon-btn outline-none focus-visible:ring-2 focus-visible:ring-violet-ink">
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button type="button" aria-label="Close" onClick={() => close(false, true)} className="buddy-icon-btn chat-icon-btn outline-none focus-visible:ring-2 focus-visible:ring-violet-ink">
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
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
