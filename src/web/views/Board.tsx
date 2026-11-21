import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { Clock } from 'lucide-react';
import { JobCard } from '@/components/JobCard';
import { Segmented } from '@/components/Segmented';
import { Toast, type ToastMessage } from '@/components/Toast';
import { postJson } from '@/lib/api';
import {
  applyStageChange, boardSummary, clearedJobs, createWriteTracker, fitTone, groupByStage, isCleared, nextStage, rejectedJobs, STAGES, stageLabel, type BoardStage,
} from '@/lib/board';
import { celebrate } from '@/lib/confetti';
import type { JobPayload, JobsPayload } from '../../shared/api-contract';

export interface BoardProps {
  payload: JobsPayload;
  onOpenJob: (id: string) => void;
  /** Opens Outreach on someone at the job's company and returns true, or returns false when there is nobody to open. Nothing is drafted or sent. */
  onNudge?: (job: JobPayload) => boolean;
  now?: Date;
}

const FIT_TEXT = { mint: 'text-mint-ink', sun: 'text-sun-ink', coral: 'text-coral-ink', mute: 'text-ink-muted' } as const;

/** Applied jobs as a kanban or a list. Moves are optimistic; a refused write puts the card back and says why. */
export default function Board({ payload, onOpenJob, onNudge, now }: BoardProps) {
  const [jobs, setJobs] = useState<JobPayload[]>(payload.jobs);
  // A refresh (or a change made in the job drawer) delivers a new payload to this same, still-mounted board.
  useEffect(() => { setJobs(payload.jobs); }, [payload]);
  const [mode, setMode] = useState<'board' | 'list'>('board');
  const [boardQuery, setBoardQuery] = useState('');
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastId = useRef(0);
  const say = useCallback((text: string, undo?: () => void): void => {
    toastId.current += 1;
    setToast({ id: toastId.current, text, ...(undo === undefined ? {} : { undo }) });
  }, []);
  const sayError = useCallback((err: unknown): void => {
    toastId.current += 1;
    setToast({ id: toastId.current, text: err instanceof Error ? err.message : String(err), kind: 'error' });
  }, []);
  const dismiss = useCallback(() => setToast(null), []);
  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;

  const tracker = useRef(createWriteTracker()).current;

  // Where focus goes once the write has re-rendered the board: the first selector that exists, else the next.
  const pendingFocus = useRef<string[] | null>(null);
  useEffect(() => {
    const selectors = pendingFocus.current;
    if (selectors === null) return;
    pendingFocus.current = null;
    for (const selector of selectors) {
      const target = document.querySelector<HTMLElement>(selector);
      if (target !== null) { target.focus(); return; }
    }
  }, [jobs]);
  const focusCard = (id: string): string => `[data-job-details="${CSS.escape(id)}"]`;
  /** The card that takes a leaving card's place: the next one in its column, else the one above, else the column heading. */
  const focusAround = (id: string): void => {
    const leaving = jobsRef.current.find((job) => job.id === id);
    if (leaving === undefined) return;
    const column = groupByStage(jobsRef.current)[leaving.status as BoardStage] ?? [];
    const at = column.findIndex((job) => job.id === id);
    const neighbour = column[at + 1] ?? column[at - 1];
    pendingFocus.current = [...(neighbour === undefined ? [] : [focusCard(neighbour.id)]), `[data-stage-heading="${leaving.status}"]`, 'main'];
  };

  /** Optimistic move with rollback. Writes for one card are sent in click order, and only the newest one may roll the card back. */
  const write = useCallback(async (id: string, status: string, route: 'status' | 'restore', onDone: (title: string) => void): Promise<void> => {
    const before = jobsRef.current.find((job) => job.id === id);
    if (before === undefined) return;
    const call = tracker.begin(id);
    setJobs((current) => applyStageChange(current, id, status));
    try {
      await call.run(() => postJson<JobPayload>(`/api/job/${encodeURIComponent(id)}/${route}`, route === 'status' ? { status } : {}));
      onDone(before.title);
    } catch (err) {
      if (call.isLatest()) setJobs((current) => current.map((job) => (job.id === id ? before : job)));
      sayError(err);
    }
  }, [say, sayError, tracker]);

  const restore = useCallback(async (id: string): Promise<void> => {
    const before = jobsRef.current.find((job) => job.id === id);
    // An Undo that arrives after the job has moved on must not drag it back.
    if (before === undefined || (before.status !== 'skipped' && before.status !== 'rejected')) return;
    pendingFocus.current = [focusCard(id), 'main'];
    await write(id, before.previousStatus ?? 'applied', 'restore', (title) => say(`${title} restored`));
  }, [say, write]);

  const setStage = useCallback(async (id: string, status: string): Promise<void> => {
    const before = jobsRef.current.find((job) => job.id === id);
    if (before === undefined || before.status === status) return;
    if (status === 'skipped') focusAround(id); else pendingFocus.current = [focusCard(id), 'main'];
    await write(id, status, 'status', (title) => {
      if (status === 'offer') celebrate();
      if (status === 'skipped') say(`${title} archived`, () => { void restore(id); });
      else say(`${title} moved to ${stageLabel(status)}`);
    });
  }, [say, restore, write]);

  const reject = useCallback(async (id: string): Promise<void> => {
    const before = jobsRef.current.find((job) => job.id === id);
    if (before === undefined) return;
    const from = before.status;
    focusAround(id);
    await write(id, 'rejected', 'status', (title) => say(`${title} marked rejected`, () => { void setStage(id, from); }));
  }, [say, setStage, write]);

  const add = useCallback(async (title: string, company: string): Promise<boolean> => {
    try {
      const created = await postJson<JobPayload>('/api/jobs', { title, company });
      setJobs((current) => [created, ...current]);
      say(`${created.title} added to Applied`);
      return true;
    } catch (err) {
      sayError(err);
      return false;
    }
  }, [say, sayError]);

  const nudge = (job: JobPayload): void => {
    if (onNudge === undefined || onNudge(job)) return;
    say(job.contacted > 0
      ? `Nobody at ${job.company} is waiting on you in Outreach right now.`
      : `No contacts at ${job.company} yet. Ask your assistant to find people there.`);
  };

  const advance = (id: string): void => {
    const job = jobs.find((candidate) => candidate.id === id);
    const next = job === undefined ? null : nextStage(job.status);
    if (next !== null) void setStage(id, next);
  };

  const needle = boardQuery.trim().toLowerCase();
  const visible = needle === '' ? jobs : jobs.filter((job) => `${job.title} ${job.company}`.toLowerCase().includes(needle));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="View" value={mode} onChange={setMode} options={[['board', 'Board'], ['list', 'List']]} />
        <span className="flex-1" />
        {mode === 'board' ? (
          <input
            aria-label="Search jobs"
            placeholder="Search title or company"
            value={boardQuery}
            onChange={(event) => setBoardQuery(event.target.value)}
            className="order-last min-h-11 w-full rounded-xl bg-surface px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-violet-ink sm:order-none sm:min-h-0 sm:w-auto sm:max-w-64 sm:py-1.5"
          />
        ) : null}
        <AddApplication onAdd={add} />
      </div>
      {mode === 'board'
        ? <Columns jobs={visible} onOpenJob={onOpenJob} onClear={(id) => { void setStage(id, 'skipped'); }} onAdvance={advance} onDrop={(id, stage) => { void setStage(id, stage); }} onRestore={(id) => { void restore(id); }} onReject={(id) => { void reject(id); }} {...(onNudge === undefined ? {} : { onNudge: nudge })} {...(now === undefined ? {} : { now })} />
        : <JobsList jobs={jobs} onOpenJob={onOpenJob} onStage={(id, status) => { void setStage(id, status); }} />}
      <Toast toast={toast} onDone={dismiss} />
    </div>
  );
}

