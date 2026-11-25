import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/Segmented';
import { ChatComposer, ChatErrorNote, ChatSuggestions, ChatThread, ChatUnavailable, composerDisabledReason } from '@/components/ChatThread';
import {
  chatTitleOf, downloadFile, finishOf, formatMs, groupByDay, modelSteps, runSteps, toolLabel, useChat,
  type AgentEvent, type ChatChangeEntry, type ChatRunSummary, type ChatSummary,
} from '@/lib/chat';
import { errorMessageFrom } from '@/lib/api';
import { formatAge, formatTokens, formatUsd } from '@/lib/format';
import { authHeaders } from '@/lib/token';
import { cn } from '@/lib/utils';
import type { ChatChangesPayload } from '../../shared/api-contract';

export interface ChatProps {
  onOpenSettings: () => void;
  /** Opens the Outreach review, on this person when known. */
  onReview: (personId: string | null) => void;
  onOpenJob?: (jobId: string) => void;
}

/** The tokens bar has no hard limit to measure against, so it fills against a generous single-run reference. */
const TOKEN_REFERENCE = 100_000;

/** The Chat tab: history on the left, the conversation in the middle, the run's details on the right. */
export default function Chat({ onOpenSettings, onReview, onOpenJob }: ChatProps) {
  const chat = useChat();
  const [view, setView] = useState<'chat' | 'changes'>('chat');
  const [details, setDetails] = useState(true);
  const runStart = useRef<number>(Date.now());

  // Settings may have changed the key or model since the tab was last open.
  const { reload } = chat;
  useEffect(() => { reload(); }, [reload]);

  const showLive = chat.pendingText !== null && chat.runChatId === chat.activeId;
  const liveKey = chat.pendingText;
  useEffect(() => { if (liveKey !== null) runStart.current = Date.now(); }, [liveKey]);
  const turns = chat.active?.turns ?? [];

  const empty = <ChatUnavailable chat={chat} onOpenSettings={onOpenSettings} />;

  return (
    <section className="space-y-3">
      <div className="surface-card flex flex-wrap items-center gap-x-5 gap-y-3 rounded-2xl bg-surface px-4 py-3 text-sm text-ink-muted sm:gap-x-6 sm:py-2.5">
        <span><b className="text-xl font-extrabold tabular-nums text-ink">{chat.chats.length}</b> {chat.chats.length === 1 ? 'chat' : 'chats'}</span>
        <span><b className={cn('text-xl font-extrabold tabular-nums', chat.draftsWaiting === 0 ? 'text-ink-muted' : 'text-ink')}>{chat.draftsWaiting}</b> {chat.draftsWaiting === 1 ? 'draft waiting' : 'drafts waiting'}</span>
        <span className="flex flex-wrap items-center gap-2 sm:ml-auto">
          <Segmented label="Chat view" value={view} options={[['chat', 'Chat'], ['changes', 'Changes']]} onChange={setView} />
          {view === 'chat' ? (
            <Button type="button" variant="soft" aria-pressed={details} onClick={() => setDetails((v) => !v)} className="max-lg:hidden">Run details</Button>
          ) : null}
          <Button type="button" variant="cta" onClick={() => { setView('chat'); void chat.newChat(); }}><Plus aria-hidden="true" />New chat</Button>
        </span>
      </div>

      {view === 'changes' ? <ChangesView chats={chat.chats} /> : (
        <div className={cn('grid items-start gap-3 md:grid-cols-[13rem_minmax(0,1fr)]', details ? 'lg:grid-cols-[15rem_minmax(0,1fr)_15.5rem]' : 'lg:grid-cols-[15rem_minmax(0,1fr)]')}>
          <History chats={chat.chats} activeId={chat.activeId} onSelect={chat.select} onNew={() => { void chat.newChat(); }} />
          <section aria-labelledby="chat-open-title" className="surface-card flex h-[clamp(26rem,calc(100dvh-15rem),46rem)] min-w-0 flex-col rounded-2xl bg-surface p-3 sm:p-4">
            <header className="-mx-3 -mt-3 mb-3 flex min-w-0 items-baseline gap-3 px-4 py-3 shadow-[inset_0_-1px_0_var(--jh-line)] sm:-mx-4 sm:-mt-4 sm:px-5">
              <h2 id="chat-open-title" data-chat-title className="min-w-0 truncate text-base font-extrabold text-ink">{chatTitleOf(chat)}</h2>
              <small className="ml-auto flex-none text-xs text-ink-muted">{openMeta(chat.activeId, chat.chats)}</small>
            </header>
            <ChatThread
              className="flex-1"
              turns={turns}
              live={showLive ? { text: chat.pendingText as string, events: chat.liveEvents, startedAt: runStart.current } : null}
              connection={chat.connection}
              onReview={onReview}
              {...(onOpenJob === undefined ? {} : { onOpenJob })}
              empty={chat.ready ? <ChatSuggestions onPick={(text) => { void chat.send(text); }} /> : empty}
            />
            {chat.error === null ? null : <ChatErrorNote error={chat.error} onOpenSettings={onOpenSettings} onDismiss={chat.dismissError} />}
            <ChatComposer
              className="mt-3"
              ready={chat.ready}
              running={chat.running}
              model={chat.connection?.model ?? null}
              onSend={(text) => { void chat.send(text); }}
              onStop={chat.cancel}
              onOpenSettings={onOpenSettings}
              disabledReason={composerDisabledReason(chat.connection)}
            />
          </section>
          {details ? (
            <RunDetails
              className="md:col-span-2 lg:col-span-1"
              chatId={chat.activeId}
              events={showLive ? chat.liveEvents : lastRun(turns)?.events ?? []}
              summary={showLive ? finishOf(chat.liveEvents) : lastRun(turns)?.run ?? null}
              live={showLive}
              maxSteps={chat.connection?.maxSteps ?? null}
              maxSpendUsd={chat.connection?.maxSpendUsd ?? null}
              changes={chat.changes}
            />
          ) : null}
        </div>
      )}
    </section>
  );
}

