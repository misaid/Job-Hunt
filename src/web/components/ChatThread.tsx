import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowUp, Ban, Check, ChevronDown, ChevronLeft, ChevronRight, KeyRound, Settings as SettingsIcon, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FitPill } from '@/components/JobCard';
import { PixelLoader } from '@/components/PixelLoader';
import {
  draftsFrom, finishOf, formatMs, jobsFrom, modelLabel, modelSteps, runSteps, stopNote,
  type AgentEvent, type ChatConnectionPayload, type ChatState, type ChatTurn, type DraftView, type JobView, type RunStep,
} from '@/lib/chat';
import { formatAge } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The pieces of a chat conversation, shared by the Chat tab and the corner buddy: the bubbles (the same ones Outreach
 * uses), the step trace with its tool chips, job rows with the board's Fit pill, draft cards, and the composer.
 */

const PILL = 'inline-flex min-h-6 max-w-full items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold leading-4 tabular-nums';
const CHIP_TONE = { mint: 'bg-mint-soft text-mint-ink', coral: 'bg-coral-soft text-coral-ink', mute: 'bg-surface-2 text-ink-muted' } as const;
const BUBBLE = 'max-w-[85%] rounded-2xl px-3 py-2 text-sm';

/** One tool call: mint when done, coral when refused or failed, quiet while it runs. */
function ToolChip({ step }: { step: RunStep }) {
  const tone = step.ok === null ? 'mute' : step.ok ? 'mint' : 'coral';
  return (
    <li data-tone={tone} title={step.reason ?? undefined} className={cn(PILL, CHIP_TONE[tone])}>
      {step.ok === null ? <PixelLoader size="xs" /> : step.ok ? <Check className="h-3 w-3" strokeWidth={2.5} aria-hidden="true" /> : <Ban className="h-3 w-3" strokeWidth={2.5} aria-hidden="true" />}
      <span className="truncate">{step.ok === false ? `${step.label}, refused` : step.label}</span>
    </li>
  );
}

export function ToolChips({ steps }: { steps: readonly RunStep[] }) {
  if (steps.length === 0) return null;
  return <ul className="flex flex-wrap gap-1.5 pt-2">{steps.map((step) => <ToolChip key={step.id} step={step} />)}</ul>;
}

function seconds(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
}

/** A finished run's trace: one line ("Worked through 3 steps · 9.1s") that opens onto the tool chips. */
export function StepTrace({ events, durationMs, defaultOpen = false }: { events: readonly AgentEvent[]; durationMs: number | null; defaultOpen?: boolean }) {
  const steps = runSteps(events);
  const count = modelSteps(events);
  if (steps.length === 0 && count <= 1) return null;
  return (
    <details className="chat-trace text-[13px] text-ink-muted" open={defaultOpen}>
      <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-md font-semibold outline-none focus-visible:ring-2 focus-visible:ring-violet-ink [&::-webkit-details-marker]:hidden">
        <ChevronRight className="chat-chev h-3.5 w-3.5" aria-hidden="true" />
        <span>{`Worked through ${count} ${count === 1 ? 'step' : 'steps'}`}</span>
        {durationMs === null ? null : <span className="ml-auto font-medium tabular-nums">{seconds(durationMs)}</span>}
      </summary>
      <ToolChips steps={steps} />
    </details>
  );
}

function liveStepText(events: readonly AgentEvent[]): string {
  const step = modelSteps(events);
  return step === 0 ? 'Thinking' : `Working · step ${step}`;
}

/**
 * The run in progress: a loader, the step it is on, the time so far, and the tool chips as they land. It is visual only:
 * the thread holds the log busy during a run and speaks the step through its own status line (see ChatThread), so a
 * screen reader hears each step once, not a ticking clock or every chip.
 */
