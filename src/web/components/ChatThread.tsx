import { lazy, memo, Suspense, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Ban, Briefcase, Check, ChevronDown, ChevronLeft, ChevronRight, Clock, Download, Info, KeyRound, Megaphone, MessageSquareReply, Settings as SettingsIcon, Sparkles, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/CopyButton';
import { FitPill } from '@/components/JobCard';
import { PixelLoader } from '@/components/PixelLoader';
import {
  downloadFile, draftsFrom, finishOf, formatMs, jobsFrom, modelLabel, modelSteps, runSteps, stopNote, toolLabel,
  type AgentEvent, type ChatChangeEntry, type ChatRunSummary, type ChatConnectionPayload, type ChatState, type ChatTurn, type DraftView, type JobView, type RunStep,
} from '@/lib/chat';
import { formatAge, formatTokens, formatUsd } from '@/lib/format';
import { useIsPhone } from '@/lib/media';
import { cn } from '@/lib/utils';

/**
 * The pieces of a chat conversation, shared by the Chat tab and the corner buddy. Laid out like the frontier chat pages:
 * one centred reading column, the assistant's answer as unboxed prose (Markdown), your messages as a quiet tinted block,
 * the tool work folded into one line that opens onto its steps, and a large rounded composer pinned under the column.
 */

const PILL = 'inline-flex min-h-6 max-w-full items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold leading-4 tabular-nums';
const TONE_TEXT = { mint: 'text-mint-ink', coral: 'text-coral-ink', mute: 'text-ink-muted' } as const;
/** The documented first-run command (README Quick start). The read-only dashboard cannot start its own MCP host. */
const SETUP_COMMAND = '/jobhunt:setup';

/** The Markdown renderer is its own chunk: the buddy is on every tab, and only an answer needs it. Plain text until it lands. */
const Markdown = lazy(() => import('@/components/Markdown'));

/** An answer's text as Markdown. The fallback keeps the same box and type, so the swap does not jump. */
const ChatMarkdown = memo(function ChatMarkdown({ text, compact }: { text: string; compact: boolean }) {
  return (
    <Suspense fallback={<div className={cn('md whitespace-pre-wrap', compact && 'md-compact')}>{text}</div>}>
      <Markdown text={text} compact={compact} />
    </Suspense>
  );
});

/** One tool call on the rail: its name, then what it was asked (or why it was refused), and the time it took. */
function StepRow({ step }: { step: RunStep }) {
  const tone = step.ok === null ? 'mute' : step.ok ? 'mint' : 'coral';
  const second = step.ok === false ? step.reason : step.detail;
  return (
    <li data-tone={tone} title={step.reason ?? undefined} className="flex min-h-7 min-w-0 items-center gap-2">
      <span className={cn('inline-flex h-4 w-4 flex-none items-center justify-center', TONE_TEXT[tone])}>
        {step.ok === null ? <PixelLoader size="xs" /> : step.ok ? <Check className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" /> : <Ban className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />}
      </span>
      <span className={cn('flex-none font-medium', step.ok === false ? 'text-coral-ink' : 'text-ink')}>{step.ok === false ? `${step.label}, refused` : step.label}</span>
      {second === null || second === '' ? null : <span className="min-w-0 truncate text-ink-muted">{second}</span>}
      <span className="ml-auto flex-none pl-2 tabular-nums text-ink-muted">{step.ok === null ? '' : formatMs(step.ms)}</span>
    </li>
  );
}

function seconds(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
}

function liveStepText(events: readonly AgentEvent[]): string {
  const step = modelSteps(events);
  return step === 0 ? 'Thinking' : `Working · step ${step}`;
}

/**
 * The run's tool work as one header that opens onto a rail of steps. While the run goes the header shimmers ("Running
 * tools", the step and the seconds so far) and the rail is open; the saved answer settles to "Used 3 tools · 9.1s",
 * folded. A toggle by hand wins either way. It opens by growing a grid row (0fr to 1fr) with a fade, 200ms ease-out; from
 * the keyboard, or under reduced motion, it opens at once. Visual only while live: the thread's own status line is what a
 * screen reader hears, once per step.
 */
function Trace({ steps, count, live, durationMs, startedAt }: { steps: readonly RunStep[]; count: number; live: boolean; durationMs: number | null; startedAt: number | null }) {
  const [manual, setManual] = useState<boolean | null>(null);
  const [instant, setInstant] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const railId = useId();
  useEffect(() => {
    if (!live) return undefined;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [live]);
  const open = manual ?? live;
  const refused = steps.filter((s) => s.ok === false).length;
  const settled = steps.length > 0
    ? `Used ${steps.length} ${steps.length === 1 ? 'tool' : 'tools'}`
    : durationMs !== null ? `Thought for ${seconds(durationMs)}` : `Worked through ${count} steps`;
  return (
    <div {...(live ? { 'data-testid': 'live-trace' } : {})} data-trace className="text-[13px] text-ink-muted">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={railId}
        data-instant={instant}
        onClick={(event) => { setInstant(event.detail === 0); setManual(!open); }}
        className="chat-trace-line"
      >
        <Sparkles className={cn('h-3.5 w-3.5 flex-none', live ? 'text-accent-foreground' : '')} aria-hidden="true" />
        {live ? (
          <>
            <span className="chat-shimmer font-semibold text-ink">{steps.length > 0 ? 'Running tools' : count === 0 ? 'Thinking' : 'Working'}</span>
            {count === 0 ? null : <span className="tabular-nums">{`· step ${count}`}</span>}
          </>
        ) : (
          <span className="font-semibold">{settled}</span>
        )}
        {!live && refused > 0 ? <span className="font-semibold text-coral-ink">{`· ${refused} refused`}</span> : null}
        {live && startedAt !== null ? <span data-testid="live-elapsed" aria-hidden="true" className="tabular-nums">{`· ${Math.max(0, Math.round((now - startedAt) / 1000))}s`}</span> : null}
        {!live && steps.length > 0 && durationMs !== null ? <span className="tabular-nums">{`· ${seconds(durationMs)}`}</span> : null}
        <ChevronRight className="chat-chev h-3.5 w-3.5 flex-none" data-open={open} aria-hidden="true" />
      </button>
      <div id={railId} className="disclose" data-open={open} data-instant={instant}>
        <div>
          {steps.length === 0 ? null : (
            <ul className="chat-rail">
              {steps.map((step) => <StepRow key={step.id} step={step} />)}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

/** A finished run's trace, folded: "Used 3 tools · 9.1s". Nothing when the answer took one step and no tools. */
export function StepTrace({ events, durationMs }: { events: readonly AgentEvent[]; durationMs: number | null }) {
  const steps = runSteps(events);
  const count = modelSteps(events);
  if (steps.length === 0 && count <= 1) return null;
  return <Trace steps={steps} count={count} live={false} durationMs={durationMs} startedAt={null} />;
}

/** The run in progress: open, shimmering, with the step it is on and the seconds so far. */
export function LiveTrace({ events, startedAt }: { events: readonly AgentEvent[]; startedAt: number }) {
  return <LiveTraceInner steps={runSteps(events)} step={modelSteps(events)} startedAt={startedAt} />;
}

function LiveTraceInner({ steps, step, startedAt }: { steps: readonly RunStep[]; step: number; startedAt: number }) {
  return <Trace steps={steps} count={step} live durationMs={null} startedAt={startedAt} />;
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
    <div className="overflow-hidden rounded-xl ring-1 ring-line">
      {shown.map((job) => {
        const body = (
          <>
            <span aria-hidden="true" className="inline-flex h-7 w-7 flex-none items-center justify-center rounded-[0.6rem] bg-surface-2 text-[11px] font-bold text-ink-muted">{initials(job.company)}</span>
            <span className="min-w-0 text-left">
              <span className="block truncate text-sm font-semibold text-ink">{job.title}</span>
              <span className="block truncate text-xs text-ink-muted">{job.location === '' ? job.company : `${job.company} · ${job.location}`}</span>
            </span>
            <span className="ml-auto flex-none"><FitPill fit={job.fit} /></span>
          </>
        );
        const row = 'flex w-full items-center gap-2.5 bg-surface px-3 py-2 [&+&]:border-t [&+&]:border-line';
        return job.id !== null && onOpenJob !== undefined ? (
          <button key={job.key} type="button" onClick={() => onOpenJob(job.id as string)} aria-label={`Open ${job.title} at ${job.company}`} className={cn(row, 'outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring chat-row')}>{body}</button>
        ) : (
          <div key={job.key} className={row}>{body}</div>
        );
      })}
      {jobs.length > MAX_JOB_ROWS ? <p className="border-t border-line bg-surface px-3 py-1.5 text-xs text-ink-muted">{`And ${jobs.length - MAX_JOB_ROWS} more`}</p> : null}
    </div>
  );
}

/**
 * The drafts a run saved, one at a time with a pager, set as the review surface they are: who it is for, the message as
 * it will read, and the way to Outreach. Nothing here sends: Review and send opens the Outreach review.
 */
export function DraftCards({ drafts, onReview }: { drafts: readonly DraftView[]; onReview: (personId: string | null) => void }) {
  const [index, setIndex] = useState(0);
  if (drafts.length === 0) return null;
  const at = Math.min(index, drafts.length - 1);
  const draft = drafts[at]!;
  return (
    <div data-draft-card className="rounded-2xl bg-surface p-3 shadow-[0_0_0_1px_var(--jh-line),0_1px_2px_color-mix(in_srgb,var(--jh-scrim-ink)_8%,transparent)] sm:p-4">
      <div className="flex items-center justify-between gap-2">
        <small className="inline-flex items-center gap-1.5 rounded-full bg-sun-soft px-2 py-0.5 text-xs font-bold text-sun-ink">
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-sun-ink" />
          Draft · not sent
        </small>
        {drafts.length > 1 ? (
          <span className="inline-flex items-center gap-1 text-xs tabular-nums text-ink-muted">
            <button type="button" aria-label="Previous draft" disabled={at === 0} onClick={() => setIndex(at - 1)} className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 chat-icon-btn">
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            {`${at + 1} of ${drafts.length}`}
            <button type="button" aria-label="Next draft" disabled={at === drafts.length - 1} onClick={() => setIndex(at + 1)} className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 chat-icon-btn">
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </span>
        ) : null}
      </div>
      <p className="mt-2.5 text-sm text-ink-muted">
        {draft.followUp ? 'Follow-up to ' : 'Message to '}<b className="font-bold text-ink">{draft.name}</b>
      </p>
      <p className="mt-1.5 line-clamp-6 whitespace-pre-wrap rounded-xl bg-surface-2 px-3 py-2.5 text-sm leading-relaxed text-ink">{draft.text}</p>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button type="button" variant="cta" onClick={() => onReview(draft.personId)}>Review and send</Button>
        <p className="text-xs text-ink-muted">{`Nothing sends until you confirm ${draft.name} in the review.`}</p>
      </div>
    </div>
  );
}

function UserMessage({ text, at }: { text: string; at: string | null }) {
  return (
    <div data-role="user" className="flex justify-end">
      <div title={at === null ? undefined : formatAge(at, new Date())} className="chat-user max-w-[85%] whitespace-pre-wrap break-words rounded-[1.25rem] bg-surface-2 px-4 py-2.5 text-ink">
        {text}
      </div>
    </div>
  );
}

function AssistantMessage({ at, trace, jobs, text, note, drafts, compact, live, onReview, onOpenJob }: {
  at: string | null; trace: ReactNode; jobs: readonly JobView[]; text: string; note: string | null; drafts: readonly DraftView[];
  compact: boolean; live: boolean; onReview: (personId: string | null) => void; onOpenJob?: (id: string) => void;
}) {
  return (
    <div data-role="assistant" className="space-y-3">
      {trace}
      <JobRows jobs={jobs} {...(onOpenJob === undefined ? {} : { onOpenJob })} />
      {text === '' ? null : <ChatMarkdown text={text} compact={compact} />}
      {note === null ? null : <p className="text-[13px] font-medium text-ink-muted">{note}</p>}
      <DraftCards drafts={drafts} onReview={onReview} />
      {live || text === '' ? null : (
        <div className="-ml-1.5 flex items-center gap-1 text-xs text-ink-muted">
          <CopyButton text={text} label="Copy answer" />
          {at === null ? null : <span>{formatAge(at, new Date())}</span>}
        </div>
      )}
    </div>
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
  /** The buddy's smaller type and tighter spacing. */
  compact?: boolean;
  className?: string;
}

/**
 * The conversation in its own scroll window (a log), opening on the newest turn, so it never pushes the page. It follows
 * the newest line only while the reader is at the bottom; scrolled up to read, nothing yanks them down, and a round
 * button offers the way back to the latest.
 */
export function ChatThread({ turns, live, connection, onReview, onOpenJob, empty, label = 'Conversation', compact = false, className }: ChatThreadProps) {
  const windowRef = useRef<HTMLDivElement>(null);
  const liveCount = live?.events.length ?? -1;
  const stuck = useRef(true);
  const [away, setAway] = useState(false);
  const seenTurns = useRef(turns.length);
  const seenLive = useRef(live?.text ?? null);
  useLayoutEffect(() => {
    const el = windowRef.current;
    const fresh = turns.length !== seenTurns.current || (live?.text ?? null) !== seenLive.current;
    seenTurns.current = turns.length;
    seenLive.current = live?.text ?? null;
    if (el !== null && (stuck.current || fresh)) { el.scrollTop = el.scrollHeight; stuck.current = true; setAway(false); }
  }, [turns.length, liveCount, live?.text]);
  const onScroll = (): void => {
    const el = windowRef.current;
    if (el === null) return;
    stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    setAway(!stuck.current);
  };
  const toLatest = useCallback((smooth: boolean): void => {
    const el = windowRef.current;
    if (el === null) return;
    stuck.current = true;
    setAway(false);
    const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight, behavior: smooth && !calm ? 'smooth' : 'auto' });
    else el.scrollTop = el.scrollHeight;
  }, []);

  const nothing = turns.length === 0 && live === null;
  return (
    <div className={cn('relative flex min-h-0 flex-col', className)}>
      {/* While a run streams the log is busy, so its rows and partial text are not read out one by one; the step line
          below is the only thing spoken until the run ends and the saved answer lands in the log. */}
      {live === null ? null : <p role="status" className="sr-only">{liveStepText(live.events)}</p>}
      <div ref={windowRef} role="log" aria-label={label} aria-busy={live !== null} tabIndex={0} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [scrollbar-gutter:stable]">
        {nothing ? empty ?? null : (
          <div className={cn('chat-col', compact ? 'chat-col-compact space-y-5' : 'space-y-7')}>
            {turns.map((turn, i) => {
              if (turn.role === 'user') return <UserMessage key={turn.id} text={turn.text} at={turn.at} />;
              const prev = turns[i - 1];
              const duration = prev !== undefined && prev.role === 'user' ? new Date(turn.at).getTime() - new Date(prev.at).getTime() : null;
              return (
                <AssistantMessage
                  key={turn.id}
                  at={turn.at}
                  trace={<StepTrace events={turn.events} durationMs={duration !== null && Number.isFinite(duration) ? duration : null} />}
                  jobs={jobsFrom(turn.events)}
                  text={turn.text}
                  note={stopNote(turn.run ?? finishOf(turn.events), connection)}
                  drafts={draftsFrom(turn.events)}
                  compact={compact}
                  live={false}
                  onReview={onReview}
                  {...(onOpenJob === undefined ? {} : { onOpenJob })}
                />
              );
            })}
            {live === null ? null : (
              <>
                <UserMessage text={live.text} at={null} />
                <AssistantMessage
                  at={null}
                  trace={<LiveTrace events={live.events} startedAt={live.startedAt} />}
                  jobs={jobsFrom(live.events)}
                  text={live.events.flatMap((e) => (e.type === 'text' ? [e.text] : [])).join('\n\n')}
                  note={null}
                  drafts={draftsFrom(live.events)}
                  compact={compact}
                  live
                  onReview={onReview}
                  {...(onOpenJob === undefined ? {} : { onOpenJob })}
                />
              </>
            )}
          </div>
        )}
      </div>
      {away && !nothing ? (
        <button type="button" aria-label="Jump to the latest message" onClick={(event) => toLatest(event.detail !== 0)} className="chat-latest">
          <ArrowDown className="h-4 w-4" aria-hidden="true" />
        </button>
      ) : null}
    </div>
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
  /** True only when a connected chat has no model chosen; drives the phone's send hint. */
  modelMissing?: boolean;
  /** The run details button, beside the model chip. */
  info?: ReactNode;
  className?: string;
}

/** How tall the message box may grow before it scrolls. */
const COMPOSER_MAX_PX = 200;

/**
 * The message box: a textarea that grows with what you type (Enter sends, Shift+Enter is a new line, an IME composition
 * is never cut short), the model chip that opens Settings, the Draft only pill, and Send, which turns into Stop while a
 * run is going.
 */
export function ChatComposer({ ready, running, model, onSend, onStop, onOpenSettings, placeholder = 'Ask about jobs, people or replies', disabledReason, showDraftOnly = true, modelMissing = false, info, className }: ChatComposerProps) {
  const [text, setText] = useState('');
  const inputId = useId();
  const hintId = useId();
  const phone = useIsPhone();
  const needsModel = phone && modelMissing;
  const area = useRef<HTMLTextAreaElement>(null);
  const disabled = !ready;
  useLayoutEffect(() => {
    const el = area.current;
    if (el === null) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, COMPOSER_MAX_PX)}px`;
    el.style.overflowY = el.scrollHeight > COMPOSER_MAX_PX ? 'auto' : 'hidden';
  }, [text]);
  const submit = (event?: FormEvent): void => {
    event?.preventDefault();
    if (disabled || running || text.trim() === '') return;
    onSend(text);
    setText('');
  };
  const onKey = (event: ReactKeyboardEvent<HTMLTextAreaElement>): void => {
    // keyCode 229: Safari reports the Enter that ends an IME composition this way, with isComposing already false.
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    submit();
  };
  return (
    <form onSubmit={submit} className={cn('chat-composer', className)}>
      <label className="sr-only" htmlFor={inputId}>Message</label>
      <textarea
        id={inputId}
        ref={area}
        rows={1}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKey}
        disabled={disabled}
        maxLength={8000}
        autoComplete="off"
        enterKeyHint="send"
        aria-keyshortcuts="Enter"
        placeholder={disabled ? disabledReason ?? placeholder : placeholder}
        className="block w-full resize-none bg-transparent px-2 py-1.5 text-[15px] leading-6 text-ink outline-none placeholder:text-ink-muted disabled:cursor-not-allowed pointer-coarse:min-h-11"
      />
      <div className="mt-1 flex items-center gap-2">
        <button type="button" onClick={onOpenSettings} aria-label={`Model: ${modelLabel(model)}. Change it in Settings`} className="inline-flex h-8 max-w-[60%] items-center gap-1 rounded-full px-2.5 text-xs font-semibold text-ink-muted outline-none focus-visible:ring-2 focus-visible:ring-ring chat-soft pointer-coarse:h-11">
          <span className="truncate">{modelLabel(model)}</span>
          <ChevronDown className="h-3.5 w-3.5 flex-none" aria-hidden="true" />
        </button>
        {info}
        {showDraftOnly && !phone ? <span className={cn(PILL, 'bg-mint-soft text-mint-ink')} title="Chat can read your data and write drafts. Sending stays behind your approval in Outreach.">Draft only</span> : null}
        {running ? (
          <button type="button" onClick={onStop} aria-label="Stop this run" title="Stop" className="ml-auto inline-flex h-9 w-9 flex-none items-center justify-center rounded-full bg-ink text-canvas outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface pointer-coarse:h-11 pointer-coarse:w-11">
            <Square className="h-3.5 w-3.5" fill="currentColor" aria-hidden="true" />
          </button>
        ) : (
          <button type="submit" aria-label="Send" aria-describedby={needsModel ? hintId : undefined} title={needsModel ? 'Choose a model in Settings to enable sending' : 'Send (Enter)'} disabled={disabled || text.trim() === ''} className="ml-auto inline-flex h-9 w-9 flex-none items-center justify-center rounded-full bg-primary text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:opacity-40 chat-cta pointer-coarse:h-11 pointer-coarse:w-11">
            <ArrowUp className="h-4 w-4" strokeWidth={2.75} aria-hidden="true" />
          </button>
        )}
      </div>
      {/* A phone cannot spare a hot-bar slot for the draft note, and a disabled send button has no press state:
          both messages move below the row, where the note can be read and the model route can be pressed. */}
      {needsModel || (showDraftOnly && phone) ? (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          {showDraftOnly && phone ? <span className={cn(PILL, 'bg-surface-2 text-ink ring-1 ring-line')} title="Chat can read your data and write drafts. Sending stays behind your approval in Outreach.">Draft only</span> : null}
          {needsModel ? (
            <p id={hintId} className="text-xs leading-4 text-ink">
              <button type="button" onClick={onOpenSettings} className="font-bold underline decoration-line underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring">Choose a model</button> in Settings to enable sending
            </p>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}

/** The last run of a chat, as the (i) popover reads it: its events (or the live run's) and its saved summary. */
export function lastRunOf(turns: readonly ChatTurn[]): { events: AgentEvent[]; run: ChatRunSummary | null } | null {
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i]!;
    if (turn.role === 'assistant') return { events: turn.events, run: turn.run ?? finishOf(turn.events) };
  }
  return null;
}

export interface RunInfoProps {
  chatId: string | null;
  events: readonly AgentEvent[];
  summary: ChatRunSummary | null;
  live: boolean;
  maxSteps: number | null;
  maxSpendUsd: number | null;
  /** The open chat's change log entries (the provider reads them; an unreadable log lists none). */
  changes: readonly ChatChangeEntry[];
}

/**
 * The run's details behind an (i) button by the model chip: steps against the budget, spend and tokens, what the run
 * changed, and the trace download. A small popover that grows from the button (scale .95 and opacity, 160ms ease-out);
 * opened from the keyboard it appears at once. Escape or a press outside closes it and focus returns to the button.
 */
export function RunInfo({ chatId, events, summary, live, maxSteps, maxSpendUsd, changes }: RunInfoProps) {
  const [open, setOpen] = useState(false);
  const [instant, setInstant] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const popId = useId();
  useEffect(() => {
    if (!open) return undefined;
    pop.current?.focus({ preventScroll: true });
    const onDown = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (target !== null && (pop.current?.contains(target) || button.current?.contains(target))) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);
  const close = (): void => { setOpen(false); button.current?.focus({ preventScroll: true }); };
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
  const row = (label: string, value: string): ReactNode => (
    <div className="flex items-baseline justify-between gap-3 py-1"><dt className="text-ink-muted">{label}</dt><dd className="font-semibold tabular-nums text-ink">{value}</dd></div>
  );
  return (
    <span className="relative inline-flex">
      <button
        ref={button}
        type="button"
        aria-label="Run details"
        title="Run details"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popId : undefined}
        onClick={(event) => { setInstant(event.detail === 0); setOpen((v) => !v); }}
        className="chat-icon-btn inline-flex h-8 w-8 items-center justify-center rounded-full text-ink-muted outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 pointer-coarse:w-11"
      >
        <Info className="h-4 w-4" aria-hidden="true" />
      </button>
      {!open ? null : (
        <div
          ref={pop}
          id={popId}
          role="dialog"
          aria-label="Run details"
          tabIndex={-1}
          data-instant={instant}
          onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } }}
          className="run-pop"
        >
          <p className="card-sub">{nothing ? 'Run details' : `${live ? 'This run' : 'Last run'}`}</p>
          {nothing ? <p className="mt-1 text-[13px] text-ink-muted">No run yet. Ask something and its steps, spend and changes show here.</p> : (
            <>
              <dl className="mt-1.5 text-[13px]">
                {row('Steps', `${count}${maxSteps === null ? '' : ` of ${maxSteps}`}`)}
                {row(summary?.spendEstimated ? 'Spend (estimate)' : 'Spend', summary === null ? 'After the run' : `${formatUsd(summary.spendUsd)}${maxSpendUsd === null ? '' : ` of ${formatUsd(maxSpendUsd)}`}`)}
                {row('Tokens', tokens === null ? 'After the run' : formatTokens(tokens))}
                {row('Tools', String(steps.length))}
              </dl>
              <div className="mt-2 border-t border-line pt-2">
                <p className="text-[13px] font-semibold text-ink">Changes</p>
                {runChanges.length === 0 ? <p className="mt-0.5 text-[13px] text-ink-muted">{live ? 'Changes show here when the run ends.' : 'This run changed nothing.'}</p> : (
                  <ul className="mt-1 space-y-1 text-[13px]">
                    {runChanges.map((c) => (
                      <li key={c.callId} className={c.outcome === 'ok' ? 'text-ink' : 'text-coral-ink'}>{c.summary ?? (c.outcome === 'refused' ? `${toolLabel(c.tool)}, refused` : toolLabel(c.tool))}</li>
                    ))}
                  </ul>
                )}
              </div>
              {summary === null || chatId === null ? null : (
                <Button type="button" variant="soft" size="sm" className="mt-3 w-full" onClick={() => { void download(); }}><Download aria-hidden="true" />Download trace</Button>
              )}
              {note === null ? null : <p role="status" className="mt-2 text-xs text-coral-ink">{note}</p>}
            </>
          )}
        </div>
      )}
    </span>
  );
}

/** Why the composer is off, as its placeholder. */
export function composerDisabledReason(connection: ChatConnectionPayload | null): string {
  return connection === null ? 'Chat is not available right now' : !connection.connected ? 'Add your OpenRouter key in Settings to start' : 'Pick a model in Settings to start';
}

function EmptyCard({ icon, title, action, children, compact = false }: { icon: ReactNode; title: string; action?: ReactNode; children: ReactNode; compact?: boolean }) {
  // On a phone the thread is short and wide: lift the block off the top edge and keep its three lines close together.
  // Desktop keeps the centred card; the buddy is compact and never takes the phone layout.
  const tight = compact ? '' : 'max-md:justify-start max-md:gap-2 max-md:px-5 max-md:pb-6 max-md:pt-8 max-md:min-h-[calc(100dvh-19rem)]';
  return (
    <div className={cn('flex h-full flex-col items-center justify-center gap-2.5 text-center', compact ? 'px-4 py-6' : 'px-6 py-10', tight)}>
      <span className={cn('flex h-10 w-10 items-center justify-center rounded-full bg-surface-2 text-ink-muted', !compact && 'max-md:h-9 max-md:w-9')}>{icon}</span>
      <p className="card-h">{title}</p>
      <p className={cn('max-w-sm text-sm text-ink-muted', !compact && 'max-md:max-w-xs max-md:text-[13px] max-md:leading-5')}>{children}</p>
      {action === undefined ? null : <div className="mt-1">{action}</div>}
    </div>
  );
}

/** Phone-only fix for the read-only dashboard: show the documented command as text you can select or copy. */
function CopySetupAction(): ReactNode {
  return (
    <div className="flex w-full max-w-xs flex-col items-center gap-2">
      <code className="w-full select-all rounded-lg bg-surface-2 px-3 py-2 text-left text-sm font-normal font-mono text-ink">{SETUP_COMMAND}</code>
      <CopyButton
        text={SETUP_COMMAND}
        label="Copy setup command"
        showLabel
        className="w-full justify-center rounded-xl bg-primary text-sm font-bold text-primary-foreground pointer-coarse:min-h-12"
      />
    </div>
  );
}

/** What the thread shows with no conversation and no way to start one: why, and the way to fix it. Shared by the tab and the buddy. */
export function ChatUnavailable({ chat, onOpenSettings, compact = false }: { chat: Pick<ChatState, 'connection' | 'connectionError'>; onOpenSettings: () => void; compact?: boolean }) {
  const phone = useIsPhone();
  if (chat.connection === null) {
    // Settings cannot start the host process. The server's "start the MCP" message becomes the documented command
    // to run in the assistant session; other connection errors still point at the existing Settings setup route.
    const mcpDown = /mcp/i.test(chat.connectionError ?? '');
    const fallback = chat.connectionError ?? 'Loading the chat connection.';
    return (
      <EmptyCard
        compact={compact}
        icon={<SettingsIcon className="h-5 w-5" aria-hidden="true" />}
        title="Chat is not available right now"
        action={phone ? (mcpDown ? <CopySetupAction /> : <Button type="button" variant="cta" className="min-h-12 w-full max-w-xs" onClick={onOpenSettings}>Set up chat in Settings</Button>) : undefined}
      >
        {phone && mcpDown ? 'Run this in Claude Code on your computer to start the MCP, then reopen the dashboard.' : fallback}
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

/** Starter questions for this app: what it can actually answer from your data. A click sends it, like typing it would. */
export const STARTERS: readonly { text: string; icon: typeof Briefcase }[] = [
  { text: 'List my best-fit jobs', icon: Briefcase },
  { text: "Who replied that I haven't answered?", icon: MessageSquareReply },
  { text: 'Draft follow-ups for anyone quiet for a week', icon: Clock },
  { text: 'Which campaigns need attention?', icon: Megaphone },
];

/** The ready thread before the first message: what chat can do, and a few questions to start with. */
export function ChatSuggestions({ onPick, compact = false }: { onPick: (text: string) => void; compact?: boolean }) {
  const starters = compact ? STARTERS.slice(0, 3) : STARTERS;
  return (
    <div className={cn('chat-col flex h-full flex-col justify-center', compact ? 'chat-col-compact gap-4 py-5' : 'gap-6 py-10')}>
      <div className={compact ? 'text-center' : ''}>
        <p className={cn('font-[Bricolage_Grotesque_Variable,DM_Sans_Variable,sans-serif] font-extrabold tracking-tight text-ink', compact ? 'text-lg' : 'text-2xl sm:text-[1.75rem]')}>What should we look at?</p>
        <p className={cn('mt-1.5 text-sm text-ink-muted', compact ? 'mx-auto max-w-xs' : 'max-w-md')}>Chat reads your jobs, people and replies, and can write drafts. It never sends: drafts wait for you in Outreach.</p>
      </div>
      <div className={cn('grid gap-2', compact ? 'grid-cols-1' : 'sm:grid-cols-2')}>
        {starters.map(({ text, icon: Icon }) => (
          <button key={text} type="button" onClick={() => onPick(text)} className="chat-starter">
            <Icon className="h-4 w-4 flex-none text-accent-foreground" aria-hidden="true" />
            <span>{text}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** The last send's failure, with Go to Settings when a setting is the cause. */
export function ChatErrorNote({ error, onOpenSettings, onDismiss, className }: { error: NonNullable<ChatState['error']>; onOpenSettings: () => void; onDismiss: () => void; className?: string }) {
  return (
    <div role="alert" className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-coral-soft px-3 py-2 text-sm text-coral-ink', className)}>
      <span className="min-w-0 flex-1">{error.message}</span>
      {error.kind === 'settings' ? <button type="button" onClick={onOpenSettings} className="font-bold underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-coral-ink">Go to Settings</button> : null}
      <button type="button" onClick={onDismiss} className="font-semibold underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-coral-ink">Dismiss</button>
    </div>
  );
}
