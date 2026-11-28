import { Fragment, useCallback, useEffect, useReducer, useRef, useState, type Ref } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlarmClock, Check, Paperclip } from 'lucide-react';
import { ApiError, useEndpoint, postJson } from '@/lib/api';
import { useActionsAvailable } from '@/lib/actions-available';
import { browserBusyText, canReview, describeActionError, READONLY_TEXT, draftSeed, variantSeed, CHECK_DEBOUNCE_MS, ReviewFlow, type ActionError } from '@/lib/compose';
import { Segmented } from '@/components/Segmented';
import DraftEditor from '@/components/DraftEditor';
import SayHiPicker from '@/components/SayHiPicker';
import { SECONDARY_BUTTON, SnoozeGroup } from '@/components/SnoozeGroup';
import { Spinner } from '@/components/Spinner';
import ReviewDialog from '@/components/ReviewDialog';
import { Media } from '@/components/Media';
import { FitRing } from '@/components/FitRing';
import { Button } from '@/components/ui/button';
import NotificationsStrip from '@/components/NotificationsStrip';
import { Toast, type ToastMessage } from '@/components/Toast';
import { backLabel, conversation, currentDraft, isTypingTarget, nextAfter, orderFirstMessageVariants, peopleFromRungs, queueFromRungs, SNOOZE_CHOICES, stepId, triageAction, triageProgress, type Conversation, type DirectoryEntry, type DirectorySort, type QueueGroup } from '@/lib/outreach';
import { formatAge } from '@/lib/format';
import { summarizeAccepted, summarizeInbox } from '@/lib/checks';
import type { CheckAcceptedResult, CheckInboxResult, DraftCheck, PersonDetailPayload, ReadAndDraftResult, SummaryPayload, VariantDraftResult, VariantsPayload } from '../../shared/api-contract';
import type { SnoozedEntry } from '../../shared/analytics-contract';

const CHECK_FAILED_TEXT = 'Could not check the draft. Try again.';

const TONE_FLAG = { mint: 'bg-mint-soft text-mint-ink', accent: 'bg-accent text-accent-foreground', sun: 'bg-sun-soft text-sun-ink' } as const;

/** What the keyboard can ask of the open person; the pane keeps this current and Outreach calls it. */
interface PaneCommands { read: () => void; review: () => void; snooze: () => void }

/** What a person's pane keeps while you look at someone else, so typing and a generated draft are not lost. */
export interface PaneMemory { text: string | null; read: ReadAndDraftResult | null; /** The say-hi variant picked for this person, so the send still counts toward it. */ variantId?: string | null }
/** Drafts and thread reads per person. The app owns one so they outlive this view (Open person, other tabs). */
export type DraftMemory = Map<string, PaneMemory>;

/** One row of the snoozed list: who, and when they are due back. */
interface SnoozedRow { personId: string; title: string; subtitle: string; until: string }

export interface OutreachProps {
  payload: SummaryPayload;
  onOpenPerson?: (personId: string) => void;
  /** A message was sent: the owner refetches the summary so the queue and the "need you" count move on. */
  onSent?: () => void;
  /** The queue changed without a send (a snooze or its undo): refetch. Falls back to `onSent`. */
  onRefresh?: () => void;
  /** Open with this person selected (from a person's page), when they are in the queue. */
  initialPersonId?: string | null;
  /** Kept above this view so drafts survive leaving and coming back. Without it they last as long as the view. */
  memory?: DraftMemory;
  /** Triage on or off, kept above this view for the same reason. Without it the view keeps its own. */
  triage?: boolean;
  onTriageChange?: (on: boolean) => void;
  /** What holds the browser right now (the polled browser queue), or null. The checks wait while it is set; a send does not. */
  browserBusy?: string | null;
  /** A send is in flight (true) or over (false). Kept for hosts that show their own progress; navigation is never locked. */
  onSendingChange?: (sending: boolean) => void;
}