export function LiveTrace({ events, startedAt }: { events: readonly AgentEvent[]; startedAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  return (
    <div data-testid="live-trace" className="text-[13px] text-ink-muted">
      <div className="flex items-center gap-2 font-semibold">
        <PixelLoader size="xs" />
        <span>{liveStepText(events)}</span>
        <span data-testid="live-elapsed" aria-hidden="true" className="ml-auto font-medium tabular-nums">{`${Math.max(0, Math.round((now - startedAt) / 1000))}s`}</span>
      </div>
      <ToolChips steps={runSteps(events)} />
    </div>
  );
}

function initials(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  return words.length === 0 ? '?' : words.slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join('');
}

const MAX_JOB_ROWS = 5;

/** Jobs the run looked at, as compact rows with the board's Fit pill. A row with an id opens the job panel. */
export function JobRows({ jobs, onOpenJob }: { jobs: readonly JobView[]; onOpenJob?: (id: string) => void }) {
  if (jobs.length === 0) return null;
  const shown = jobs.slice(0, MAX_JOB_ROWS);
  return (
    <div className="flex flex-col gap-1.5">
      {shown.map((job) => {
        const body = (
          <>
            <span aria-hidden="true" className="inline-flex h-7 w-7 flex-none items-center justify-center rounded-[0.6rem] bg-surface-2 text-[11px] font-bold text-ink-muted ring-1 ring-line">{initials(job.company)}</span>
            <span className="min-w-0 text-left">
              <span className="block truncate text-sm font-bold text-ink">{job.title}</span>
              <span className="block truncate text-xs text-ink-muted">{job.location === '' ? job.company : `${job.company} · ${job.location}`}</span>
            </span>
            <span className="ml-auto flex-none"><FitPill fit={job.fit} /></span>
          </>
        );
        const row = 'flex w-full items-center gap-2.5 rounded-xl bg-surface px-2.5 py-2 ring-1 ring-line';
        return job.id !== null && onOpenJob !== undefined ? (
          <button key={job.key} type="button" onClick={() => onOpenJob(job.id as string)} aria-label={`Open ${job.title} at ${job.company}`} className={cn(row, 'outline-none focus-visible:ring-2 focus-visible:ring-violet-ink chat-row')}>{body}</button>
        ) : (
          <div key={job.key} className={row}>{body}</div>
        );
      })}
      {jobs.length > MAX_JOB_ROWS ? <p className="px-1 text-xs text-ink-muted">{`And ${jobs.length - MAX_JOB_ROWS} more`}</p> : null}
    </div>
  );
}

/** The drafts a run saved, one at a time with a pager. Nothing here sends: Review and send opens the Outreach review. */
export function DraftCards({ drafts, onReview }: { drafts: readonly DraftView[]; onReview: (personId: string | null) => void }) {
  const [index, setIndex] = useState(0);
  if (drafts.length === 0) return null;
  const at = Math.min(index, drafts.length - 1);
  const draft = drafts[at]!;
  return (
    <div data-draft-card className="rounded-2xl bg-surface p-3 ring-1 ring-line">
      <div className="flex items-center justify-between gap-2">
        <small className="inline-flex items-center gap-1.5 text-xs font-bold text-ink">
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-sun-ink" />
          Draft · not sent
        </small>
        {drafts.length > 1 ? (
          <span className="inline-flex items-center gap-1 text-xs tabular-nums text-ink-muted">
            <button type="button" aria-label="Previous draft" disabled={at === 0} onClick={() => setIndex(at - 1)} className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted outline-none focus-visible:ring-2 focus-visible:ring-violet-ink disabled:opacity-40 chat-icon-btn">
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            {`${at + 1} of ${drafts.length}`}
            <button type="button" aria-label="Next draft" disabled={at === drafts.length - 1} onClick={() => setIndex(at + 1)} className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted outline-none focus-visible:ring-2 focus-visible:ring-violet-ink disabled:opacity-40 chat-icon-btn">
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </span>
        ) : null}
      </div>
      <p className="mt-2 text-sm text-ink">
        <b>{draft.name}</b>{draft.followUp ? <span className="text-ink-muted"> · follow-up</span> : null}
        <span className="mt-0.5 line-clamp-4 block whitespace-pre-wrap text-ink-muted">{draft.text}</span>
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button type="button" variant="cta" onClick={() => onReview(draft.personId)}>Review and send</Button>
      </div>
      <p className="mt-2 text-xs text-ink-muted">{`Nothing sends until you confirm ${draft.name} in the review.`}</p>
    </div>
  );
}

function UserBubble({ text, at }: { text: string; at: string | null }) {
  return (
    <div className={cn(BUBBLE, 'ml-auto whitespace-pre-wrap bg-violet text-on-violet')}>
      <small className="block text-[11px]">{at === null ? 'You' : `You · ${formatAge(at, new Date())}`}</small>
      {text}
    </div>
  );
}

function AssistantBlock({ head, trace, jobs, text, note, drafts, onReview, onOpenJob }: {
  head: string; trace: ReactNode; jobs: readonly JobView[]; text: string; note: string | null; drafts: readonly DraftView[];
  onReview: (personId: string | null) => void; onOpenJob?: (id: string) => void;
}) {
  return (
    <>
      <div className={cn(BUBBLE, 'space-y-2 bg-surface-2 text-ink')}>
        <small className="block text-[11px] text-ink-muted">{head}</small>
        {trace}
        <JobRows jobs={jobs} {...(onOpenJob === undefined ? {} : { onOpenJob })} />
        {text === '' ? null : <p className="whitespace-pre-wrap">{text}</p>}
        {note === null ? null : <p className="text-[13px] font-medium text-ink-muted">{note}</p>}
      </div>
      <DraftCards drafts={drafts} onReview={onReview} />
    </>
  );
}

export interface ChatThreadProps {
  turns: readonly ChatTurn[];
  /** The run in progress for this chat, if any. */
  live: { text: string; events: readonly AgentEvent[]; startedAt: number } | null;
  connection: ChatConnectionPayload | null;
  onReview: (personId: string | null) => void;
  onOpenJob?: (id: string) => void;
  /** Shown when there are no turns and no run. */
  empty?: ReactNode;
  label?: string;
  className?: string;
}

/** The conversation in its own scroll window (a log), opening on the newest turn, so it never pushes the page. */
export function ChatThread({ turns, live, connection, onReview, onOpenJob, empty, label = 'Conversation', className }: ChatThreadProps) {
  const windowRef = useRef<HTMLDivElement>(null);
  const liveCount = live?.events.length ?? -1;
  // Follows the newest line only while the reader is at the bottom: scrolled up to read, a streaming step does not yank
  // them back down. A new message (yours, or the saved answer) always brings the view to the end.
  const stuck = useRef(true);
  const seenTurns = useRef(turns.length);
  const seenLive = useRef(live?.text ?? null);
  useLayoutEffect(() => {
    const el = windowRef.current;
    const fresh = turns.length !== seenTurns.current || (live?.text ?? null) !== seenLive.current;
    seenTurns.current = turns.length;
    seenLive.current = live?.text ?? null;
    if (el !== null && (stuck.current || fresh)) { el.scrollTop = el.scrollHeight; stuck.current = true; }
  }, [turns.length, liveCount, live?.text]);
  const onScroll = (): void => {
    const el = windowRef.current;
    if (el !== null) stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  };

  const lastAssistant = turns.reduce((last, turn, i) => (turn.role === 'assistant' ? i : last), -1);
  const nothing = turns.length === 0 && live === null;
  return (
    <>
    {/* While a run streams the log is busy, so its chips and partial text are not read out one by one; the step line
        below is the only thing spoken until the run ends and the saved answer lands in the log. */}
    {live === null ? null : <p role="status" className="sr-only">{liveStepText(live.events)}</p>}
    <div ref={windowRef} role="log" aria-label={label} aria-busy={live !== null} tabIndex={0} onScroll={onScroll} className={cn('min-h-0 overflow-y-auto overscroll-contain rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-violet-ink', className)}>
      {nothing ? empty ?? null : (
        <div className="space-y-3 p-0.5">
          {turns.map((turn, i) => {
            if (turn.role === 'user') return <UserBubble key={turn.id} text={turn.text} at={turn.at} />;
            const prev = turns[i - 1];
            const duration = prev !== undefined && prev.role === 'user' ? new Date(turn.at).getTime() - new Date(prev.at).getTime() : null;
            return (
              <AssistantBlock
                key={turn.id}
                head={`J*b Hunt · ${formatAge(turn.at, new Date())}`}
                trace={<StepTrace events={turn.events} durationMs={duration !== null && Number.isFinite(duration) ? duration : null} defaultOpen={i === lastAssistant} />}
                jobs={jobsFrom(turn.events)}
                text={turn.text}
                note={stopNote(turn.run ?? finishOf(turn.events), connection)}
                drafts={draftsFrom(turn.events)}
                onReview={onReview}
                {...(onOpenJob === undefined ? {} : { onOpenJob })}
              />
            );
          })}
          {live === null ? null : (
            <>
              <UserBubble text={live.text} at={null} />
              <AssistantBlock
                head="J*b Hunt"
                trace={<LiveTrace events={live.events} startedAt={live.startedAt} />}
                jobs={jobsFrom(live.events)}
                text={live.events.flatMap((e) => (e.type === 'text' ? [e.text] : [])).join('\n\n')}
                note={null}
                drafts={draftsFrom(live.events)}
                onReview={onReview}
                {...(onOpenJob === undefined ? {} : { onOpenJob })}
              />
            </>
          )}
        </div>
      )}
    </div>
    </>
  );
}

export interface ChatComposerProps {
  ready: boolean;
  running: boolean;
  model: string | null;
  onSend: (text: string) => void;
  onStop: () => void;
  onOpenSettings: () => void;
  placeholder?: string;
  /** Why the composer is off, used as its placeholder. */
  disabledReason?: string;
  showDraftOnly?: boolean;
  className?: string;
}

/** The message box with the model chip, the Draft only pill, and Send (or Stop while a run is going). */
export function ChatComposer({ ready, running, model, onSend, onStop, onOpenSettings, placeholder = 'Ask about jobs, people or replies', disabledReason, showDraftOnly = true, className }: ChatComposerProps) {
  const [text, setText] = useState('');
  const inputId = useId();
  const disabled = !ready;
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (disabled || running || text.trim() === '') return;
    onSend(text);
    setText('');
  };
  return (
    <form onSubmit={submit} className={cn('chat-composer flex flex-col gap-2 rounded-[1.1rem] bg-surface px-2.5 pb-2 pt-2.5 ring-1 ring-line focus-within:ring-2 focus-within:ring-violet-ink', className)}>
      <label className="sr-only" htmlFor={inputId}>Message</label>
      <input
        id={inputId}
        value={text}
        onChange={(event) => setText(event.target.value)}
        disabled={disabled}
        maxLength={8000}
        autoComplete="off"
        placeholder={disabled ? disabledReason ?? placeholder : placeholder}
        className="h-9 w-full rounded-lg bg-transparent px-2 text-sm text-ink outline-none placeholder:text-ink-muted disabled:cursor-not-allowed"
      />
      <div className="flex items-center gap-2">
        <button type="button" onClick={onOpenSettings} aria-label={`Model: ${modelLabel(model)}. Change it in Settings`} className="inline-flex h-7 items-center gap-1 rounded-full bg-surface-2 px-2.5 text-xs font-bold text-ink outline-none focus-visible:ring-2 focus-visible:ring-violet-ink chat-soft">
          {modelLabel(model)}
          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        {showDraftOnly ? <span className={cn(PILL, 'bg-mint-soft text-mint-ink')} title="Chat can read your data and write drafts. Sending stays behind your approval in Outreach.">Draft only</span> : null}
        {running ? (
          <button type="button" onClick={onStop} aria-label="Stop this run" className="ml-auto inline-flex h-9 w-9 items-center justify-center rounded-full bg-surface-2 text-ink outline-none focus-visible:ring-2 focus-visible:ring-violet-ink chat-soft">
            <Square className="h-3.5 w-3.5" fill="currentColor" aria-hidden="true" />
          </button>
        ) : (
          <button type="submit" aria-label="Send" disabled={disabled || text.trim() === ''} className="ml-auto inline-flex h-9 w-9 items-center justify-center rounded-full bg-violet text-on-violet outline-none focus-visible:ring-2 focus-visible:ring-violet-ink focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:opacity-40 chat-cta">
            <ArrowUp className="h-4 w-4" strokeWidth={2.75} aria-hidden="true" />
          </button>
        )}
      </div>
    </form>
  );
}