/** Each stage gets one accent so the lanes read as a path from first contact to offer. */
const STAGE_DOT: Record<BoardStage, string> = {
  campaign_started: 'before:bg-(--stage)',
  applied: 'before:bg-(--stage)',
  phone_screen: 'before:bg-(--stage)',
  onsite: 'before:bg-(--stage)',
  offer: 'before:bg-(--stage)',
};

/** The colour each lane carries on its top edge (see .stage-head). The dot beside the name uses this same variable, so dot and edge are one colour. */
const STAGE_COLOR: Record<BoardStage, string> = {
  campaign_started: 'var(--jh-violet-ink)',
  applied: 'var(--jh-violet)',
  phone_screen: 'var(--jh-sun)',
  onsite: 'var(--jh-coral)',
  offer: 'var(--jh-mint)',
};

/** One number and its label. Zero stays quiet so the eye goes to what is not zero. */
function Stat({ value, label, tone = 'ink' }: { value: number; label: string; tone?: 'ink' | 'sun' }) {
  return (
    <div data-board-stat={label} className="flex items-baseline gap-1.5">
      <b className={`text-lg font-extrabold tabular-nums leading-none ${value === 0 ? 'text-ink-muted' : tone === 'sun' ? 'text-sun-ink' : 'text-ink'}`}>{value}</b>
      <span className="text-xs font-medium text-ink-muted">{label}</span>
    </div>
  );
}