/** A focus inbox: the people who need you on the left, their conversation and draft in the middle, why them on the right. */
export default function Outreach({ payload, onOpenPerson, onSent, onRefresh, initialPersonId = null, memory: sharedMemory, triage: sharedTriage, onTriageChange, browserBusy = null, onSendingChange: reportSending }: OutreachProps) {
  // People snoozed from this screen, kept for the empty state and its Undo. The server hides them too; this hides them at once.
  const [snoozed, setSnoozed] = useState<ReadonlyMap<string, { name: string; until: string }>>(new Map());
  // People woken from the snoozed list. The server list still has them until the refetch lands.
  const [woken, setWoken] = useState<ReadonlySet<string>>(new Set());
  // Drafts and thread reads per person, so J then K does not throw away what you typed.
  const ownMemory = useRef<DraftMemory>(new Map());
  const memory = { current: sharedMemory ?? ownMemory.current };
  // After a send or a snooze the next person's heading takes focus, so a keyboard user does not start over from the header.
  const focusNext = useRef(false);
  // People sent to this session. They leave the list at once instead of waiting for the refetch; the set resets when the fresh summary arrives.
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  // People marked not reached out from this screen: they leave the list at once, before the refetch.
  const [passed, setPassed] = useState<ReadonlySet<string>>(new Set());
  const [sentTotal, setSentTotal] = useState(0);
  const [picked, setPicked] = useState<string | null>(initialPersonId);
  const [sending, setSending] = useState(false);
  // Focused is the to-do queue; All is every tracked conversation in time order, with its own search and sort.
  const [mode, setMode] = useState<'focused' | 'all'>('focused');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<DirectorySort>('recent');
  // A send is running, or its outcome is unknown or stale and the dialog is up: the open person must stay put.
  const [holding, setHolding] = useState(false);
  const [ownTriage, setOwnTriage] = useState(false);
  const triage = sharedTriage ?? ownTriage;
  const setTriage = (next: (on: boolean) => boolean): void => { const value = next(triage); setOwnTriage(value); onTriageChange?.(value); };
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [lastGenerated, setLastGenerated] = useState(payload.generatedAt);
  if (lastGenerated !== payload.generatedAt) { setLastGenerated(payload.generatedAt); setDone(new Set()); setPassed(new Set()); setWoken(new Set()); }
  const commands = useRef<PaneCommands | null>(null);
  // On a phone the All directory sits above the person pane. Keep the pane reachable when a row is picked.
  const paneRef = useRef<HTMLDivElement>(null);
  const revealPane = useRef(false);
  const dismiss = useCallback(() => setToast(null), []);
  // The send takes as long as LinkedIn does. The review dialog closes at once; this toast is the progress, and the "Sent to" toast (or the reopened dialog's error) replaces it.
  const sendingName = useRef('them');
  // The pane tells who is being sent to when the send starts, so this toast and "Sent to" use the same name.
  const onPaneSending = useCallback((next: boolean, name?: string): void => {
    if (name !== undefined) sendingName.current = name;
    setSending(next);
  }, []);
  useEffect(() => { reportSending?.(sending); }, [sending, reportSending]);
  useEffect(() => () => reportSending?.(false), [reportSending]);
  useEffect(() => {
    if (sending) setToast({ id: Date.now(), text: `Sending to ${sendingName.current}…`, kind: 'loading' });
    else setToast((shown) => (shown?.kind === 'loading' ? null : shown));
  }, [sending]);
  useEffect(() => {
    if (!revealPane.current) return;
    revealPane.current = false;
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function' || !window.matchMedia('(max-width: 1023px)').matches) return;
    paneRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [picked, mode]);
  const hidden = new Set([...snoozed.keys(), ...done, ...passed]);
  // The server list is the truth after a reload; what was just snoozed here shows at once, before the refetch.
  const snoozedRows: SnoozedRow[] = [
    ...(payload.rungs.snoozed ?? []).filter((entry: SnoozedEntry) => !woken.has(entry.personId)).map((entry): SnoozedRow => ({ personId: entry.personId, title: entry.title, subtitle: entry.subtitle, until: entry.until })),
  ];
  for (const [personId, mark] of snoozed) {
    if (!snoozedRows.some((row) => row.personId === personId)) snoozedRows.push({ personId, title: mark.name, subtitle: '', until: mark.until });
  }
  snoozedRows.sort((a, b) => (a.until < b.until ? -1 : 1));
  const groups = queueFromRungs(payload.rungs, hidden);
  const all = groups.flatMap((group) => group.entries);
  const directory = peopleFromRungs(payload.rungs, search, sort);
  const scope = mode === 'all' ? directory : all;
  const ids = scope.map((entry) => entry.personId);
  const listed = scope.find((entry) => entry.personId === picked) ?? scope[0] ?? null;
  // While a send runs or its outcome is unknown, the poll may move that person out of the queue. Keep showing them, so the pane
  // (and the locked dialog in it) is not remounted under a different person.
  const lastOpen = useRef<typeof listed>(null);
  if (!holding) lastOpen.current = listed;
  const keptId = lastOpen.current?.personId;
  const kept = holding && keptId !== undefined && !hidden.has(keptId) ? (scope.find((entry) => entry.personId === keptId) ?? lastOpen.current) : null;
  const current = kept ?? listed;
  const pickDirectory = (personId: string): void => {
    if (personId === picked) {
      if (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 1023px)').matches) {
        paneRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      }
      return;
    }
    revealPane.current = true;
    setPicked(personId);
  };
  // Pin the open person when a hold starts, so who is open no longer depends on being first in a list that keeps changing.
  useEffect(() => { if (holding && current !== null) setPicked(current.personId); }, [holding]); // eslint-disable-line react-hooks/exhaustive-deps
  // The toast lives here, not in the person pane: the sent person leaves the queue and the pane unmounts.
  const sent = (name: string, personId: string): void => {
    setToast({ id: Date.now(), text: `Sent to ${name}` });
    memory.current.delete(personId);
    focusNext.current = true;
    setDone((previous) => new Set(previous).add(personId));
    setSentTotal((count) => count + 1);
    setPicked(nextAfter(ids, personId));
    onSent?.();
  };
  const refresh = (): void => { (onRefresh ?? onSent)?.(); };
  // The two header checks. One runs at a time; the ref stops a second click in the same tick before the buttons are disabled.
  const [checking, setChecking] = useState<'inbox' | 'accepted' | null>(null);
  const [checksRefused, setChecksReadonly] = useState(false);
  // Off up front on a view-only dashboard; a read-only answer to a click still turns them off as a fallback.
  const checksReadonly = checksRefused || !useActionsAvailable();
  const checkRunning = useRef(false);
  const runCheck = async (kind: 'inbox' | 'accepted'): Promise<void> => {
    if (checkRunning.current || checksReadonly || browserBusy !== null || sending) return;
    checkRunning.current = true;
    setChecking(kind);
    try {
      const text = kind === 'inbox'
        ? summarizeInbox(await postJson<CheckInboxResult>('/api/check-inbox', {}))
        : summarizeAccepted(await postJson<CheckAcceptedResult>('/api/check-accepted', {}));
      setToast({ id: Date.now(), text });
      refresh();
    } catch (err) {
      const described = describeActionError(err);
      // No browser behind this dashboard: say so on the page and stop offering the checks. Anything else is a toast.
      if (described.kind === 'readonly') setChecksReadonly(true);
      else setToast({ id: Date.now(), text: described.text, kind: 'error' });
    } finally {
      checkRunning.current = false;
      setChecking(null);
    }
  };
  // Skip: the person is accepted but you decided not to message them, so they become not_reached_out and leave the queue.
  // From a draft row, an accepted person is cleared as accepted (which also retires the draft); anyone else just loses the draft.
  // From a replied row, the reply is marked handled, so they leave the queue until they write again.
  const skip = async (personId: string, campaignId: string | undefined, rung: string): Promise<void> => {
    const name = all.find((entry) => entry.personId === personId)?.title ?? 'This person';
    const accepted = payload.rungs.groups.find((group) => group.rung === 'accepted_not_messaged')?.entries.find((entry) => entry.personId === personId);
    if (rung === 'replied_awaiting') {
      await postJson('/api/today/clear', { rung: 'replied_awaiting', personId, ...(campaignId === undefined ? {} : { campaignId }) });
    } else if (rung === 'drafted_unsent' && accepted === undefined) {
      await postJson('/api/today/clear', { rung: 'drafted_unsent', personId, ...(campaignId === undefined ? {} : { campaignId }) });
    } else {
      const target = accepted?.campaignId ?? campaignId;
      await postJson('/api/today/clear', { rung: 'accepted_not_messaged', personId, ...(target === undefined ? {} : { campaignId: target }) });
    }
    focusNext.current = true;
    setPassed((previous) => new Set(previous).add(personId));
    setPicked(nextAfter(ids, personId));
    setToast({ id: Date.now(), text: `Skipped ${name}` });
    refresh();
  };
  const unsnooze = async (personId: string | null): Promise<void> => {
    const targets = personId === null ? snoozedRows.map((row) => row.personId) : [personId];
    try {
      await Promise.all(targets.map((id) => postJson('/api/today/unsnooze', { personId: id })));
    } catch {
      setToast({ id: Date.now(), text: 'Could not undo the snooze. Try again.', kind: 'error' });
      return;
    }
    setSnoozed((previous) => {
      const next = new Map(previous);
      for (const id of targets) next.delete(id);
      return next;
    });
    setWoken((previous) => new Set([...previous, ...targets]));
    if (personId !== null) { focusNext.current = true; setPicked(personId); }
    refresh();
  };
  const snooze = async (personId: string, days: number): Promise<void> => {
    const result = await postJson<{ until?: string }>('/api/today/snooze', { personId, days });
    const name = all.find((entry) => entry.personId === personId)?.title ?? 'This person';
    const until = result.until ?? new Date(Date.now() + days * 86_400_000).toISOString();
    focusNext.current = true;
    setWoken((previous) => { const next = new Set(previous); next.delete(personId); return next; });
    setSnoozed((previous) => new Map(previous).set(personId, { name, until }));
    setPicked(nextAfter(ids, personId));
    setToast({ id: Date.now(), text: `Snoozed ${name}, ${backLabel(until, new Date())}`, undo: () => void unsnooze(personId) });
    refresh();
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
    else commands.current?.snooze();
  };
  useEffect(() => {
    if (!triage) return undefined;
    const handler = (event: KeyboardEvent): void => onKey.current(event);
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [triage]);

  const progress = triageProgress(sentTotal + snoozed.size, all.length);
  const position = current === null ? 0 : ids.indexOf(current.personId) + 1;

  return (
    <div className="page-stack">
      <NotificationsStrip />
      <div className="surface-card page-bar gap-x-5 text-sm text-ink-muted sm:gap-x-6">
        <span title="Invites and messages"><b className="mr-1 text-lg tabular-nums text-ink">{payload.counts.sent + done.size}</b> sent<span className="sr-only"> (invites and messages)</span></span>
        <span><b className="mr-1 text-lg tabular-nums text-ink">{payload.counts.accepted}</b> accepted</span>
        {triage ? null : <span><b className="mr-1 text-lg tabular-nums text-ink">{all.length}</b> to do</span>}
        <div className="grid w-full grid-cols-2 gap-2 sm:ml-auto sm:flex sm:w-auto sm:flex-wrap sm:items-center">
        {(['inbox', 'accepted'] as const).map((kind) => (
          <Button
            key={kind}
            type="button"
            variant="soft"
            size="sm"
            disabled={checking !== null || checksReadonly || browserBusy !== null || sending}
            aria-busy={checking === kind ? true : undefined}
            // The running check is the one holding the browser: it reads "Checking…", not "busy".
            title={checksReadonly ? READONLY_TEXT : browserBusy !== null && checking !== kind ? browserBusyText(browserBusy) : undefined}
            className="disabled:pointer-events-auto disabled:cursor-not-allowed pointer-coarse:h-11"
            onClick={() => { void runCheck(kind); }}
          >
            <span key={checking === kind ? 'busy' : 'idle'} className="swap-in inline-flex items-center gap-2">{checking === kind ? <><Spinner />Checking…</> : kind === 'inbox' ? 'Check inbox' : 'Check accepted'}</span>
          </Button>
        ))}
        <Button
          type="button"
          variant={triage ? 'cta' : 'soft'}
          aria-pressed={triage}
          onClick={() => setTriage((on) => !on)}
          className="col-span-2 pointer-coarse:h-11 sm:col-auto"
        >
          Triage mode
        </Button>
        </div>
      </div>
      <div className="surface-card page-bar flex-wrap gap-x-5 text-sm text-ink-muted sm:gap-x-6">
        <Segmented label="Outreach view" value={mode} options={[['focused', 'Focused'], ['all', 'All']]} onChange={setMode} />
        {mode === 'all' ? <span className="ml-auto"><b className="mr-1 text-lg tabular-nums text-ink">{directory.length}</b> people</span> : null}
      </div>
      {checksReadonly ? <p role="status" className="text-sm text-coral-ink">{READONLY_TEXT}</p> : null}
      {current === null ? (
        <div role="status" className="enter-settle rounded-2xl bg-surface p-8 text-center ring-1 ring-line sm:p-12">
          <span className={`mx-auto flex h-14 w-14 items-center justify-center rounded-full ${snoozedRows.length > 0 ? 'bg-sun-soft text-sun-ink' : 'bg-mint-soft text-mint-ink'}`}>
            {snoozedRows.length > 0 ? <AlarmClock className="h-7 w-7" aria-hidden="true" /> : <Check className="h-7 w-7" aria-hidden="true" />}
          </span>
          <h2 className="mt-2 text-xl font-extrabold text-ink">{snoozedRows.length > 0 ? 'Nothing due' : 'Inbox zero'}</h2>
          {snoozedRows.length > 0 ? (
            <>
              <p className="text-sm text-ink-muted">{snoozedRows.length} snoozed</p>
              <SnoozedList rows={snoozedRows} onWake={(personId) => void unsnooze(personId)} className="mx-auto mt-4 max-w-md text-left" />
              <Button type="button" variant="cta" className="mt-4 px-3.5" onClick={() => void unsnooze(null)}>Wake all</Button>
            </>
          ) : null}
        </div>
      ) : (
        <>
          {triage && mode === 'focused' ? (
            <TriageBar progress={progress} sent={sentTotal} snoozedCount={snoozed.size} position={position} count={all.length} disabled={sending} onStep={(delta) => setPicked(stepId(ids, current.personId, delta))} />
          ) : null}
          {/* items-start: the queue is as tall as its content and sticks while the thread scrolls. The thread takes the rest of the
              page; the fit lives on the avatar's ring, so there is no third column. Triage keeps one readable column. */}
          <div className={triage && mode === 'focused' ? 'mx-auto grid w-full max-w-4xl grid-cols-1 items-start gap-3' : 'grid grid-cols-1 items-start gap-3 lg:grid-cols-[19rem_minmax(0,1fr)]'}>
            {mode === 'all' ? (
              <AllDirectory
                rows={directory}
                currentId={current.personId}
                search={search}
                onSearch={setSearch}
                sort={sort}
                onSort={setSort}
                onPick={pickDirectory}
              />
            ) : triage ? null : <Queue groups={groups} currentId={current.personId} onPick={setPicked} disabled={sending} snoozed={snoozedRows} onWake={(personId) => void unsnooze(personId)} />}
            <div ref={paneRef} data-person-pane className="min-w-0">
              <PersonPane key={current.personId} personId={current.personId} mediaKey={current.mediaKey} snoozedAt={current.snoozedAt} title={current.title} subtitle={current.subtitle} score={current.score} rung={current.rung} onSnooze={snooze} onSkip={current.rung === 'accepted_not_messaged' || current.rung === 'drafted_unsent' || current.rung === 'replied_awaiting' ? skip : undefined} campaignId={current.campaignId} memory={memory} focusNext={focusNext} onOpenPerson={onOpenPerson} locked={sending} onSendingChange={onPaneSending} onHoldChange={setHolding} onSent={sent} commands={commands} onToast={setToast} browserBusy={browserBusy} />
            </div>
          </div>
        </>
      )}
      <Toast toast={toast} onDone={dismiss} />
    </div>
  );
}

/** Triage header: where you are, how much is done, and the keys. The keys only move around, read and open the review. */
function TriageBar({ progress, sent, snoozedCount, position, count, disabled, onStep }: { progress: ReturnType<typeof triageProgress>; sent: number; snoozedCount: number; position: number; count: number; disabled: boolean; onStep: (delta: 1 | -1) => void }) {
  return (
    <div className="pane-swap surface-card space-y-2 rounded-2xl bg-surface px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-ink">
        <b className="tabular-nums">{count} to go</b>
        <span className="tabular-nums text-ink-muted">{sent} sent, {snoozedCount} snoozed</span>
        <span className="tabular-nums text-ink-muted">Person {position} of {count}</span>
        <span className="hidden flex-1 sm:block" />
        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
          <button type="button" disabled={disabled || position <= 1} onClick={() => onStep(-1)} className="min-h-6 rounded-lg bg-surface-2 px-2.5 py-1 text-xs font-bold text-ink disabled:opacity-50 pointer-coarse:min-h-11" aria-keyshortcuts="K">Back<span className="hidden sm:inline"> (K)</span></button>
          <button type="button" disabled={disabled || position >= count} onClick={() => onStep(1)} className="min-h-6 rounded-lg bg-surface-2 px-2.5 py-1 text-xs font-bold text-ink disabled:opacity-50 pointer-coarse:min-h-11" aria-keyshortcuts="J">Next<span className="hidden sm:inline"> (J)</span></button>
        </div>
      </div>
      <div role="progressbar" aria-label="Triage progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent} className="h-2 overflow-hidden rounded-full bg-surface-2">
        <div className="h-full rounded-full bg-primary transition-[width] duration-300 ease-[var(--ease-out)]" style={{ width: `${progress.percent}%` }} />
      </div>
    </div>
  );
}

function SnoozedList({ rows, onWake, className = '' }: { rows: readonly SnoozedRow[]; onWake: (personId: string) => void; className?: string }) {
  return (
    <ul className={`space-y-1 ${className}`}>
      {rows.map((row) => (
        <li key={row.personId} className="flex items-center gap-2 rounded-xl bg-surface-2 px-2.5 py-1.5">
          <span className="min-w-0 flex-1">
            <b className="block truncate text-sm text-ink">{row.title}</b>
            <small className="block truncate text-xs text-ink-muted">{backLabel(row.until, new Date())}</small>
          </span>
          <button type="button" aria-label={`Wake ${row.title} now`} className="min-h-6 shrink-0 rounded-lg bg-accent px-2.5 py-1 text-xs font-bold text-accent-foreground pointer-coarse:min-h-11 pointer-coarse:px-3.5" onClick={() => onWake(row.personId)}>Wake now</button>
        </li>
      ))}
    </ul>
  );
}

/**
 * Every tracked conversation, newest first unless the reader asks otherwise. Same left column as the queue at desktop
 * widths; on a phone it is a plain vertical list, since swiping here would hide the search and sort controls.
 */
function AllDirectory({ rows, currentId, search, onSearch, sort, onSort, onPick }: {
  rows: readonly DirectoryEntry[]; currentId: string; search: string; onSearch: (value: string) => void;
  sort: DirectorySort; onSort: (value: DirectorySort) => void; onPick: (personId: string) => void;
}) {
  const input = 'min-h-9 w-full rounded-lg border border-line bg-surface-2 px-2.5 text-sm text-ink outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11';
  return (
    <aside aria-label="All conversations" className="surface-card min-w-0 rounded-2xl bg-surface p-2 lg:sticky lg:top-[calc(var(--jh-sticky-top)+0.25rem)] lg:max-h-[calc(100dvh-var(--jh-sticky-top)-1.5rem)] lg:overflow-y-auto">
      <div className="space-y-2 px-1 pb-2 pt-1">
        <input type="search" aria-label="Search people" placeholder="Search people" value={search} onChange={(event) => onSearch(event.target.value)} className={input} />
        <select aria-label="Sort people" value={sort} onChange={(event) => onSort(event.target.value as DirectorySort)} className={input}>
          <option value="recent">Most recent</option>
          <option value="oldest">Oldest first</option>
          <option value="needs-reply">Needs reply</option>
        </select>
      </div>
      {rows.length === 0 ? <p className="px-2 py-4 text-sm text-ink-muted">No people match that search.</p> : null}
      <ul className="space-y-1">
        {rows.map((row) => (
          <li key={row.personId} data-directory-row>
            <button
              type="button"
              aria-label={`Open conversation with ${row.title}`}
              aria-current={currentId === row.personId ? 'true' : undefined}
              onClick={() => onPick(row.personId)}
              className={`pick-row block w-full rounded-xl px-2.5 py-2 text-left ${currentId === row.personId ? 'bg-accent' : 'hover:bg-surface-2'}`}
            >
              <b className="block truncate text-sm text-ink">{row.title}</b>
              <small className="block truncate text-xs text-ink-muted">{row.subtitle}</small>
              <span className="mt-1 flex items-center gap-2 text-[11px] font-bold text-ink-muted">
                <span className="rounded-full bg-surface-2 px-2 py-0.5">{row.groupLabel}</span>
                <span>{formatAge(row.at, new Date())}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}

/**
 * The people who need you. From `lg` up it is the left column; below that it is one swipeable row, so the person you are
 * working on stays on the first screen instead of sitting under a list that scrolls inside the page.
 */
function Queue({ groups, currentId, onPick, disabled, snoozed, onWake }: { groups: QueueGroup[]; currentId: string; onPick: (personId: string) => void; disabled: boolean; snoozed: readonly SnoozedRow[]; onWake: (personId: string) => void }) {
  const strip = useRef<HTMLDivElement>(null);
  // The open person scrolls into view in the row; a no-op wherever the list is vertical.
  useEffect(() => {
    const node = strip.current;
    const open = node?.querySelector<HTMLElement>('[aria-current="true"]');
    if (node === null || node === undefined || open === null || open === undefined || node.scrollWidth <= node.clientWidth || typeof node.scrollTo !== 'function') return;
    node.scrollTo({ left: Math.max(0, open.offsetLeft - node.offsetLeft - 8), behavior: 'smooth' });
  }, [currentId]);
  return (
    <aside aria-label="People who need you" className="surface-card min-w-0 rounded-2xl bg-surface p-2 lg:sticky lg:top-[calc(var(--jh-sticky-top)+0.25rem)] lg:max-h-[calc(100dvh-var(--jh-sticky-top)-1.5rem)] lg:overflow-y-auto">
      <div ref={strip} className="flex snap-x snap-mandatory gap-4 overflow-x-auto overscroll-x-contain pb-1 [scrollbar-width:none] lg:block lg:space-y-3 lg:overflow-visible lg:pb-0 [&::-webkit-scrollbar]:hidden">
        {groups.map((group) => (
          <div key={group.id} className="flex shrink-0 flex-col lg:block">
            <div className="mb-1.5 flex items-center justify-between gap-2 px-2 pt-1 text-sm font-bold text-ink"><span>{group.label}</span><span className="rounded-full bg-surface-2 px-2 text-xs font-semibold leading-5 tabular-nums text-ink-muted">{group.entries.length}</span></div>
            <div className="flex gap-1.5 lg:block">
              <AnimatePresence initial={false}>
                {group.entries.map((entry) => {
                  const on = entry.personId === currentId;
                  return (
                    // The row animates on the wrapper; the button inside stays a plain element, so its
                    // CSS press transition never fights motion's inline transform.
                    <motion.div key={entry.personId} layout initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, x: 60 }} className="w-[13.5rem] shrink-0 snap-start scroll-ml-2 lg:w-auto">
                      <button
                        type="button"
                        aria-current={on ? 'true' : undefined}
                        disabled={disabled}
                        title={disabled ? 'Wait for the send to finish' : undefined}
                        onClick={() => onPick(entry.personId)}
                        className={`pick-row block h-full w-full rounded-xl px-2.5 py-2.5 text-left ${on ? 'bg-accent' : 'bg-surface-2/60 hover:bg-surface-2 lg:bg-transparent lg:hover:bg-surface-2'}`}
                      >
                        <span className="flex items-center gap-2.5">
                          <FitRing fit={entry.score ?? null} size={36}><Media kind="person" mediaKey={entry.mediaKey} label={entry.title} className="h-9 w-9" /></FitRing>
                          <span className="min-w-0 flex-1">
                            <b className="block truncate text-sm text-ink">{entry.title}</b>
                            <small className={`block truncate text-xs ${on ? 'text-ink' : 'text-ink-muted'}`}>{entry.subtitle}</small>
                          </span>
                        </span>
                        {entry.detail === undefined && entry.snoozedAt === undefined ? null : (
                          <span className="mt-1.5 flex flex-wrap gap-1 pl-[3.375rem]">
                            {entry.detail === undefined ? null : <small className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-bold leading-4 ${TONE_FLAG[group.tone]}`}>{entry.detail}</small>}
                            {entry.snoozedAt === undefined ? null : <small className="inline-block rounded-full bg-sun-soft px-2 py-0.5 text-[11px] font-bold leading-4 text-sun-ink">{snoozedLabel(entry.snoozedAt)}</small>}
                          </span>
                        )}
                      </button>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
          </div>
        ))}
      </div>
      {snoozed.length === 0 ? null : (
        <details className="mt-2 px-1 lg:mt-3">
          <summary className="cursor-pointer px-1 py-2 text-sm font-bold text-ink-muted pointer-coarse:py-3 lg:py-1 lg:pointer-coarse:py-3">Snoozed ({snoozed.length})</summary>
          <SnoozedList rows={snoozed} onWake={onWake} className="mt-1" />
        </details>
      )}
    </aside>
  );
}

function PersonPane({ personId, mediaKey, title, subtitle, score, rung, snoozedAt, onSnooze, onSkip, campaignId, memory, focusNext, onOpenPerson, locked, onSendingChange, onHoldChange, onSent, commands, onToast, browserBusy }: {
  /** What holds the browser, or null: Read thread and draft waits for it. */
  browserBusy: string | null;
  /** Speaks through Outreach's toast, which carries the Undo when a pick replaces the owner's text. */
  onToast: (toast: ToastMessage) => void;
  personId: string; mediaKey: string | null; snoozedAt: string | undefined; memory: { current: Map<string, PaneMemory> }; focusNext: { current: boolean }; title: string; subtitle: string; score: number | undefined; rung: QueueGroup['rung']; locked: boolean; onSendingChange: (sending: boolean, name?: string) => void; onHoldChange: (holding: boolean) => void; onSent: (name: string, personId: string) => void; commands: { current: PaneCommands | null };
  onSnooze: (personId: string, days: number) => Promise<void>; onSkip: ((personId: string, campaignId: string | undefined, rung: string) => Promise<void>) | undefined; campaignId: string | undefined; onOpenPerson: ((personId: string) => void) | undefined;
}) {
  const waiting = rung === 'replied_awaiting';
  const { data, error, reload } = useEndpoint<PersonDetailPayload>(`/api/person/${encodeURIComponent(personId)}`);
  const base = `/api/person/${encodeURIComponent(personId)}`;
  const savedDraft = data === null ? null : currentDraft(data.interactions);
  const kept = memory.current.get(personId);
  const [text, setText] = useState<string | null>(kept?.text ?? null);
  const [cleared, setCleared] = useState(false);
  const [read, setRead] = useState<ReadAndDraftResult | null>(kept?.read ?? null);
  /** The say-hi variant the draft came from. Kept while the text is edited, dropped by "Write my own", sent with the review. */
  const [variantId, setVariantId] = useState<string | null>(kept?.variantId ?? null);
  /** The variant whose answer last landed in the editor. The radio and the review always fall back to it, never to a pick that did not land. */
  const seededId = useRef<string | null>(kept?.variantId ?? null);
  /** The text that answer put in the editor. Editor text that differs from it is the owner's, and replacing it offers an Undo. */
  const seededText = useRef<string | null>(null);
  /** Bumped when `seededId` changes, so the memory effect re-runs even when nothing else did. */
  const [seededTick, bumpSeeded] = useReducer((n: number) => n + 1, 0);
  const [filling, setFilling] = useState(false);
  const [personalizing, setPersonalizing] = useState(false);
  const [fillNote, setFillNote] = useState<string | null>(null);
  /** The text of a Claude draft that failed the humanizer pass; the note shows only while the editor still holds exactly this. */
  const [unhumanizedText, setUnhumanizedText] = useState<string | null>(null);
  const [unfilled, setUnfilled] = useState<readonly string[]>([]);
  const [pickerReady, setPickerReady] = useState(false);
  /** Only the newest pick or Personalize may land; an older answer is dropped. */
  const fillSeq = useRef(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const reviewButton = useRef<HTMLButtonElement>(null);
  // Remember the variant that filled the text, not a pick still waiting for its answer: leaving the person drops that answer.
  useEffect(() => { if (!cleared) memory.current.set(personId, { text, read, variantId: seededId.current }); }, [memory, personId, text, cleared, read, variantId, seededTick]);
  useEffect(() => {
    if (!focusNext.current) return;
    focusNext.current = false;
    headingRef.current?.focus();
  }, [focusNext]);
  const [check, setCheck] = useState<DraftCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [snoozing, setSnoozing] = useState(false);
  const [refusedReadonly, setReadonly] = useState(false);
  // View-only up front when the server has no actions; a read-only answer still flips it as a fallback.
  const actionsAvailable = useActionsAvailable();
  const readonly = refusedReadonly || !actionsAvailable;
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
        setText(null); setCleared(true); setCheck(null); setVariantId(null); seededId.current = null;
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
  // The name is the review's recipient, the same one "Sent to" will use.
  useEffect(() => { onSendingChange(sending, flow.state.review?.recipient.name); }, [sending, onSendingChange]); // eslint-disable-line react-hooks/exhaustive-deps
  // This pane can disappear mid-send (the queue moves on); never leave the queue locked behind it.
  useEffect(() => () => onSendingChange(false), [onSendingChange]);
  // An unconfirmed or stale outcome keeps this person open (its dialog is up) until the owner closes it.
  const holding = sending || flow.state.locked;
  useEffect(() => { onHoldChange(holding); }, [holding, onHoldChange]);
  useEffect(() => () => onHoldChange(false), [onHoldChange]);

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
    if (draft === null || !actionsAvailable) { setCheck(null); return undefined; }
    let live = true;
    const timer = setTimeout(() => {
      postJson<DraftCheck>(`${base}/draft-check`, { text: draft })
        .then((result) => { if (live) { setCheck(result); setActionError((previous) => (previous?.text === CHECK_FAILED_TEXT ? null : previous)); } })
        .catch((err: unknown) => {
          if (!live) return;
          const described = fail(err);
          if (described.kind === 'readonly') return;
          // A dropped connection reads "Failed to fetch" in the browser; the owner needs the fix, not the raw string.
          setActionError(err instanceof ApiError ? described : { kind: 'other', text: CHECK_FAILED_TEXT });
        });
    }, CHECK_DEBOUNCE_MS);
    return () => { live = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, base, actionsAvailable]);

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

  const snoozeFor = async (days: number): Promise<void> => {
    setSnoozing(true);
    setActionError(null);
    try {
      await onSnooze(personId, days);
    } catch (err) {
      setActionError(fail(err));
    } finally {
      setSnoozing(false);
    }
  };

  const skipPerson = async (): Promise<void> => {
    if (onSkip === undefined) return;
    setSnoozing(true);
    setActionError(null);
    try {
      await onSkip(personId, campaignId, rung);
    } catch (err) {
      setActionError(fail(err));
    } finally {
      setSnoozing(false);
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
        setUnhumanizedText(result.humanized ? null : seed.text);
        flow.edit();
      }
    } catch (err) {
      setActionError(fail(err));
    } finally {
      setBusy(false);
    }
  };

  /** Fill the picked variant (or have Claude personalize it) into the editor. Typing since the request started wins over the answer. */
  const fillFrom = async (path: 'variant-draft' | 'personalize', id: string): Promise<void> => {
    const seq = ++fillSeq.current;
    const editsAtStart = edits.current;
    setActionError(null);
    setFillNote(null);
    setFilling(path === 'variant-draft');
    setPersonalizing(path === 'personalize');
    // What is on screen now, so an answer that replaces the owner's own text can be undone.
    const before = { text: draft, variantId: seededId.current, seededText: seededText.current, unfilled };
    // Personalize reworks what the owner has in the editor (hand-filled tokens included), not the bare template.
    const ownText = path === 'personalize' && draft !== null && draft.trim() !== '' ? { text: draft } : {};
    try {
      const result = await postJson<VariantDraftResult>(`${base}/${path}`, { variantId: id, ...ownText, ...(campaignId === undefined ? {} : { campaignId }) });
      if (seq !== fillSeq.current) return;
      const seed = variantSeed(result, editsAtStart, edits.current, flow.state.reviewing || flow.sending);
      if (seed === null) {
        // The answer was dropped: the text is still whatever last landed (plus the owner's edits), so the radio goes back to that.
        setVariantId(seededId.current);
        setFillNote('Your edits were kept');
      } else {
        const ownersText = before.text !== null && before.text.trim() !== '' && before.text !== before.seededText;
        if (ownersText) onToast({ id: Date.now(), text: `Replaced your text with ${result.code}`, undo: () => restore(before) });
        seededText.current = seed.text;
        seededId.current = id;
        bumpSeeded();
        setVariantId(id);
        edits.current += 1;
        setText(seed.text);
        setCleared(false);
        setCheck(seed.check);
        setUnfilled(result.unfilled);
        setFillNote(path === 'personalize' ? `Personalized from ${result.code}` : `Filled from ${result.code}`);
        setUnhumanizedText(result.humanized === false ? seed.text : null);
        flow.edit();
      }
    } catch (err) {
      if (seq === fillSeq.current) {
        setActionError(fail(err));
        // A pick that did not fill anything is not a pick.
        setVariantId(seededId.current);
      }
    } finally {
      if (seq === fillSeq.current) { setFilling(false); setPersonalizing(false); }
    }
  };
  /** Undo of a replacement: the owner's text, and the variant it came from, come back. Anything still on its way is dropped. */
  const restore = (previous: { text: string | null; variantId: string | null; seededText: string | null; unfilled: readonly string[] }): void => {
    if (flow.state.reviewing || flow.sending) return;
    fillSeq.current += 1;
    seededId.current = previous.variantId;
    seededText.current = previous.seededText;
    bumpSeeded();
    setVariantId(previous.variantId); setFilling(false); setPersonalizing(false); setFillNote(null); setUnfilled(previous.unfilled);
    edits.current += 1;
    setText(previous.text);
    setCleared(false);
    setCheck(null);
    flow.edit();
  };
  const pickVariant = (id: string): void => {
    if (reviewing || sending || readonly) return;
    setVariantId(id);
    void fillFrom('variant-draft', id);
  };
  const personalize = (): void => {
    if (variantId === null || reviewing || sending || readonly) return;
    void fillFrom('personalize', variantId);
  };
  /** "Write my own" / "Clear and start over": the text becomes the owner's, so the variant, any answer still on its way and the fill notes go too, and a saved draft is deleted. */
  const writeOwn = async (): Promise<void> => {
    if (reviewing || sending) return;
    // A saved draft is deleted, not just hidden: the server drops it and cancels any approval still waiting on it.
    if (savedDraft !== null) {
      try {
        await postJson('/api/today/clear', { rung: 'drafted_unsent', personId, ...(campaignId === undefined ? {} : { campaignId }) });
      } catch (err) {
        setActionError(fail(err));
        return;
      }
      reload();
    }
    fillSeq.current += 1;
    seededId.current = null;
    seededText.current = null;
    bumpSeeded();
    setVariantId(null); setFilling(false); setPersonalizing(false); setFillNote(null); setUnfilled([]);
    edit('');
  };
  // The variant whose answer is in the editor, never a pick still on its way: the send must count toward the text it carries.
  const startReview = (): void => { if (draft !== null) void flow.start(draft, seededId.current ?? undefined); };

  // Eligible for someone accepted who has nothing to say yet, or whose saved draft the owner has not touched (picking a variant then replaces it). Typing over a saved draft, or starting their own text, takes the picker away.
  const untouchedSaved = savedDraft !== null && variantId === null && (text === null || text === savedDraft.text);
  const pickerEligible = rung === 'accepted_not_messaged' && data !== null && !cleared && (untouchedSaved || draft === null || draft.trim() === '' || variantId !== null);
  const stillOpen = unfilled.filter((token) => draft !== null && draft.includes(token));

  // A pick or a Personalize on its way is about to change the text: no review until it lands.
  const gate = canReview(check, busy || reviewing || sending || filling || personalizing);
  commands.current = {
    read: () => { if (waiting && draft === null && !busy && !readonly && browserBusy === null && !reviewing && !sending) void readAndDraft(); },
    review: () => { if (draft !== null && gate.enabled && !readonly && !reviewing && !sending) startReview(); },
    snooze: () => { if (!locked && !snoozing && !reviewing && !sending) void snoozeFor(SNOOZE_CHOICES[0].days); },
  };
  useEffect(() => () => { commands.current = null; }, [commands]);

  const fit = data?.scoreBreakdown?.total ?? score ?? null;
  const campaigns = data?.campaigns ?? [];
  const note = data?.notes === null || data?.notes === undefined || data.notes.trim() === '' ? null : data.notes;
  const campaignLine = campaigns.length === 0 ? null : `${campaigns[0]!.company} · ${campaigns[0]!.roleTitle}${campaigns.length > 1 ? ` · +${campaigns.length - 1} more` : ''}`;

  return (
    <>
      <section className="surface-card card-pad min-w-0 space-y-3 rounded-2xl bg-surface">
        <div className="flex min-w-0 items-start gap-3 border-b border-line pb-3">
          <FitRing fit={fit} size={48}><Media kind="person" mediaKey={mediaKey} label={title} className="h-12 w-12 text-base" /></FitRing>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-start gap-3">
              <h2 ref={headingRef} tabIndex={-1} className="min-w-0 flex-1 break-words text-xl font-extrabold leading-tight text-ink outline-none">{title}</h2>
              {/* Going to the person is navigation, so it sits with their name instead of among the actions on them. */}
              {onOpenPerson === undefined ? null : <button type="button" disabled={locked} className="-mr-1 inline-flex h-7 flex-none items-center rounded-md px-1 text-sm font-bold text-accent-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 [@media(hover:hover)_and_(pointer:fine)]:hover:underline pointer-coarse:h-11" onClick={() => onOpenPerson(personId)}>Open person →</button>}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
              <small className="min-w-0 break-words text-ink-muted">{subtitle}</small>
              {snoozedAt === undefined ? null : <span className="rounded-full bg-sun-soft px-2 py-0.5 text-xs font-bold text-sun-ink">{snoozedLabel(snoozedAt)}</span>}
            </div>
            {/* The campaign this person came from: one quiet line, now that the side card is gone. */}
            {campaignLine === null ? null : <p data-campaign-line className="mt-0.5 truncate text-xs text-ink-muted">{campaignLine}</p>}
            {/* Your own note on this person, the context you wrote down, kept in view while drafting (two lines, the rest on hover). */}
            {note === null ? null : <p data-person-note title={note} className="mt-1.5 line-clamp-2 rounded-lg bg-surface-2 px-2 py-1 text-xs text-ink-muted"><span className="font-bold text-ink">Your note</span> {note}</p>}
          </div>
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
          filling={filling || personalizing}
          editLocked={reviewing || sending}
          readonly={readonly}
          browserBusy={browserBusy}
          error={actionError}
          onRead={() => void readAndDraft()}
          onChange={edit}
          onWriteOwn={writeOwn}
          onReview={startReview}
          reviewRef={reviewButton}
          pickerReady={pickerReady}
          notHumanized={draft !== null && draft === unhumanizedText}
          picker={pickerEligible ? (
            <SayHiSlot
              selected={variantId}
              busy={reviewing || sending || personalizing}
              readonly={readonly}
              personalizing={personalizing}
              onPick={pickVariant}
              onPersonalize={personalize}
              onReady={setPickerReady}
            >
              {filling ? <p>Filling…</p> : null}
              {!filling && !personalizing && fillNote !== null ? <p>{fillNote}</p> : null}
              {stillOpen.length === 0 ? null : <p className="font-bold text-coral-ink">Fill in {stillOpen.join(' and ')} before sending</p>}
            </SayHiSlot>
          ) : undefined}
        >
          <SnoozeGroup disabled={locked || snoozing || reviewing || sending} onSnooze={(days) => void snoozeFor(days)} />
          {onSkip === undefined ? null : <button type="button" className={SECONDARY_BUTTON} disabled={locked || snoozing || reviewing || sending} onClick={() => void skipPerson()}>Skip</button>}
        </ComposeView>
      </section>
      <AnimatePresence>
        {/* A send in flight closes the dialog: the toast shows the progress, and a failure brings the dialog back with its error. */}
        {review === null || readonly || sending ? null : (
          <ReviewDialog key="review" review={review} sending={sending} error={reviewError} onConfirm={() => void flow.confirm()} onCancel={() => { flow.cancel(); setTimeout(() => reviewButton.current?.focus(), 0); }} />
        )}
      </AnimatePresence>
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
  /** A pick or a Personalize is about to replace the text: Review waits for it. */
  filling?: boolean;
  readonly: boolean;
  /** What holds the browser, or null. Read thread and draft needs the browser and waits; Review and send does not. */
  browserBusy?: string | null;
  error: ActionError | null;
  onRead: () => void;
  onChange: (text: string) => void;
  onWriteOwn: () => void;
  onReview: () => void;
  /** Lets the owner put focus back on "Review and send" when the review closes. */
  reviewRef?: Ref<HTMLButtonElement>;
  /** The say-hi variant picker, for an accepted person with nothing prepared. */
  picker?: React.ReactNode;
  /** The picker has variants to show, so the empty-state hint points at them. */
  pickerReady?: boolean;
  /** Claude's draft failed the humanizer pass: it is shown as it came, and sending it unchanged is refused. */
  notHumanized?: boolean;
  children?: React.ReactNode;
}

/** The draft area: read the thread, edit, and start the review. Pure, so it renders from props. */
export function ComposeView({ name, waiting, draft, check, checks, busy, editLocked = false, filling = false, readonly, browserBusy = null, error, onRead, onChange, onWriteOwn, onReview, reviewRef, picker, pickerReady = false, notHumanized = false, children }: ComposeViewProps) {
  const gate = canReview(check, busy || filling || editLocked);
  return (
    <div className="rounded-xl border border-line bg-surface-2/60 p-3 sm:p-3.5">
      <small className="inline-flex items-center gap-1.5 text-xs font-bold text-ink"><span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${draft === null ? 'bg-ink-muted' : 'bg-sun-ink'}`} />{draft === null ? 'No draft' : 'Draft · not sent'}</small>
      {picker === undefined ? null : <div className="mt-2">{picker}</div>}
      {draft === null ? null : (
        <div className="pane-swap mt-2">
          <DraftEditor draft={draft} onChange={onChange} check={check} readOnly={editLocked} {...(checks === undefined ? {} : { checks })} onWriteOwn={onWriteOwn} />
          {notHumanized ? <p role="status" className="pane-swap mt-2 text-xs text-coral-ink">Not humanized: the humanizer pass failed. Edit it before sending; unchanged, it is refused.</p> : null}
        </div>
      )}
      <div className={`${picker !== undefined && draft === null ? 'mt-1' : 'mt-3'} flex flex-wrap items-center gap-2 [&>button:first-child]:max-sm:flex-1`}>
        {draft === null ? (
          waiting ? (
            <Button type="button" variant="cta" disabled={busy || readonly || (browserBusy !== null && !busy)} title={readonly ? READONLY_TEXT : browserBusy !== null && !busy ? browserBusyText(browserBusy) : undefined} onClick={onRead} className="px-3.5 disabled:pointer-events-auto disabled:cursor-not-allowed disabled:hover:bg-primary pointer-coarse:h-11">
              <span key={busy ? 'busy' : 'idle'} className="swap-in">{busy ? 'Reading…' : 'Read thread and draft'}</span>
            </Button>
          ) : null
        ) : (
          <Button ref={reviewRef} type="button" variant="cta" disabled={!gate.enabled || readonly} title={readonly ? READONLY_TEXT : gate.reason ?? undefined} onClick={onReview} className="px-3.5 disabled:pointer-events-auto disabled:cursor-not-allowed disabled:hover:bg-primary pointer-coarse:h-11">Review and send</Button>
        )}
        {draft === null ? (
          <button type="button" disabled={busy || readonly} className="inline-flex h-8 items-center rounded-lg text-sm font-bold text-accent-foreground hover:underline disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:h-11" onClick={onWriteOwn}>Write my own</button>
        ) : null}
      </div>
      {children === undefined || children === null ? null : <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-2 border-t border-line pt-3">{children}</div>}
      {draft === null && !waiting && !pickerReady ? <p className="mt-1 text-xs text-ink">Ask your assistant to prepare a first message.</p> : null}
      {readonly ? <p role="status" className="mt-2 text-sm text-coral-ink">{READONLY_TEXT}</p> : null}
      {readonly || draft === null || draft.trim() === '' || gate.reason === null || check === null ? null : <p className="pane-swap mt-2 text-xs text-ink">{gate.reason}</p>}
      {error === null || readonly ? null : <p role="alert" className="pane-swap mt-2 text-sm text-coral-ink">{error.text}</p>}
      {/* Only with a draft on screen: before there is one, nothing could be sent anyway. */}
      {draft === null ? null : <p className="mt-2 text-xs text-ink-muted">Nothing sends until you confirm {name} in the review.</p>}
    </div>
  );
}

/** The variants as last fetched, so a person's pane can draw the picker on its first render. */
let lastVariants: VariantsPayload | null = null;

/**
 * The picker and its status line. It lives in its own component so the variants are fetched only while the picker
 * can be shown: the hook cannot be called conditionally in the pane. The status region is always in the page, so a
 * screen reader hears what is added to it.
 */
function SayHiSlot({ children, onReady, ...picker }: Omit<React.ComponentProps<typeof SayHiPicker>, 'variants'> & { children: React.ReactNode; onReady: (ready: boolean) => void }) {
  const { data } = useEndpoint<VariantsPayload>('/api/variants');
  // The pane remounts for every person, and each mount used to wait for its own fetch before the picker could draw.
  // The last answer is shown at once and the fetch only refreshes it.
  if (data !== null) lastVariants = data;
  const variants = orderFirstMessageVariants((data ?? lastVariants)?.variants ?? []);
  const ready = variants.length > 0;
  useEffect(() => {
    onReady(ready);
    return () => onReady(false);
  }, [ready, onReady]);
  if (!ready) return null;
  return (
    <div>
      <SayHiPicker variants={variants} {...picker} />
      {/* Always in the page so a screen reader hears what is added; it takes no room while empty. */}
      <div aria-live="polite" className="mt-2 space-y-0.5 text-xs text-ink empty:mt-0">{children}</div>
    </div>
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
  // The bubbles sit in a window that grows with the screen (a floor and a ceiling), so the actions under it stay on the first
  // screen; it opens on the newest. Once there is more above, the top edge fades instead of cutting a bubble mid-line.
  const windowRef = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const count = convo.messages.length;
  useEffect(() => {
    const el = windowRef.current;
    if (el === null) return;
    el.scrollTop = el.scrollHeight;
    setMore(el.scrollTop > 0);
  }, [count]);
  // A saved thread with no messages is a read that never synced, not a conversation that was read in full.
  const notSynced = convo.full && convo.messages.length === 0;
  let day: string | undefined;
  return (
    <div className="space-y-2">
      {convo.full && convo.readAt !== null && !notSynced ? (
        <p className="flex items-center gap-2 text-xs text-ink-muted">
          Full conversation · read {formatAge(convo.readAt, new Date())}
          {convo.sentiment === null ? null : <span className={`rounded-full px-2 py-0.5 font-bold ${SENTIMENT_CHIP[convo.sentiment]}`}>Overall: {convo.sentiment}</span>}
        </p>
      ) : null}
      {count === 0 ? (
        <p className="text-sm text-ink-muted">{notSynced ? 'Not synced from LinkedIn yet.' : 'No messages.'}</p>
      ) : (
        <div ref={windowRef} role="log" aria-label={`Conversation with ${name}`} tabIndex={0} data-more={more} onScroll={(event) => setMore(event.currentTarget.scrollTop > 0)} className="thread-window max-h-[clamp(12rem,calc(100dvh-36rem),40rem)] space-y-2 overflow-y-auto overscroll-contain">
          {convo.messages.map((bubble) => {
            // One heading per run of the same LinkedIn day. A message without a day label (a legacy one) starts no heading and does not end a run.
            const heading = bubble.dayLabel !== undefined && bubble.dayLabel !== day ? bubble.dayLabel : null;
            if (bubble.dayLabel !== undefined) day = bubble.dayLabel;
            const sentFrom = bubble.direction !== 'out' ? null : bubble.source === 'app' ? (bubble.unconfirmed === true ? 'Sent, not confirmed' : 'Sent from the app') : bubble.source === 'linkedin' ? 'Sent on LinkedIn' : null;
            return (
              <Fragment key={bubble.id}>
                {heading === null ? null : <h4 className="pt-1 text-center text-[11px] font-bold uppercase tracking-wide text-ink-muted">{heading}</h4>}
                {bubble.gapBefore === true ? <p className="text-center text-xs text-ink-muted">Earlier history not loaded</p> : null}
                <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${bubble.direction === 'out' ? 'ml-auto bg-primary text-primary-foreground' : 'bg-surface-2 text-ink'}`}>
                  <small className="block text-[11px]">
                    {bubble.direction === 'out' ? 'You' : name} · {bubble.label ?? formatAge(bubble.at, new Date())}{sentFrom === null ? '' : ` · ${sentFrom}`}{bubble.unopened ? ' · Preview only' : ''}
                  </small>
                  {bubble.text}
                  {bubble.attachments === undefined ? null : (
                    <span className="mt-1 flex flex-wrap gap-1">
                      {bubble.attachments.map((file, index) => (
                        <span key={`${file.name}-${index}`} title={file.name} className="inline-flex max-w-full items-center gap-1 rounded-full bg-black/10 px-2 py-0.5 text-[11px] font-bold">
                          <Paperclip className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span className="truncate">{file.name}</span>
                        </span>
                      ))}
                    </span>
                  )}
                </div>
              </Fragment>
            );
          })}
        </div>
      )}
      {preview ? (
        <p className="rounded-xl bg-sun-soft px-3 py-2 text-xs text-sun-ink">
          Read thread and draft opens the conversation and marks it seen.
        </p>
      ) : null}
    </div>
  );
}

/** "Snoozed from Tue": the weekday keeps it short, and the tag stays for two weeks after the snooze ends. */
function snoozedLabel(at: string): string {
  return `Snoozed from ${new Date(at).toLocaleDateString('en-US', { weekday: 'short' })}`;
}
