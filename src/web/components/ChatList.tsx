import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { motion } from 'motion/react';
import { Pencil, Trash2 } from 'lucide-react';
import { groupByRecency, type ChatSummary } from '@/lib/chat';
import { formatAge } from '@/lib/format';
import { cn } from '@/lib/utils';
import { InlineMarkdown } from '@/components/InlineMarkdown';

/**
 * The list of saved chats, one design for both places it appears: the Chat tab's side list (with rename and delete) and
 * the buddy's recent-chats menu (a short list, no row actions). Grouped Today, Yesterday, Previous 7 days, Older; the open
 * chat carries aria-current and the accent wash. Each row is the title over a quiet line: the last answer's opening, or
 * how long ago it was used.
 */

export interface ChatListProps {
  chats: readonly ChatSummary[];
  activeId: string | null;
  onSelect: (id: string) => void;
  /** Rename and delete on each row (the Chat tab). Absent in the buddy's menu. */
  onRename?: (id: string, title: string) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
  /** At most this many rows (the buddy's menu); the rest are in the Chat tab. */
  limit?: number;
  /** What to say when there is nothing to list. */
  emptyText: string;
  /** Shared layout id for a selection surface that travels between rows. */
  selectionLayoutId?: string;
}

export function subline(chat: ChatSummary, now: Date): string {
  if (chat.unreadable) return 'This chat file could not be read.';
  return chat.preview === '' ? formatAge(chat.updatedAt, now) : chat.preview;
}

