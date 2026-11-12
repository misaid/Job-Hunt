import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useEndpoint, postJson } from '@/lib/api';
import { canReview, describeActionError, READONLY_TEXT, draftSeed, CHECK_DEBOUNCE_MS, ReviewFlow, type ActionError } from '@/lib/compose';
import DraftEditor from '@/components/DraftEditor';
import ReviewDialog from '@/components/ReviewDialog';
import NotificationsStrip from '@/components/NotificationsStrip';
import { Toast, type ToastMessage } from '@/components/Toast';
import { conversation, currentDraft, isTypingTarget, nextAfter, queueFromRungs, stepId, triageAction, triageProgress, type Conversation, type QueueGroup } from '@/lib/outreach';
import { formatAge } from '@/lib/format';
import type { DraftCheck, PersonDetailPayload, ReadAndDraftResult, SummaryPayload } from '../../shared/api-contract';

const TONE_FLAG = { mint: 'bg-mint-soft text-mint-ink', violet: 'bg-violet-soft text-violet-ink', sun: 'bg-sun-soft text-sun-ink' } as const;

/** What the keyboard can ask of the open person; the pane keeps this current and Outreach calls it. */
interface PaneCommands { read: () => void; review: () => void; skip: () => void }

export interface OutreachProps {
  payload: SummaryPayload;
  onOpenPerson?: (personId: string) => void;
  /** A message was sent: the owner refetches the summary so the queue and the "need you" count move on. */
  onSent?: () => void;
}