/** Why the composer is off, as its placeholder. */
export function composerDisabledReason(connection: ChatConnectionPayload | null): string {
  return connection === null ? 'Chat is not available right now' : !connection.connected ? 'Add your OpenRouter key in Settings to start' : 'Pick a model in Settings to start';
}

function EmptyCard({ icon, title, action, children, compact = false }: { icon: ReactNode; title: string; action?: ReactNode; children: ReactNode; compact?: boolean }) {
  return (
    <div className={cn('flex h-full flex-col items-center justify-center gap-2.5 text-center', compact ? 'px-4 py-6' : 'px-6 py-10')}>
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-surface-2 text-ink-muted">{icon}</span>
      <p className="text-base font-extrabold text-ink">{title}</p>
      <p className="max-w-sm text-sm text-ink-muted">{children}</p>
      {action === undefined ? null : <div className="mt-1">{action}</div>}
    </div>
  );
}

/** What the thread shows with no conversation and no way to start one: why, and the way to fix it. Shared by the tab and the buddy. */
export function ChatUnavailable({ chat, onOpenSettings, compact = false }: { chat: Pick<ChatState, 'connection' | 'connectionError'>; onOpenSettings: () => void; compact?: boolean }) {
  if (chat.connection === null) {
    return (
      <EmptyCard compact={compact} icon={<SettingsIcon className="h-5 w-5" aria-hidden="true" />} title="Chat is not available right now">
        {chat.connectionError ?? 'Loading the chat connection.'}
      </EmptyCard>
    );
  }
  const noKey = !chat.connection.connected;
  return (
    <EmptyCard
      compact={compact}
      icon={<KeyRound className="h-5 w-5" aria-hidden="true" />}
      title={noKey ? 'Connect OpenRouter to start chatting' : 'Pick a model to start chatting'}
      action={<Button type="button" variant="cta" onClick={onOpenSettings}>Open Settings</Button>}
    >
      {noKey ? 'Add your OpenRouter key in Settings. The key stays on this computer.' : 'Choose the model chat should use in Settings, Chat connection.'}
    </EmptyCard>
  );
}

