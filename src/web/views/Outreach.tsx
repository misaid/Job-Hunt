import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useEndpoint, postJson } from '@/lib/api';
import { canReview, describeActionError, CHECK_DEBOUNCE_MS, type ActionError } from '@/lib/compose';
import DraftEditor from '@/components/DraftEditor';
import ReviewDialog from '@/components/ReviewDialog';
import { Toast, type ToastMessage } from '@/components/Toast';
import { conversation, currentDraft, queueFromRungs, type Conversation, type QueueGroup } from '@/lib/outreach';
import { formatAge } from '@/lib/format';
import type { DraftCheck, PersonDetailPayload, ReadAndDraftResult, ReviewResult, SendResult, SummaryPayload } from '../../shared/api-contract';

const TONE_FLAG = { mint: 'bg-mint-soft text-mint-ink', violet: 'bg-violet-soft text-violet-ink', sun: 'bg-sun-soft text-sun-ink' } as const;

export interface OutreachProps {
  payload: SummaryPayload;
  onOpenPerson?: (personId: string) => void;
}

/** A focus inbox: the people who need you on the left, their conversation and draft in the middle, why them on the right. */
export default function Outreach({ payload, onOpenPerson }: OutreachProps) {
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [picked, setPicked] = useState<string | null>(null);
  const groups = queueFromRungs(payload.rungs, skipped);
  const all = groups.flatMap((group) => group.entries);
  const current = all.find((entry) => entry.personId === picked) ?? all[0] ?? null;
  const skip = (personId: string): void => {
    setSkipped((previous) => new Set(previous).add(personId));
    setPicked(null);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 rounded-2xl bg-surface px-4 py-2.5 text-sm text-ink-muted">
        <span><b className="mr-1 text-lg text-ink">{payload.counts.sent}</b> sent</span>
        <span><b className="mr-1 text-lg text-ink">{payload.counts.accepted}</b> accepted</span>
        <span><b className="mr-1 text-lg text-ink">{all.length}</b> need you</span>
        <span className="flex-1" />
        <span className="text-xs">Nothing sends automatically.</span>
      </div>
      {current === null ? (
        <div className="rounded-2xl bg-surface p-12 text-center">
          <div className="text-4xl text-mint-ink">✓</div>
          <h2 className="mt-2 text-xl font-extrabold text-ink">Inbox zero</h2>
          <p className="text-sm text-ink-muted">Everything that needed you is handled.</p>
        </div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-[290px_minmax(0,1fr)] xl:grid-cols-[290px_minmax(0,1fr)_280px]">
          <Queue groups={groups} currentId={current.personId} onPick={setPicked} />
          <PersonPane key={current.personId} personId={current.personId} title={current.title} subtitle={current.subtitle} score={current.score} waiting={groups.find((group) => group.entries.includes(current))?.rung === 'replied_awaiting'} onSkip={skip} onOpenPerson={onOpenPerson} />
        </div>
      )}
    </div>
  );
}