/** A focus inbox: the people who need you on the left, their conversation and draft in the middle, why them on the right. */
export default function Outreach({ payload, onOpenPerson, onSent }: OutreachProps) {
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  // People sent to this session. They leave the list at once instead of waiting for the refetch; the set resets when the fresh summary arrives.
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const [sentTotal, setSentTotal] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [triage, setTriage] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [lastGenerated, setLastGenerated] = useState(payload.generatedAt);
  if (lastGenerated !== payload.generatedAt) { setLastGenerated(payload.generatedAt); setDone(new Set()); }
  const commands = useRef<PaneCommands | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const hidden = new Set([...skipped, ...done]);
  const groups = queueFromRungs(payload.rungs, hidden);
  const all = groups.flatMap((group) => group.entries);
  const ids = all.map((entry) => entry.personId);
  const current = all.find((entry) => entry.personId === picked) ?? all[0] ?? null;
  // The toast lives here, not in the person pane: the sent person leaves the queue and the pane unmounts.
  const sent = (name: string, personId: string): void => {
    setToast({ id: Date.now(), text: `Sent to ${name}` });
    setDone((previous) => new Set(previous).add(personId));
    setSentTotal((count) => count + 1);
    setPicked(nextAfter(ids, personId));
    onSent?.();
  };
  const unskip = (personId: string | null): void => {
    setSkipped((previous) => {
      if (personId === null) return new Set();
      const next = new Set(previous);
      next.delete(personId);
      return next;
    });
    if (personId !== null) setPicked(personId);
  };
  const skip = (personId: string): void => {
    setSkipped((previous) => new Set(previous).add(personId));
    setPicked(nextAfter(ids, personId));
    const name = all.find((entry) => entry.personId === personId)?.title ?? 'This person';
    setToast({ id: Date.now(), text: `Skipped ${name} for now`, undo: () => unskip(personId) });
  };

  // Triage keys act only on the open person and never send: R opens the same review dialog as the button.
  const onKey = useRef<(event: KeyboardEvent) => void>(() => undefined);
  onKey.current = (event) => {
    if (event.defaultPrevented || sending || isTypingTarget(event.target) || document.querySelector('[role="dialog"]') !== null) return;
    const action = triageAction(event.key, { ctrl: event.ctrlKey, meta: event.metaKey, alt: event.altKey });
    if (action === null) return;
    event.preventDefault();
    if (action === 'next' || action === 'prev') setPicked(stepId(ids, current?.personId ?? null, action === 'next' ? 1 : -1));
    else if (action === 'read') commands.current?.read();
    else if (action === 'review') commands.current?.review();
    else commands.current?.skip();
  };
  useEffect(() => {
    if (!triage) return undefined;
    const handler = (event: KeyboardEvent): void => onKey.current(event);
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [triage]);

  const progress = triageProgress(sentTotal + skipped.size, all.length);
  const position = current === null ? 0 : ids.indexOf(current.personId) + 1;

  return (
    <div className="space-y-3">
      <NotificationsStrip />
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 rounded-2xl bg-surface px-4 py-2.5 text-sm text-ink-muted">
        <span><b className="mr-1 text-lg text-ink">{payload.counts.sent + done.size}</b> sent</span>
        <span><b className="mr-1 text-lg text-ink">{payload.counts.accepted}</b> accepted</span>
        <span><b className="mr-1 text-lg text-ink">{all.length}</b> need you</span>
        <span className="flex-1" />
        <button
          type="button"
          aria-pressed={triage}
          onClick={() => setTriage((on) => !on)}
          className={`min-h-6 rounded-xl px-3 py-1 text-xs font-bold ${triage ? 'bg-violet text-on-violet' : 'bg-surface-2 text-ink'}`}
        >
          Triage mode
        </button>
        <span className="text-xs">Nothing sends automatically.</span>
      </div>
      {current === null && skipped.size > 0 ? (
        <div role="status" className="rounded-2xl bg-surface p-12 text-center">
          <div className="text-4xl text-sun-ink">↷</div>
          <h2 className="mt-2 text-xl font-extrabold text-ink">Skipped {skipped.size} for now</h2>
          <p className="text-sm text-ink-muted">They still need you. Skipping only hides them until you reload; nothing was sent or dismissed.</p>
          <button type="button" className="mt-4 rounded-xl bg-violet px-3.5 py-2 text-sm font-bold text-on-violet" onClick={() => unskip(null)}>Undo, bring them back</button>
        </div>
      ) : current === null ? (
        <div className="rounded-2xl bg-surface p-12 text-center">
          <div className="text-4xl text-mint-ink">✓</div>
          <h2 className="mt-2 text-xl font-extrabold text-ink">Inbox zero</h2>
          <p className="text-sm text-ink-muted">Everything that needed you is handled.</p>
        </div>
      ) : (
        <>
          {triage ? (
            <TriageBar progress={progress} position={position} count={all.length} disabled={sending} onStep={(delta) => setPicked(stepId(ids, current.personId, delta))} />
          ) : null}
          <div className={triage ? 'grid gap-3 xl:grid-cols-[minmax(0,1fr)_280px]' : 'grid gap-3 lg:grid-cols-[290px_minmax(0,1fr)] xl:grid-cols-[290px_minmax(0,1fr)_280px]'}>
            {triage ? null : <Queue groups={groups} currentId={current.personId} onPick={setPicked} disabled={sending} />}
            <PersonPane key={current.personId} personId={current.personId} campaignId={current.campaignId} title={current.title} subtitle={current.subtitle} score={current.score} rung={current.rung} onSkip={skip} onOpenPerson={onOpenPerson} locked={sending} onSendingChange={setSending} onSent={sent} commands={commands} />
          </div>
        </>
      )}
      <Toast toast={toast} onDone={dismiss} />
    </div>
  );
}

/** Triage header: where you are, how much is done, and the keys. The keys only move around, read and open the review. */
function TriageBar({ progress, position, count, disabled, onStep }: { progress: ReturnType<typeof triageProgress>; position: number; count: number; disabled: boolean; onStep: (delta: 1 | -1) => void }) {
  return (
    <div className="space-y-2 rounded-2xl bg-surface px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink">
        <b>{count} need you, {progress.handled} done</b>
        <span className="text-ink-muted">Person {position} of {count}</span>
        <span className="flex-1" />
        <button type="button" disabled={disabled || position <= 1} onClick={() => onStep(-1)} className="min-h-6 rounded-lg bg-surface-2 px-2.5 py-1 text-xs font-bold text-ink disabled:opacity-50" aria-keyshortcuts="K">Back (K)</button>
        <button type="button" disabled={disabled || position >= count} onClick={() => onStep(1)} className="min-h-6 rounded-lg bg-surface-2 px-2.5 py-1 text-xs font-bold text-ink disabled:opacity-50" aria-keyshortcuts="J">Next (J)</button>
      </div>
      <div role="progressbar" aria-label="Triage progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent} className="h-2 overflow-hidden rounded-full bg-surface-2">
        <div className="h-full rounded-full bg-violet transition-[width]" style={{ width: `${progress.percent}%` }} />
      </div>
      <p className="text-xs text-ink-muted">Keys: J next, K back, D read and draft, R review, S skip. R only opens the review; sending still needs your click on the confirm button.</p>
    </div>
  );
}

function Queue({ groups, currentId, onPick, disabled }: { groups: QueueGroup[]; currentId: string; onPick: (personId: string) => void; disabled: boolean }) {
  return (
    <aside className="max-h-[70vh] space-y-3 overflow-y-auto rounded-2xl bg-surface p-2">
      {groups.map((group) => (
        <div key={group.rung}>
          <div className="mb-1 flex items-center justify-between px-2 text-xs font-extrabold uppercase tracking-wide text-ink-muted"><span>{group.label}</span><span>{group.entries.length}</span></div>
          <AnimatePresence initial={false}>
            {group.entries.map((entry) => {
              const on = entry.personId === currentId;
              return (
                <motion.button
                  key={entry.personId}
                  layout
                  exit={{ opacity: 0, x: 60 }}
                  type="button"
                  aria-current={on ? 'true' : undefined}
                  disabled={disabled}
                  title={disabled ? 'Wait for the send to finish' : undefined}
                  onClick={() => onPick(entry.personId)}
                  className={`block w-full rounded-xl px-2.5 py-2 text-left ${on ? 'bg-violet-soft' : 'hover:bg-surface-2'}`}
                >
                  <b className="block truncate text-sm text-ink">{entry.title}</b>
                  <small className={`block truncate text-xs ${on ? 'text-ink' : 'text-ink-muted'}`}>{entry.subtitle}</small>
                  <small className={`mt-1 inline-block rounded-full px-2 text-[11px] font-bold ${TONE_FLAG[group.tone]}`}>{entry.detail ?? group.label}</small>
                </motion.button>
              );
            })}
          </AnimatePresence>
        </div>
      ))}
    </aside>
  );
}

function PersonPane({ personId, campaignId, title, subtitle, score, rung, onSkip, onOpenPerson, locked, onSendingChange, onSent, commands }: {
  personId: string; campaignId: string | undefined; title: string; subtitle: string; score: number | undefined; rung: QueueGroup['rung']; locked: boolean; onSendingChange: (sending: boolean) => void; onSent: (name: string, personId: string) => void; commands: { current: PaneCommands | null };
  onSkip: (personId: string) => void; onOpenPerson: ((personId: string) => void) | undefined;
}) {
  const waiting = rung === 'replied_awaiting';
  const { data, error, reload } = useEndpoint<PersonDetailPayload>(`/api/person/${encodeURIComponent(personId)}`);
  const base = `/api/person/${encodeURIComponent(personId)}`;
  const savedDraft = data === null ? null : currentDraft(data.interactions);
  const [text, setText] = useState<string | null>(null);
  const [cleared, setCleared] = useState(false);
  const [read, setRead] = useState<ReadAndDraftResult | null>(null);
  const [check, setCheck] = useState<DraftCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const [readonly, setReadonly] = useState(false);
  const [actionError, setActionError] = useState<ActionError | null>(null);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  /** Bumped on every real change to the text, so a late read-and-draft answer never overwrites the owner's typing. */
  const edits = useRef(0);
  const flowRef = useRef<ReviewFlow | null>(null);
  const onSentRef = useRef(onSent);
  onSentRef.current = onSent;
  if (flowRef.current === null) {
    flowRef.current = new ReviewFlow(
      postJson,
      `/api/person/${encodeURIComponent(personId)}`,
      rerender,
      (name) => {
        setText(null); setCleared(true); setCheck(null);
        // The thread read before sending does not include the message just sent: show the refetched one.
        setRead(null);
        reload();
        onSentRef.current(name, personId);
      },
      () => setReadonly(true),
    );
  }
  const flow = flowRef.current;
  const { review, reviewing, sending, error: reviewError } = flow.state;
  useEffect(() => { onSendingChange(sending); }, [sending, onSendingChange]);
  // This pane can disappear mid-send (the queue moves on); never leave the queue locked behind it.
  useEffect(() => () => onSendingChange(false), [onSendingChange]);

  const draft = cleared ? null : text ?? savedDraft?.text ?? null;
  const convo = read !== null
    ? conversation([], { readAt: new Date().toISOString(), sentiment: read.sentiment, messages: read.messages })
    : data === null ? null : conversation(data.interactions, data.thread);

  const fail = (err: unknown): ActionError => {
    const described = describeActionError(err);
    if (described.kind === 'readonly') setReadonly(true);
    return described;
  };

  // Courtesy checks while typing; the server decides again at review and at send.
  useEffect(() => {
    if (draft === null) { setCheck(null); return undefined; }
    let live = true;
    const timer = setTimeout(() => {
      postJson<DraftCheck>(`${base}/draft-check`, { text: draft })
        .then((result) => { if (live) setCheck(result); })
        .catch((err: unknown) => { if (live) { const described = fail(err); if (described.kind !== 'readonly') setActionError(described); } });
    }, CHECK_DEBOUNCE_MS);
    return () => { live = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, base]);

  const edit = (next: string): void => {
    if (reviewing || sending) return;
    setText(next);
    setCleared(false);
    // Same text (e.g. a no-op change event): keep the check, or "Checking…" would stick with no new check coming.
    if (next === draft) return;
    edits.current += 1;
    setCheck(null);
    flow.edit();
  };

  /** Persists the clear the same way a send persists: a real write through the dashboard's own actions, not a client-only hide. */
  const skipAndClear = async (): Promise<void> => {
    setSkipping(true);
    setActionError(null);
    try {
      await postJson(`/api/today/clear`, { rung, personId, ...(campaignId === undefined ? {} : { campaignId }) });
      onSkip(personId);
    } catch (err) {
      setActionError(fail(err));
    } finally {
      setSkipping(false);
    }
  };

  const readAndDraft = async (): Promise<void> => {
    setBusy(true);
    setActionError(null);
    const editsAtStart = edits.current;
    try {
      const result = await postJson<ReadAndDraftResult>(`${base}/read-and-draft`, {});
      // Show the thread that was just read either way.
      setRead(result);
      const seed = draftSeed(result, editsAtStart, edits.current, flow.state.reviewing || flow.sending);
      if (seed !== null) {
        edits.current += 1;
        setText(seed.text);
        setCleared(false);
        setCheck(seed.check);
        flow.edit();
      }
    } catch (err) {
      setActionError(fail(err));
    } finally {
      setBusy(false);
    }
  };

  const gate = canReview(check, busy || reviewing);
  commands.current = {
    read: () => { if (waiting && draft === null && !busy && !readonly && !reviewing && !sending) void readAndDraft(); },
    review: () => { if (draft !== null && gate.enabled && !readonly && !reviewing && !sending) void flow.start(draft); },
    skip: () => { if (!locked && !skipping && !reviewing && !sending) void skipAndClear(); },
  };
  useEffect(() => () => { commands.current = null; }, [commands]);

  return (
    <>
      <section className="space-y-3 rounded-2xl bg-surface p-4">
        <div>
          <h2 className="text-xl font-extrabold text-ink">{title}</h2>
          <small className="text-ink-muted">{subtitle}</small>
          {score === undefined ? null : <span className="ml-2 rounded-full bg-surface-2 px-2 py-0.5 text-xs font-bold text-ink-muted">score {score}</span>}
        </div>
        {error === null ? null : <p className="text-sm text-coral-ink">{error}</p>}
        {data === null && error === null ? <p className="text-sm text-ink-muted">Loading…</p> : null}
        {convo === null ? null : <ThreadView name={title} conversation={convo} />}
        <ComposeView
          name={title}
          waiting={waiting}
          draft={draft}
          check={check}
          busy={busy || reviewing}
          editLocked={reviewing || sending}
          readonly={readonly}
          error={actionError}
          onRead={() => void readAndDraft()}
          onChange={edit}
          onWriteOwn={() => edit('')}
          onReview={() => { if (draft !== null) void flow.start(draft); }}
        >
          <button type="button" className="rounded-xl bg-surface px-3.5 py-2 text-sm font-bold text-ink disabled:opacity-50" disabled={locked || skipping} onClick={() => void skipAndClear()}>{skipping ? 'Clearing…' : 'Skip'}</button>
          {onOpenPerson === undefined ? null : <button type="button" disabled={locked} className="text-sm font-bold text-violet-ink hover:underline disabled:opacity-50" onClick={() => onOpenPerson(personId)}>Open person →</button>}
        </ComposeView>
      </section>
      <SidePane detail={data} />
      {review === null || readonly ? null : (
        <ReviewDialog review={review} sending={sending} error={reviewError} onConfirm={() => void flow.confirm()} onCancel={() => flow.cancel()} />
      )}
    </>
  );
}

export interface ComposeViewProps {
  name: string;
  /** A reply is waiting for this person. */
  waiting: boolean;
  draft: string | null;
  check: DraftCheck | null;
  checks?: readonly string[];
  busy: boolean;
  /** The message must not change right now (review requested or send in flight). */
  editLocked?: boolean;
  readonly: boolean;
  error: ActionError | null;
  onRead: () => void;
  onChange: (text: string) => void;
  onWriteOwn: () => void;
  onReview: () => void;
  children?: React.ReactNode;
}

/** The draft area: read the thread, edit, and start the review. Pure, so it renders from props. */
export function ComposeView({ name, waiting, draft, check, checks, busy, editLocked = false, readonly, error, onRead, onChange, onWriteOwn, onReview, children }: ComposeViewProps) {
  const gate = canReview(check, busy);
  return (
    <div className="rounded-xl bg-violet-soft p-3">
      <small className="text-xs font-bold text-violet-ink">{draft === null ? 'No draft yet' : 'Draft · not sent'}</small>
      {draft === null ? null : (
        <div className="mt-2">
          <DraftEditor draft={draft} onChange={onChange} check={check} readOnly={editLocked} {...(checks === undefined ? {} : { checks })} onWriteOwn={onWriteOwn} />
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {draft === null ? (
          waiting ? (
            <button type="button" disabled={busy || readonly} onClick={onRead} className="rounded-xl bg-violet px-3.5 py-2 text-sm font-bold text-on-violet disabled:cursor-not-allowed disabled:opacity-50">
              {busy ? 'Reading…' : 'Read thread and draft'}
            </button>
          ) : null
        ) : (
          <button type="button" disabled={!gate.enabled || readonly} title={gate.reason ?? undefined} onClick={onReview} className="rounded-xl bg-violet px-3.5 py-2 text-sm font-bold text-on-violet disabled:cursor-not-allowed disabled:opacity-50">Review and send</button>
        )}
        {children}
      </div>
      {draft === null && waiting ? (
        <button type="button" disabled={busy || readonly} className="mt-2 text-sm font-bold text-violet-ink hover:underline disabled:cursor-not-allowed disabled:opacity-50" onClick={onWriteOwn}>Write my own</button>
      ) : null}
      {readonly ? <p role="status" className="mt-2 text-sm text-coral-ink">{READONLY_TEXT}</p> : null}
      {readonly || draft === null || gate.reason === null || check === null ? null : <p className="mt-2 text-xs text-ink">{gate.reason}</p>}
      {error === null || readonly ? null : <p role="alert" className="mt-2 text-sm text-coral-ink">{error.text}</p>}
      <p className="mt-2 text-xs text-ink">Nothing sends until you confirm {name} in the review.</p>
    </div>
  );
}

function SidePane({ detail }: { detail: PersonDetailPayload | null }) {
  if (detail === null) return <aside className="hidden xl:block" />;
  const b = detail.scoreBreakdown;
  const parts: [string, number][] = b === null ? [] : [['Role fit', b.functionRelevance], ['Persona', b.persona], ['Degree', b.degreeBonus], ['Mutual', b.mutualBonus]];
  return (
    <aside className="space-y-4 rounded-2xl bg-surface p-4 lg:col-span-2 xl:col-span-1">
      <div>
        <h4 className="mb-1.5 text-sm font-extrabold text-ink">Why this person{b === null ? '' : ` · ${b.total}`}</h4>
        {b === null ? <p className="text-sm text-ink-muted">No score recorded.</p> : (
          <ul className="space-y-1 text-sm text-ink-muted">{parts.map(([label, value]) => <li key={label} className="flex justify-between"><span>{label}</span><b className="text-ink">{value}</b></li>)}</ul>
        )}
      </div>
      <div>
        <h4 className="mb-1.5 text-sm font-extrabold text-ink">Campaigns</h4>
        {detail.campaigns.length === 0 ? <p className="text-sm text-ink-muted">None.</p> : (
          <ul className="space-y-1 text-sm text-ink-muted">{detail.campaigns.map((c) => <li key={c.campaignId}>{c.company} · {c.roleTitle}</li>)}</ul>
        )}
      </div>
      {detail.notes === null || detail.notes === '' ? null : (
        <div><h4 className="mb-1.5 text-sm font-extrabold text-ink">Your note</h4><p className="text-sm text-ink-muted">{detail.notes}</p></div>
      )}
    </aside>
  );
}

const SENTIMENT_CHIP = { positive: 'bg-mint-soft text-mint-ink', neutral: 'bg-surface-2 text-ink-muted', negative: 'bg-coral-soft text-coral-ink' } as const;

/**
 * The conversation so far. With a saved thread it is the whole conversation as read; otherwise it is your sends plus
 * any reply known only from the inbox preview, which is marked as such since reading the whole thread marks it seen.
 * Only real messages are shown, with the overall sentiment of the thread once it has been rated.
 */
export function ThreadView({ name, conversation: convo }: { name: string; conversation: Conversation }) {
  const preview = convo.messages.some((bubble) => bubble.unopened);
  return (
    <div className="space-y-2">
      {convo.full && convo.readAt !== null ? (
        <p className="flex items-center gap-2 text-xs text-ink-muted">
          Full conversation · read {formatAge(convo.readAt, new Date())}
          {convo.sentiment === null ? null : <span className={`rounded-full px-2 py-0.5 font-bold ${SENTIMENT_CHIP[convo.sentiment]}`}>Overall: {convo.sentiment}</span>}
        </p>
      ) : null}
      {convo.messages.map((bubble) => (
        <div key={bubble.id} className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${bubble.direction === 'out' ? 'ml-auto bg-violet text-on-violet' : 'bg-surface-2 text-ink'}`}>
          <small className="block text-[11px]">
            {bubble.direction === 'out' ? 'You' : name} · {bubble.label ?? formatAge(bubble.at, new Date())}{bubble.unopened ? ' · Preview only' : ''}
          </small>
          {bubble.text}
        </div>
      ))}
      {convo.messages.length === 0 ? <p className="text-sm text-ink-muted">No messages yet.</p> : null}
      {preview ? (
        <p className="rounded-xl bg-sun-soft px-3 py-2 text-xs text-sun-ink">
          This is LinkedIn's preview of their latest message; the thread hasn't been opened. When you're ready to answer, choose “Read thread and draft”: that opens only their conversation and marks it seen.
        </p>
      ) : null}
    </div>
  );
}