export function ChatList({ chats, activeId, onSelect, onRename, onDelete, limit, emptyText, selectionLayoutId }: ChatListProps) {
  const now = new Date();
  const shown = limit === undefined ? chats : chats.filter((c) => c.unreadable !== true).slice(0, limit);
  const groups = groupByRecency(shown, now);
  if (groups.length === 0) return <p className="px-2.5 py-2 text-sm text-ink-muted">{emptyText}</p>;
  return (
    <div data-chat-list className="space-y-3">
      {groups.map((group) => (
        <div key={group.label} role="group" aria-label={group.label}>
          <h3 className="chat-list-head">{group.label}</h3>
          <ul className="space-y-px">
            {group.chats.map((item) => (
              <ChatRow
                key={item.id}
                chat={item}
                on={item.id === activeId}
                now={now}
                onSelect={onSelect}
                {...(selectionLayoutId === undefined ? {} : { selectionLayoutId })}
                {...(onRename === undefined ? {} : { onRename })}
                {...(onDelete === undefined ? {} : { onDelete })}
              />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function ChatRow({ chat, on, now, onSelect, onRename, onDelete, selectionLayoutId }: {
  chat: ChatSummary; on: boolean; now: Date; onSelect: (id: string) => void;
  onRename?: (id: string, title: string) => Promise<void>; onDelete?: (id: string) => Promise<void>;
  selectionLayoutId?: string;
}) {
  const [mode, setMode] = useState<'idle' | 'rename' | 'confirm'>('idle');
  const [draft, setDraft] = useState(chat.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const row = useRef<HTMLLIElement>(null);
  const pick = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  /** The rename ended (saved, saving or cancelled): a later blur from the input unmounting must not save again. */
  const settled = useRef(false);
  /** Leaving rename or the confirm from the keyboard or a button puts focus back on the row; a blur elsewhere does not. */
  const refocus = useRef(false);
  const actions = onRename !== undefined || onDelete !== undefined;
  useEffect(() => {
    if (mode === 'rename') { input.current?.focus(); input.current?.select(); }
    if (mode === 'confirm') confirmButton.current?.focus();
    if (mode === 'idle' && refocus.current) { refocus.current = false; pick.current?.focus(); }
  }, [mode]);

  const startRename = (): void => { settled.current = false; setDraft(chat.title); setError(null); setMode('rename'); };
  const saveName = async (back: boolean): Promise<void> => {
    if (settled.current) return;
    settled.current = true;
    const title = draft.trim();
    if (title === '' || title === chat.title || onRename === undefined) { refocus.current = back; setMode('idle'); return; }
    setBusy(true);
    setError(null);
    try {
      await onRename(chat.id, title);
      refocus.current = back;
      setMode('idle');
    } catch (err) {
      // Refused: stay in the field so the name can be fixed or the rename cancelled.
      settled.current = false;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const cancelRename = (): void => {
    settled.current = true;
    refocus.current = true;
    setDraft(chat.title);
    setError(null);
    setMode('idle');
  };
  const confirmDelete = async (): Promise<void> => {
    if (onDelete === undefined) return;
    // Where focus goes once this row is gone: the row that takes its place, else the one before it.
    const list = row.current?.closest('[data-chat-list]') ?? null;
    const at = list === null || row.current === null ? -1 : [...list.querySelectorAll('li')].indexOf(row.current);
    setBusy(true);
    setError(null);
    try {
      await onDelete(chat.id);
      window.setTimeout(() => {
        const picks = list === null ? [] : [...list.querySelectorAll<HTMLButtonElement>('.chat-list-pick')];
        const next = picks[at] ?? picks[at - 1];
        if (next !== undefined && next.isConnected) next.focus();
      }, 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };
  const onRenameKey = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') { event.preventDefault(); void saveName(true); }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelRename(); }
  };

  if (mode === 'rename') {
    return (
      <li ref={row} className="chat-list-row" data-editing>
        <label className="sr-only" htmlFor={`rename-${chat.id}`}>Chat name</label>
        <input
          id={`rename-${chat.id}`}
          ref={input}
          value={draft}
          maxLength={120}
          disabled={busy}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onRenameKey}
          onBlur={() => { void saveName(false); }}
          className="h-8 w-full rounded-lg bg-surface px-2 text-sm font-semibold text-ink outline-none ring-1 ring-ring"
        />
        {error === null ? null : <p role="alert" className="mt-1 px-0.5 text-xs text-coral-ink">{error}</p>}
      </li>
    );
  }
  if (mode === 'confirm') {
    return (
      <li ref={row} className="chat-list-row" data-confirm onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); refocus.current = true; setMode('idle'); setError(null); } }}>
        <p className="truncate text-sm font-semibold text-ink">{`Delete “${chat.title}”?`}</p>
        <p className="text-xs text-ink-muted">Its messages and traces go. The change log keeps its entries.</p>
        <div className="mt-2 flex gap-1.5">
          <button ref={confirmButton} type="button" disabled={busy} onClick={() => { void confirmDelete(); }} className="inline-flex h-8 items-center rounded-[0.625rem] bg-coral-ink px-3 text-[13px] font-bold text-canvas outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">Delete</button>
          <button type="button" disabled={busy} onClick={() => { refocus.current = true; setMode('idle'); setError(null); }} className="chat-soft inline-flex h-8 items-center rounded-[0.625rem] bg-surface-2 px-3 text-[13px] font-bold text-ink outline-none focus-visible:ring-2 focus-visible:ring-ring">Cancel</button>
        </div>
        {error === null ? null : <p role="alert" className="mt-1.5 text-xs text-coral-ink">{error}</p>}
      </li>
    );
  }
  return (
    <li ref={row} className={cn('chat-list-item group relative', actions && 'has-actions')}>
      <button
        ref={pick}
        type="button"
        disabled={chat.unreadable === true}
        aria-current={on ? 'true' : undefined}
        data-animated-selection={selectionLayoutId === undefined ? undefined : 'true'}
        onClick={() => onSelect(chat.id)}
        className={cn('chat-list-row chat-list-pick', selectionLayoutId !== undefined && 'relative isolate')}
      >
        {on && selectionLayoutId !== undefined ? (
          <motion.span
            aria-hidden="true"
            layoutId={selectionLayoutId}
            data-chat-selection={selectionLayoutId}
            transition={{ type: 'spring', bounce: 0, duration: 0.32 }}
            className="pointer-events-none absolute inset-0 rounded-xl bg-accent-soft"
          />
        ) : null}
        <span className={cn('relative z-10 block truncate text-sm font-semibold', chat.unreadable ? 'text-ink-muted' : 'text-ink')}>{chat.title}</span>
        <span className="relative z-10 block truncate text-[13px] text-ink-muted">
          {chat.unreadable || chat.preview === '' ? subline(chat, now) : <InlineMarkdown text={chat.preview} />}
        </span>
      </button>
      {!actions || chat.unreadable ? null : (
        <span className="chat-row-actions">
          {onRename === undefined ? null : (
            <button type="button" aria-label={`Rename ${chat.title}`} title="Rename" onClick={startRename} className="chat-row-action">
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
          {onDelete === undefined ? null : (
            <button type="button" aria-label={`Delete ${chat.title}`} title="Delete" onClick={() => setMode('confirm')} className="chat-row-action">
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </span>
      )}
    </li>
  );
}