function Queue({ groups, currentId, onPick }: { groups: QueueGroup[]; currentId: string; onPick: (personId: string) => void }) {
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
                  onClick={() => onPick(entry.personId)}
                  className={`block w-full rounded-xl px-2.5 py-2 text-left ${on ? 'bg-violet-soft' : 'hover:bg-surface-2'}`}
                >
                  <b className="block truncate text-sm text-ink">{entry.title}</b>
                  <small className="block truncate text-xs text-ink-muted">{entry.subtitle}</small>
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

function PersonPane({ personId, title, subtitle, score, waiting, onSkip, onOpenPerson }: {
  personId: string; title: string; subtitle: string; score: number | undefined; waiting: boolean;
  onSkip: (personId: string) => void; onOpenPerson: ((personId: string) => void) | undefined;
}) {
  const { data, error } = useEndpoint<PersonDetailPayload>(`/api/person/${encodeURIComponent(personId)}`);
  const base = `/api/person/${encodeURIComponent(personId)}`;
  const savedDraft = data === null ? null : currentDraft(data.interactions);
  const [text, setText] = useState<string | null>(null);
  const [cleared, setCleared] = useState(false);
  const [read, setRead] = useState<ReadAndDraftResult | null>(null);
  const [check, setCheck] = useState<DraftCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [readonly, setReadonly] = useState(false);
  const [actionError, setActionError] = useState<ActionError | null>(null);
  const [review, setReview] = useState<ReviewResult | null>(null);
  const [sending, setSending] = useState(false);
  const [reviewError, setReviewError] = useState<ActionError | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const sendingRef = useRef(false);
  const dismiss = useCallback(() => setToast(null), []);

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
    setText(next);
    setCleared(false);
    setReview(null);
    setReviewError(null);
  };

  const readAndDraft = async (): Promise<void> => {
    setBusy(true);
    setActionError(null);
    try {
      const result = await postJson<ReadAndDraftResult>(`${base}/read-and-draft`, {});
      setRead(result);
      edit(result.draft);
    } catch (err) {
      setActionError(fail(err));
    } finally {
      setBusy(false);
    }
  };

  const startReview = async (): Promise<void> => {
    if (draft === null) return;
    setBusy(true);
    setActionError(null);
    try {
      setReview(await postJson<ReviewResult>(`${base}/review`, { text: draft }));
      setReviewError(null);
    } catch (err) {
      setActionError(fail(err));
    } finally {
      setBusy(false);
    }
  };

  // The only place a send starts: the confirm button of the dialog for the review on screen.
  const confirmSend = async (): Promise<void> => {
    if (review === null || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setReviewError(null);
    try {
      const result = await postJson<SendResult>(`/api/approval/${encodeURIComponent(review.approvalId)}/send`, {
        personId: review.recipient.personId,
        textHash: review.textHash,
      });
      if (result.status === 'ambiguous') {
        setReviewError({ kind: 'ambiguous', text: 'LinkedIn did not confirm the send. Do not retry this approval; check LinkedIn manually.' });
        return;
      }
      const name = review.recipient.name;
      setReview(null);
      setText(null);
      setCleared(true);
      setCheck(null);
      setToast({ id: Date.now(), text: `Sent to ${name}` });
    } catch (err) {
      const described = fail(err);
      if (described.kind === 'readonly') setReview(null);
      else setReviewError(described);
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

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
          busy={busy}
          readonly={readonly}
          error={actionError}
          onRead={() => void readAndDraft()}
          onChange={edit}
          onWriteOwn={() => edit('')}
          onReview={() => void startReview()}
        >
          <button type="button" className="rounded-xl bg-surface px-3.5 py-2 text-sm font-bold text-ink" onClick={() => onSkip(personId)}>Skip</button>
          {onOpenPerson === undefined ? null : <button type="button" className="text-sm font-bold text-violet-ink hover:underline" onClick={() => onOpenPerson(personId)}>Open person →</button>}
        </ComposeView>
      </section>
      <SidePane detail={data} />
      {review === null || readonly ? null : (
        <ReviewDialog review={review} sending={sending} error={reviewError} onConfirm={() => void confirmSend()} onCancel={() => { setReview(null); setReviewError(null); }} />
      )}
      <Toast toast={toast} onDone={dismiss} />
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
  readonly: boolean;
  error: ActionError | null;
  onRead: () => void;
  onChange: (text: string) => void;
  onWriteOwn: () => void;
  onReview: () => void;
  children?: React.ReactNode;
}

/** The draft area: read the thread, edit, and start the review. Pure, so it renders from props. */
export function ComposeView({ name, waiting, draft, check, checks, busy, readonly, error, onRead, onChange, onWriteOwn, onReview, children }: ComposeViewProps) {
  const gate = canReview(check, busy);
  return (
    <div className="rounded-xl bg-violet-soft p-3">
      <small className="text-xs font-bold text-violet-ink">{draft === null ? 'No draft yet' : 'Draft · not sent'}</small>
      {draft === null ? null : (
        <div className="mt-2">
          <DraftEditor draft={draft} onChange={onChange} check={check} {...(checks === undefined ? {} : { checks })} onWriteOwn={onWriteOwn} />
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {readonly ? null : draft === null ? (
          waiting ? (
            <button type="button" disabled={busy} onClick={onRead} className="rounded-xl bg-violet px-3.5 py-2 text-sm font-bold text-on-violet disabled:cursor-not-allowed disabled:opacity-50">
              {busy ? 'Reading…' : 'Read thread and draft'}
            </button>
          ) : null
        ) : (
          <button type="button" disabled={!gate.enabled} title={gate.reason ?? undefined} onClick={onReview} className="rounded-xl bg-violet px-3.5 py-2 text-sm font-bold text-on-violet disabled:cursor-not-allowed disabled:opacity-50">Review and send</button>
        )}
        {children}
      </div>
      {readonly ? <p className="mt-2 text-sm text-coral-ink">Start the MCP to use this</p> : null}
      {readonly || draft === null || gate.reason === null || check === null ? null : <p className="mt-2 text-xs text-ink-muted">{gate.reason}</p>}
      {error === null || readonly ? null : <p role="alert" className="mt-2 text-sm text-coral-ink">{error.text}</p>}
      <p className="mt-2 text-xs text-ink-muted">Nothing sends until you confirm {name} in the review.</p>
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
          <small className="block text-[11px] opacity-70">
            {bubble.direction === 'out' ? 'You' : name} · {bubble.label ?? formatAge(bubble.at, new Date())}{bubble.unopened ? ' · Preview only' : ''}
          </small>
          {bubble.text}
        </div>
      ))}
      {convo.messages.length === 0 ? <p className="text-sm text-ink-muted">No messages yet.</p> : null}
      {preview ? (
        <p className="rounded-xl bg-sun-soft px-3 py-2 text-xs text-sun-ink">
          This is LinkedIn's preview of their latest message; the thread hasn't been opened. When you're ready to answer, ask Claude to run check_replies for {name}: that opens only their conversation and marks it seen.
        </p>
      ) : null}
    </div>
  );
}