/**
 * What is on the board, in one line, above the columns (md and up; a phone already has the stage bar). The counts are taken
 * from the same jobs the columns show, and "stale" is the card's own rule (Applied, no reply, 10 days or more).
 */
export function BoardSummary({ jobs, now }: { jobs: readonly JobPayload[]; now: Date }) {
  const summary = boardSummary(jobs, now);
  const groups = groupByStage(jobs);
  return (
    <div data-board-summary role="group" aria-label="Board summary" className="hidden items-center gap-x-6 gap-y-2 rounded-2xl bg-surface px-4 py-3 shadow-[0_1px_2px_color-mix(in_srgb,var(--jh-scrim-ink)_8%,transparent)] ring-1 ring-line md:flex">
      <Stat value={summary.open} label={summary.open === 1 ? 'open application' : 'open applications'} />
      <span aria-hidden="true" className="h-5 w-px bg-line" />
      <Stat value={summary.first} label="campaign started" />
      <Stat value={summary.later} label="applied or later" />
      <span aria-hidden="true" className="h-5 w-px bg-line" />
      <div data-board-stat="stale" className={`inline-flex items-center gap-1.5 rounded-full py-1 pr-3 pl-2.5 ${summary.stale > 0 ? 'bg-sun-soft text-sun-ink' : 'text-ink-muted'}`}>
        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
        <b className="text-sm font-extrabold tabular-nums leading-none">{summary.stale}</b>
        <span className="text-xs font-medium">stale, no reply</span>
      </div>
      {summary.open === 0 ? null : (
        // The share of each lane, as one bar: the same five colours as the lanes below. Decorative; the numbers are the content.
        <div aria-hidden="true" className="ml-auto flex h-2 w-40 gap-0.5 overflow-hidden rounded-full xl:w-56">
          {STAGES.map((stage) => (groups[stage.id].length === 0 ? null : (
            <span key={stage.id} className="h-full rounded-full" style={{ flexGrow: groups[stage.id].length, backgroundColor: `color-mix(in srgb, ${STAGE_COLOR[stage.id]} 70%, var(--jh-surface))` }} />
          )))}
        </div>
      )}
    </div>
  );
}