function lastRun(turns: readonly { role: string; events: AgentEvent[]; run?: ChatRunSummary }[]): { events: AgentEvent[]; run: ChatRunSummary | null } | null {
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i]!;
    if (turn.role === 'assistant') return { events: turn.events, run: turn.run ?? finishOf(turn.events) };
  }
  return null;
}

/** Under the open chat's title: when it was last used, or that it is not saved until the first message. */
function openMeta(activeId: string | null, chats: readonly ChatSummary[]): string {
  if (activeId === null) return 'Saved when you send the first message';
  const item = chats.find((c) => c.id === activeId);
  return item === undefined ? '' : `Updated ${formatAge(item.updatedAt, new Date())}`;
}

const HISTORY_ROW = 'flex w-full flex-col items-start gap-0.5 rounded-[0.85rem] px-2.5 py-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-violet-ink disabled:cursor-not-allowed';
const HISTORY_ON = 'bg-violet-soft shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--jh-violet)_35%,transparent)]';

function History({ chats, activeId, onSelect, onNew }: { chats: readonly ChatSummary[]; activeId: string | null; onSelect: (id: string) => void; onNew: () => void }) {
  const groups = groupByDay(chats, new Date());
  return (
    <aside aria-label="Chats" className="surface-card min-w-0 rounded-2xl bg-surface p-2 max-md:max-h-56 max-md:overflow-y-auto md:max-h-[46rem] md:overflow-y-auto">
      {/* The unsaved new chat has a row of its own while it is open, so the list always marks where you are. */}
      {activeId === null ? (
        <button type="button" aria-current="true" onClick={onNew} className={cn(HISTORY_ROW, HISTORY_ON, 'mb-1')}>
          <span className="font-bold text-ink">New chat</span>
          <span className="text-[13px] text-ink-muted">Not saved yet</span>
        </button>
      ) : null}
      {groups.length === 0 ? <p className="px-2.5 py-2 text-sm text-ink-muted">Your conversations show up here.</p> : null}
      {groups.map((group, gi) => (
        <div key={group.label} role="group" aria-label={group.label}>
          <h2 className={cn('px-2.5 pb-1 text-xs font-bold text-ink-muted', gi === 0 && activeId !== null ? 'pt-1.5' : 'pt-3')}>{group.label}</h2>
          {group.chats.map((item) => {
            const on = item.id === activeId;
            return (
              <button
                key={item.id}
                type="button"
                disabled={item.unreadable === true}
                aria-current={on ? 'true' : undefined}
                onClick={() => onSelect(item.id)}
                className={cn(HISTORY_ROW, on ? HISTORY_ON : 'chat-row')}
              >
                <span className={cn('max-w-full truncate font-bold', item.unreadable ? 'text-ink-muted' : 'text-ink')}>{item.title}</span>
                <span className="max-w-full truncate text-[13px] text-ink-muted">{item.unreadable ? 'This chat file could not be read.' : item.preview === '' ? formatAge(item.updatedAt, new Date()) : item.preview}</span>
              </button>
            );
          })}
        </div>
      ))}
    </aside>
  );
}

function Bar({ label, value, fraction }: { label: string; value: string; fraction: number | null }) {
  const f = fraction === null ? 0 : Math.max(0, Math.min(1, fraction));
  return (
    <div>
      <div className="flex justify-between text-sm"><span className="text-ink-muted">{label}</span><b className="tabular-nums text-ink">{value}</b></div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
        <span className="chat-bar block h-full w-full origin-left rounded-full bg-violet" style={{ transform: `scaleX(${f})` }} />
      </div>
    </div>
  );
}