const SUGGESTIONS = ["What's new that fits me?", 'Who replied this week?', 'Draft follow-ups for anyone quiet for a week'];

/** The ready thread before the first message: what chat can do, and a few questions to start with. */
export function ChatSuggestions({ onPick, compact = false }: { onPick: (text: string) => void; compact?: boolean }) {
  return (
    <div className={cn('flex h-full flex-col items-center justify-center gap-3 text-center', compact ? 'px-4 py-6' : 'px-6 py-10')}>
      <p className="text-base font-extrabold text-ink">Ask about your jobs, people and replies</p>
      <p className="max-w-sm text-sm text-ink-muted">Chat reads your data and can write drafts. It never sends: drafts wait for you in Outreach.</p>
      <div className="flex flex-wrap justify-center gap-1.5">
        {SUGGESTIONS.map((text) => (
          <button key={text} type="button" onClick={() => onPick(text)} className="rounded-full bg-surface px-3 py-1 text-[13px] font-semibold text-violet-ink ring-1 ring-line outline-none focus-visible:ring-2 focus-visible:ring-violet-ink chat-row">{text}</button>
        ))}
      </div>
    </div>
  );
}

/** The last send's failure, with Go to Settings when a setting is the cause. */
export function ChatErrorNote({ error, onOpenSettings, onDismiss, className }: { error: NonNullable<ChatState['error']>; onOpenSettings: () => void; onDismiss: () => void; className?: string }) {
  return (
    <div role="alert" className={cn('mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-coral-soft px-3 py-2 text-sm text-coral-ink', className)}>
      <span className="min-w-0 flex-1">{error.message}</span>
      {error.kind === 'settings' ? <button type="button" onClick={onOpenSettings} className="font-bold underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-coral-ink">Go to Settings</button> : null}
      <button type="button" onClick={onDismiss} className="font-semibold underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-coral-ink">Dismiss</button>
    </div>
  );
}