function Columns({ jobs, onOpenJob, onClear, onAdvance, onDrop, onRestore, onReject, onNudge, now }: {
  jobs: JobPayload[];
  onOpenJob: (id: string) => void;
  onClear: (id: string) => void;
  onAdvance: (id: string) => void;
  onDrop: (id: string, stage: BoardStage) => void;
  onRestore: (id: string) => void;
  onReject: (id: string) => void;
  onNudge?: (job: JobPayload) => void;
  now?: Date;
}) {
  const [over, setOver] = useState<BoardStage | null>(null);
  const [showCleared, setShowCleared] = useState(false);
  const groups = groupByStage(jobs);
  const cleared = clearedJobs(jobs);
  const rejected = rejectedJobs(jobs);
  const [showRejected, setShowRejected] = useState(false);
  // Phone: five columns would be a 6000px scroll, so one stage shows at a time and a bar of counts switches between them.
  const [mobileStage, setMobileStage] = useState<BoardStage>(() => STAGES.find((stage) => groups[stage.id].length > 0)?.id ?? 'applied');
  // One clock for the strip and the cards' own "no reply" chip, so the two never disagree.
  const clock = now ?? new Date();
  return (
    <div className="space-y-4">
      <BoardSummary jobs={jobs} now={clock} />
      <div className="md:hidden">
        <Segmented<BoardStage> label="Stage" scroll value={mobileStage} onChange={setMobileStage} options={STAGES.map((stage) => [stage.id, `${stage.name} ${groups[stage.id].length}`] as const)} />
      </div>
      <LayoutGroup>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
          {STAGES.map((stage) => {
            const column = groups[stage.id];
            return (
              <section
                key={stage.id}
                data-stage={stage.id}
                style={{ '--stage': STAGE_COLOR[stage.id] } as React.CSSProperties}
                className={`stage-pane min-h-40 rounded-2xl p-2.5 transition-colors duration-200 max-md:min-h-0 ${mobileStage === stage.id ? '' : 'max-md:hidden'} ${over === stage.id ? 'bg-violet-soft ring-2 ring-violet/40' : 'bg-surface-2'}`}
              >
                <h3 tabIndex={-1} data-stage-heading={stage.id} className={`mb-2 flex items-center gap-2 whitespace-nowrap px-1 text-[15px] font-extrabold text-ink outline-none md:sticky md:top-[var(--jh-sticky-top)] md:z-10 md:-mx-2.5 md:-mt-2.5 md:mb-0.5 stage-head md:rounded-t-2xl md:bg-inherit md:px-3.5 md:pb-2 md:pt-3 focus-visible:ring-2 focus-visible:ring-violet-ink max-md:sr-only before:h-2.5 before:w-2.5 before:shrink-0 before:rounded-full before:content-[''] ${STAGE_DOT[stage.id]}`}>{stage.name}<span className="rounded-full bg-surface px-2 text-xs font-bold tabular-nums text-ink-muted">{column.length}</span></h3>
                <AnimatePresence mode="popLayout" initial={false}>
                  {column.map((job) => (
                    <JobCard key={job.id} job={job} onOpenJob={onOpenJob} onClear={onClear} onAdvance={onAdvance} onDrop={onDrop} onHover={setOver} onReject={onReject} {...(onNudge === undefined ? {} : { onNudge })} now={clock} />
                  ))}
                </AnimatePresence>
                {column.length === 0 ? (
                  <p className={`rounded-xl border-2 border-dashed px-3 py-6 text-center text-sm transition-colors duration-200 ${over === stage.id ? 'border-violet/60 text-violet-ink' : 'border-ink-muted/30 text-ink-muted'}`}>
                    {over === stage.id ? 'Drop here' : stage.id === 'offer' ? 'Drag a job here when an offer lands.' : 'Nothing here yet.'}
                  </p>
                ) : null}
              </section>
            );
          })}
        </div>
      </LayoutGroup>
      <section aria-label="Rejected" className="rounded-2xl bg-surface p-3">
        <button type="button" aria-expanded={showRejected} className="flex min-h-10 w-full items-center gap-2 text-left" onClick={() => setShowRejected(!showRejected)}>
          <b className="text-sm text-ink">Rejected</b><span className="rounded-full bg-surface-2 px-2 text-xs font-bold tabular-nums text-ink-muted">{rejected.length}</span>
          <span className="flex-1" />
          <span className="text-xs text-ink-muted">{showRejected ? 'Hide' : 'Show'}</span>
        </button>
        <AnimatePresence>
          {showRejected ? (
            <motion.div key="rejected" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
              {rejected.length === 0 ? (
                <p className="py-3 text-sm text-ink-muted">Nothing rejected. Jobs you mark rejected wait here until you restore them.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {rejected.map((job) => (
                    <li key={job.id} className="flex items-center gap-3 py-2">
                      <span className="min-w-0 flex-1 text-sm"><b>{job.title}</b> <small className="text-ink-muted">{job.company} · rejected {rejectionDate(job.stageAt)} · was {stageLabel(job.previousStatus ?? 'applied')}</small></span>
                      <button type="button" aria-label={`Restore ${job.title} to ${stageLabel(job.previousStatus ?? 'applied')}`} className="inline-flex min-h-6 items-center rounded-lg bg-surface-2 px-2.5 py-1 text-xs font-bold pointer-coarse:min-h-10 pointer-coarse:px-4" onClick={() => onRestore(job.id)}>Restore</button>
                    </li>
                  ))}
                </ul>
              )}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </section>
      <section className="rounded-2xl bg-surface p-3">
        <button type="button" aria-expanded={showCleared} className="flex min-h-10 w-full items-center gap-2 text-left" onClick={() => setShowCleared(!showCleared)}>
          <b className="text-sm text-ink">Archive</b><span className="rounded-full bg-surface-2 px-2 text-xs font-bold tabular-nums text-ink-muted">{cleared.length}</span>
          <span className="flex-1" />
          <span className="text-xs text-ink-muted">{showCleared ? 'Hide' : 'Show'}</span>
        </button>
        <AnimatePresence>
          {showCleared ? (
            <motion.div key="cleared" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
              {cleared.length === 0 ? (
                <p className="py-3 text-sm text-ink-muted">Nothing archived. Archived jobs stay here until you restore them.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {cleared.map((job) => (
                    <li key={job.id} className="flex items-center gap-3 py-2">
                      <span className="min-w-0 flex-1 text-sm"><b>{job.title}</b> <small className="text-ink-muted">{job.company} · was {stageLabel(job.previousStatus ?? 'applied')}</small></span>
                      <button type="button" className="rounded-lg bg-surface-2 px-2.5 py-1 text-xs font-bold pointer-coarse:min-h-10 pointer-coarse:px-4" onClick={() => onRestore(job.id)}>Restore</button>
                    </li>
                  ))}
                </ul>
              )}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </section>
    </div>
  );
}

const rejectionDate = (at: string | null | undefined): string => {
  const date = at === null || at === undefined ? null : new Date(at);
  return date === null || Number.isNaN(date.getTime()) ? 'earlier' : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};

type ListFilter = 'all' | BoardStage | 'skipped' | 'rejected';
type ListSort = 'time' | 'alpha' | 'fit';

export function JobsList({ jobs, onOpenJob, onStage, initialFilter = 'all' }: { jobs: JobPayload[]; onOpenJob: (id: string) => void; onStage: (id: string, status: string) => void; initialFilter?: ListFilter }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ListFilter>(initialFilter);
  const [sort, setSort] = useState<ListSort>('time');
  const inBoard = (job: JobPayload): boolean => STAGES.some((stage) => stage.id === job.status);
  const rows = jobs
    .filter((job) => (filter === 'all' ? inBoard(job) : filter === 'skipped' ? isCleared(job) : job.status === filter))
    .filter((job) => `${job.title} ${job.company}`.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => {
      if (sort === 'fit') return (b.fit ?? -1) - (a.fit ?? -1);
      if (sort === 'alpha') return a.title.localeCompare(b.title);
      return (Date.parse(b.appliedAt ?? b.postedAt ?? '') || 0) - (Date.parse(a.appliedAt ?? a.postedAt ?? '') || 0);
    });
  const total = Math.max(rows.length, jobs.filter(inBoard).length);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <input
          aria-label="Search jobs"
          placeholder="Search title or company"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="min-w-52 rounded-xl bg-surface px-3 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-violet-ink max-sm:w-full pointer-coarse:min-h-11"
        />
        <Segmented<ListFilter> label="Stage filter" scroll value={filter} onChange={setFilter} options={[['all', 'Open'], ['campaign_started', 'Campaign started'], ['applied', 'Applied'], ['phone_screen', 'Phone'], ['onsite', 'Onsite'], ['offer', 'Offer'], ['skipped', 'Archived'], ['rejected', 'Rejected']]} />
        <span className="flex-1" />
        <Segmented<ListSort> label="Sort" value={sort} onChange={setSort} options={[['time', 'Newest'], ['alpha', 'A–Z'], ['fit', 'Fit']]} />
      </div>
      <p className="text-xs text-ink-muted" aria-live="polite">{rows.length === total ? `${total} ${total === 1 ? 'application' : 'applications'}` : `${rows.length} of ${total} applications`}</p>
      <div className="rounded-2xl bg-surface p-2 sm:overflow-x-auto">
        <table className="block w-full text-sm sm:table">
          <thead className="hidden sm:table-header-group">
            <tr className="text-left text-xs text-ink-muted"><th className="p-2">Job</th><th className="p-2">Where</th><th className="p-2">Fit</th><th className="p-2">Outreach</th><th className="p-2">Stage</th></tr>
          </thead>
          <tbody className="block divide-y divide-line sm:table-row-group">
            {rows.map((job) => (
              <tr key={job.id} className="block py-2 sm:table-row sm:py-0">
                <td className="block p-1 sm:table-cell sm:p-2"><button type="button" className="py-1 text-left font-bold text-ink hover:underline" onClick={() => onOpenJob(job.id)}>{job.title}</button> <small className="text-ink-muted">{job.company}</small></td>
                <td className="block p-1 sm:table-cell sm:p-2"><small>{job.location}</small></td>
                <td className="block p-1 sm:table-cell sm:p-2">{job.fit === null ? "n/a" : <span className={`font-bold ${FIT_TEXT[fitTone(job.fit)]}`}>Fit {job.fit}%</span>}</td>
                <td className="block p-1 sm:table-cell sm:p-2"><small>{job.contacted} contacted · {job.accepted} accepted · {job.replied} replied</small></td>
                <td className="block p-1 sm:table-cell sm:p-2">
                  <select aria-label={`Stage for ${job.title}`} value={job.status} onChange={(event) => onStage(job.id, event.target.value)} className="rounded-lg bg-surface-2 px-2 py-1 pointer-coarse:min-h-10">
                    {STAGES.map((stage) => <option key={stage.id} value={stage.id}>{stage.name}</option>)}
                    <option value="skipped">Archived</option>
                    {job.status === 'rejected' ? <option value="rejected" disabled>Rejected</option> : null}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 ? <p className="p-4 text-center text-sm text-ink-muted">No jobs match.</p> : null}
      </div>
    </div>
  );
}

function AddApplication({ onAdd }: { onAdd: (title: string, company: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [company, setCompany] = useState('');
  if (!open) {
    return <button type="button" className="rounded-xl bg-violet px-3 py-1.5 text-sm font-bold text-on-violet pointer-coarse:min-h-11 pointer-coarse:px-4" onClick={() => setOpen(true)}>+ Add application</button>;
  }
  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    if (title.trim() === '' || company.trim() === '') return;
    if (await onAdd(title.trim(), company.trim())) {
      setTitle('');
      setCompany('');
      setOpen(false);
    }
  };
  const field = 'rounded-xl bg-surface px-3 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-violet-ink pointer-coarse:min-h-11 max-sm:w-full';
  return (
    <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => { void submit(event); }}>
      <input className={field} aria-label="Job title" placeholder="Job title" value={title} onChange={(event) => setTitle(event.target.value)} />
      <input className={field} aria-label="Company" placeholder="Company" value={company} onChange={(event) => setCompany(event.target.value)} />
      <button type="submit" className="rounded-xl bg-violet px-3 py-1.5 text-sm font-bold text-on-violet pointer-coarse:min-h-11 pointer-coarse:px-5">Add</button>
      <button type="button" className="rounded-xl bg-surface-2 px-3 py-1.5 text-sm font-bold pointer-coarse:min-h-11 pointer-coarse:px-5" onClick={() => setOpen(false)}>Cancel</button>
    </form>
  );
}