function RunDetails({ chatId, events, summary, live, maxSteps, maxSpendUsd, changes, className }: {
  chatId: string | null; events: readonly AgentEvent[]; summary: ChatRunSummary | null; live: boolean; maxSteps: number | null; maxSpendUsd: number | null;
  changes: readonly ChatChangeEntry[]; className?: string;
}) {
  const [note, setNote] = useState<string | null>(null);
  const steps = runSteps(events);
  const count = summary?.steps ?? modelSteps(events);
  const tokens = summary === null ? null : summary.promptTokens + summary.completionTokens;
  const runChanges = summary === null ? [] : changes.filter((c) => c.runId === summary.runId);
  const nothing = events.length === 0 && summary === null;
  const download = async (): Promise<void> => {
    if (chatId === null || summary === null) return;
    setNote(null);
    try {
      await downloadFile(`/api/chat/chats/${encodeURIComponent(chatId)}/runs/${encodeURIComponent(summary.runId)}/trace`, `${summary.runId}.jsonl`);
    } catch (err) {
      setNote(err instanceof Error ? err.message : String(err));
    }
  };
  return (
    <aside aria-label="Run details" className={cn('surface-card min-w-0 space-y-4 rounded-2xl bg-surface p-3 sm:p-4', className)}>
      <h2 className="text-base font-extrabold text-ink">
        {nothing ? 'Run details' : `${live ? 'This run' : 'Last run'} · ${count}${maxSteps === null ? '' : ` of ${maxSteps}`} ${count === 1 && maxSteps === null ? 'step' : 'steps'}`}
      </h2>
      {nothing ? <p className="text-sm text-ink-muted">No run yet. Ask something and its steps, spend and changes show here.</p> : (
        <>
          <div className="space-y-3">
            <Bar label="Steps" value={String(count)} fraction={maxSteps === null || maxSteps === 0 ? null : count / maxSteps} />
            <Bar label={summary?.spendEstimated ? 'Spend (estimate)' : 'Spend'} value={summary === null ? 'After the run' : formatUsd(summary.spendUsd)} fraction={summary === null || maxSpendUsd === null || maxSpendUsd === 0 ? null : summary.spendUsd / maxSpendUsd} />
            <Bar label="Tokens" value={tokens === null ? 'After the run' : formatTokens(tokens)} fraction={tokens === null ? null : tokens / TOKEN_REFERENCE} />
          </div>
          {steps.length === 0 ? null : (
            <div>
              <h3 className="text-base font-extrabold text-ink">Steps</h3>
              <ul className="mt-2 space-y-2 text-sm">
                {steps.map((step) => (
                  <li key={step.id} className="flex justify-between gap-3" title={step.reason ?? undefined}>
                    <span className={cn('min-w-0 truncate', step.ok === false ? 'font-semibold text-coral-ink' : 'text-ink')}>{step.ok === false ? `${step.label}, refused` : step.label}</span>
                    <span className="flex-none tabular-nums text-ink-muted">{step.ok === null ? 'running' : formatMs(step.ms)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div>
            <h3 className="text-base font-extrabold text-ink">Changes</h3>
            {runChanges.length === 0 ? <p className="mt-1.5 text-sm text-ink-muted">{live ? 'Changes show here when the run ends.' : 'This run changed nothing.'}</p> : (
              <ul className="mt-2 space-y-2 text-sm">
                {runChanges.map((c) => (
                  <li key={c.callId} className={c.outcome === 'ok' ? 'text-ink' : 'text-coral-ink'}>{c.summary ?? (c.outcome === 'refused' ? `${toolLabel(c.tool)}, refused` : toolLabel(c.tool))}</li>
                ))}
              </ul>
            )}
          </div>
          {summary === null || chatId === null ? null : (
            <Button type="button" variant="soft" onClick={() => { void download(); }}><Download aria-hidden="true" />Download trace</Button>
          )}
          {note === null ? null : <p role="status" className="text-xs text-coral-ink">{note}</p>}
        </>
      )}
    </aside>
  );
}

const OUTCOME: Record<string, { label: string; className: string }> = {
  ok: { label: 'Done', className: 'bg-mint-soft text-mint-ink' },
  refused: { label: 'Refused', className: 'bg-coral-soft text-coral-ink' },
  error: { label: 'Failed', className: 'bg-coral-soft text-coral-ink' },
};

/** The permanent change log: every draft and edit the chat made, and every call it was refused, newest first. */
function ChangesView({ chats }: { chats: readonly ChatSummary[] }) {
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
    <section aria-label="Changes" className="surface-card rounded-2xl bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="card-title text-lg font-extrabold leading-none tracking-tight text-ink">Changes made by chat</h2>
          <p className="mt-1.5 text-sm text-ink-muted">Every draft and edit chat made, and every call it was refused, newest first. Reads are not listed.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="chat-changes-filter">Show changes from</label>
          <select id="chat-changes-filter" value={chatId} onChange={(event) => setChatId(event.target.value)} className="h-9 max-w-[16rem] rounded-xl border border-line bg-surface-2 px-2.5 text-sm text-ink outline-none focus-visible:border-violet-ink">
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
