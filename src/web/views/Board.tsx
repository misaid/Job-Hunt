import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { ChevronDown, Columns3, List, Plus, Search, X } from 'lucide-react';
import { BottomSheet } from '@/components/BottomSheet';
import { JobCard } from '@/components/JobCard';
import { Segmented } from '@/components/Segmented';
import { Toast, type ToastMessage } from '@/components/Toast';
import { postJson } from '@/lib/api';
import {
  applyStageChange, clearedJobs, createWriteTracker, fitTone, groupByStage, isCleared, nextStage, rejectedJobs, STAGES, stageLabel, type BoardStage,
} from '@/lib/board';
import { celebrate } from '@/lib/confetti';
import { useIsPhone } from '@/lib/media';
import type { JobPayload, JobsPayload } from '../../shared/api-contract';

export interface BoardProps {
  payload: JobsPayload;
  onOpenJob: (id: string) => void;
  /** Opens Outreach on someone at the job's company and returns true, or returns false when there is nobody to open. Nothing is drafted or sent. */
  onNudge?: (job: JobPayload) => boolean;
  now?: Date;
}

const FIT_TEXT = { mint: 'text-mint-ink', sun: 'text-sun-ink', coral: 'text-coral-ink', mute: 'text-ink-muted' } as const;

/** The page-level view switch: quiet neutral track, one raised surface that travels between the two modes. */
function ViewSwitch({ value, onChange }: { value: 'board' | 'list'; onChange: (next: 'board' | 'list') => void }) {
  const options = [
    { id: 'board', label: 'Board', Icon: Columns3 },
    { id: 'list', label: 'List', Icon: List },
  ] as const;
  return (
    <LayoutGroup id="board-view-switch">
      <div role="group" aria-label="View" className="inline-flex max-w-full rounded-xl bg-surface-2 p-0.5 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--jh-ink-muted)_22%,var(--jh-line))] dark:shadow-none">
        {options.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            data-view={id}
            aria-pressed={value === id}
            onClick={() => onChange(id)}
            className={`relative inline-flex h-8 items-center gap-1 rounded-[10px] px-2.5 text-[13px] font-bold outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 pointer-coarse:px-3.5 ${value === id ? 'text-ink' : 'text-ink hover:bg-surface/60'}`}
          >
            {value === id ? (
              <motion.span
                aria-hidden="true"
                layoutId="board-view-switch-pill"
                data-switch-pill="board-view"
                data-switch-value={id}
                transition={{ type: 'spring', bounce: 0, duration: 0.32 }}
                className="pointer-events-none absolute inset-0 rounded-[10px] bg-surface"
              />
            ) : null}
            <Icon className="relative z-10 h-3.5 w-3.5" aria-hidden="true" />
            <span className="relative z-10">{label}</span>
          </button>
        ))}
      </div>
    </LayoutGroup>
  );
}

/** Applied jobs as a kanban or a list. Moves are optimistic; a refused write puts the card back and says why. */
export default function Board({ payload, onOpenJob, onNudge, now }: BoardProps) {
  const [jobs, setJobs] = useState<JobPayload[]>(payload.jobs);
  // A refresh (or a change made in the job drawer) delivers a new payload to this same, still-mounted board.
  useEffect(() => { setJobs(payload.jobs); }, [payload]);
  const phone = useIsPhone();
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
      ? `Nobody at ${job.company} is waiting on you.`
      : `No contacts at ${job.company}. Ask your assistant to find people.`);
  };

  const advance = (id: string): void => {
    const job = jobs.find((candidate) => candidate.id === id);
    const next = job === undefined ? null : nextStage(job.status);
    if (next !== null) void setStage(id, next);
  };

  const needle = boardQuery.trim().toLowerCase();
  const visible = needle === '' ? jobs : jobs.filter((job) => `${job.title} ${job.company}`.toLowerCase().includes(needle));
  // The top-bar count is the live sum of the five columns, not the archive/rejected drawers.
  const openCount = visible.filter((job) => STAGES.some((stage) => stage.id === job.status)).length;
  const openLabel = openCount === 1 ? 'open application' : 'open applications';
  return (
    <LayoutGroup id="board-view">
      <div className="page-stack">
        {phone ? (
          <PhoneBoardBar mode={mode} onMode={setMode} openCount={openCount} openLabel={openLabel} query={boardQuery} onQuery={setBoardQuery} onAdd={add} />
        ) : (
        <div className="surface-card page-bar">
          <ViewSwitch value={mode} onChange={setMode} />
          <div data-board-open={openCount} role="status" aria-live="polite" aria-label={`${openCount} ${openLabel}`} className="flex items-baseline gap-1.5 whitespace-nowrap">
            <b className="text-base font-bold tabular-nums leading-none text-ink sm:text-lg">{openCount}</b>
            <span aria-hidden="true" className="text-xs font-medium text-ink-muted">
              <span className="sm:hidden">open</span>
              <span className="hidden sm:inline">{openLabel}</span>
            </span>
          </div>
          <span className="flex-1" />
          {mode === 'board' ? (
            <input
              aria-label="Search jobs"
              placeholder="Search title or company"
              value={boardQuery}
              onChange={(event) => setBoardQuery(event.target.value)}
              className="order-last h-11 w-full rounded-xl bg-surface-2 px-3 text-sm outline-none placeholder:text-ink-muted focus-visible:ring-2 focus-visible:ring-ring sm:order-none sm:h-9 sm:w-auto sm:max-w-64 pointer-coarse:sm:h-11"
            />
          ) : null}
          <AddApplication onAdd={add} />
        </div>
        )}
        <div data-view-transition className="relative">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={mode}
              data-view-panel={mode}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
            >
              {mode === 'board'
                ? <Columns jobs={visible} onOpenJob={onOpenJob} onClear={(id) => { void setStage(id, 'skipped'); }} onAdvance={advance} onDrop={(id, stage) => { void setStage(id, stage); }} onRestore={(id) => { void restore(id); }} onReject={(id) => { void reject(id); }} {...(onNudge === undefined ? {} : { onNudge: nudge })} {...(now === undefined ? {} : { now })} />
                : <JobsList jobs={jobs} onOpenJob={onOpenJob} onStage={(id, status) => { void setStage(id, status); }} />}
            </motion.div>
          </AnimatePresence>
        </div>
        <Toast toast={toast} onDone={dismiss} />
      </div>
    </LayoutGroup>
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
  const phone = useIsPhone();
  const [over, setOver] = useState<BoardStage | null>(null);
  const [showCleared, setShowCleared] = useState(false);
  const groups = groupByStage(jobs);
  const cleared = clearedJobs(jobs);
  const rejected = rejectedJobs(jobs);
  const [showRejected, setShowRejected] = useState(false);
  // Phone: five columns would be a 6000px scroll, so one stage shows at a time and a bar of counts switches between them.
  const [mobileStage, setMobileStage] = useState<BoardStage>(() => STAGES.find((stage) => groups[stage.id].length > 0)?.id ?? 'applied');
  // One clock keeps every card's "no reply" chip consistent with the current board.
  const clock = now ?? new Date();
  return (
    <div className="page-stack">
      {phone ? (
        <StageTabs value={mobileStage} onChange={setMobileStage} stages={STAGES.map((stage) => ({ id: stage.id, name: stage.name, count: groups[stage.id].length }))} />
      ) : (
        <div className="md:hidden">
          <Segmented<BoardStage> label="Stage" scroll value={mobileStage} onChange={setMobileStage} options={STAGES.map((stage) => [stage.id, `${stage.name} ${groups[stage.id].length}`] as const)} />
        </div>
      )}
      <LayoutGroup>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
          {STAGES.map((stage) => {
            const column = groups[stage.id];
            return (
              <section
                key={stage.id}
                data-stage={stage.id}
                className={`stage-pane min-h-40 rounded-2xl p-2.5 transition-colors duration-200 max-md:min-h-0 max-md:bg-transparent! max-md:p-0! ${mobileStage === stage.id ? '' : 'max-md:hidden'} ${over === stage.id ? 'bg-accent ring-1 ring-inset ring-ring/40' : 'bg-surface-2'}`}
              >
                <h2 tabIndex={-1} data-stage-heading={stage.id} className="mb-2 flex items-center gap-2 whitespace-nowrap px-1 text-sm font-bold text-ink outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:sr-only md:sticky md:top-[var(--jh-sticky-top)] md:z-10 md:-mx-2.5 md:-mt-2.5 md:mb-2.5 md:rounded-t-2xl md:bg-inherit md:px-[22px] md:pb-2.5 md:pt-3 md:after:absolute md:after:inset-x-2.5 md:after:bottom-0 md:after:h-px md:after:bg-line">{stage.name}<span className="text-xs font-semibold tabular-nums text-ink-muted">{column.length}</span></h2>
                <AnimatePresence mode="popLayout" initial={false}>
                  {column.map((job) => (
                    <JobCard key={job.id} job={job} onOpenJob={onOpenJob} onClear={onClear} onAdvance={onAdvance} onDrop={onDrop} onHover={setOver} onReject={onReject} {...(onNudge === undefined ? {} : { onNudge })} now={clock} />
                  ))}
                </AnimatePresence>
                {column.length === 0 ? (
                  <p className={`rounded-xl border-2 border-dashed px-3 py-6 text-center text-sm max-md:py-8 transition-colors duration-200 ${over === stage.id ? 'border-primary/60 text-accent-foreground' : 'border-ink-muted/30 text-ink-muted'}`}>
                    {over === stage.id ? 'Drop here' : 'Nothing here'}
                  </p>
                ) : null}
              </section>
            );
          })}
        </div>
      </LayoutGroup>
      <section aria-label="Rejected" className="surface-card rounded-2xl bg-surface px-4 py-2">
        <button type="button" aria-expanded={showRejected} className="flex min-h-11 w-full items-center gap-2 text-left" onClick={() => setShowRejected(!showRejected)}>
          <b className="text-sm text-ink">Rejected</b><span className="rounded-full bg-surface-2 px-2 text-xs font-bold tabular-nums text-ink-muted">{rejected.length}</span>
          <span className="flex-1" />
          <span className="text-xs text-ink-muted">{showRejected ? 'Hide' : 'Show'}</span>
        </button>
        <AnimatePresence>
          {showRejected ? (
            <motion.div key="rejected" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
              {rejected.length === 0 ? (
                <p className="py-3 text-sm text-ink-muted">Nothing rejected.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {rejected.map((job) => (
                    <li key={job.id} className="flex items-center gap-3 py-2">
                      <span className="min-w-0 flex-1 text-sm"><b>{job.title}</b> <small className="text-ink-muted">{job.company} · rejected {rejectionDate(job.stageAt)} · was {stageLabel(job.previousStatus ?? 'applied')}</small></span>
                      <button type="button" aria-label={`Restore ${job.title} to ${stageLabel(job.previousStatus ?? 'applied')}`} className="inline-flex min-h-6 items-center rounded-lg bg-surface-2 px-2.5 py-1 text-xs font-bold pointer-coarse:min-h-11 pointer-coarse:px-4" onClick={() => onRestore(job.id)}>Restore</button>
                    </li>
                  ))}
                </ul>
              )}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </section>
      <section className="surface-card rounded-2xl bg-surface px-4 py-2">
        <button type="button" aria-expanded={showCleared} className="flex min-h-11 w-full items-center gap-2 text-left" onClick={() => setShowCleared(!showCleared)}>
          <b className="text-sm text-ink">Archive</b><span className="rounded-full bg-surface-2 px-2 text-xs font-bold tabular-nums text-ink-muted">{cleared.length}</span>
          <span className="flex-1" />
          <span className="text-xs text-ink-muted">{showCleared ? 'Hide' : 'Show'}</span>
        </button>
        <AnimatePresence>
          {showCleared ? (
            <motion.div key="cleared" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
              {cleared.length === 0 ? (
                <p className="py-3 text-sm text-ink-muted">Nothing archived.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {cleared.map((job) => (
                    <li key={job.id} className="flex items-center gap-3 py-2">
                      <span className="min-w-0 flex-1 text-sm"><b>{job.title}</b> <small className="text-ink-muted">{job.company} · was {stageLabel(job.previousStatus ?? 'applied')}</small></span>
                      <button type="button" className="rounded-lg bg-surface-2 px-2.5 py-1 text-xs font-bold pointer-coarse:min-h-11 pointer-coarse:px-4" onClick={() => onRestore(job.id)}>Restore</button>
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
  const phone = useIsPhone();
  return (
    <div className="page-stack">
      {phone ? (
        <PhoneListBar query={query} onQuery={setQuery} filter={filter} onFilter={setFilter} sort={sort} onSort={setSort} count={rows.length === total ? `${total} ${total === 1 ? 'application' : 'applications'}` : `${rows.length} of ${total} applications`} />
      ) : (
      <div className="surface-card page-bar">
        <input
          aria-label="Search jobs"
          placeholder="Search title or company"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="h-9 min-w-52 rounded-xl bg-surface-2 px-3 text-sm outline-none placeholder:text-ink-muted focus-visible:ring-2 focus-visible:ring-ring max-sm:w-full pointer-coarse:h-11"
        />
        <Segmented<ListFilter> label="Stage filter" scroll value={filter} onChange={setFilter} options={[['all', 'Open'], ['campaign_started', 'Campaign started'], ['applied', 'Applied'], ['phone_screen', 'Phone'], ['onsite', 'Onsite'], ['offer', 'Offer'], ['skipped', 'Archived'], ['rejected', 'Rejected']]} />
        <span className="flex-1" />
        <Segmented<ListSort> label="Sort" value={sort} onChange={setSort} options={[['time', 'Newest'], ['alpha', 'A–Z'], ['fit', 'Fit']]} />
      </div>
      )}
      <p className={`text-xs text-ink-muted${phone ? ' sr-only' : ''}`} aria-live="polite">{rows.length === total ? `${total} ${total === 1 ? 'application' : 'applications'}` : `${rows.length} of ${total} applications`}</p>
      {phone ? (
        <>
          <ul className="surface-card divide-y divide-line overflow-hidden rounded-2xl bg-surface">
            {rows.map((job) => <PhoneJobRow key={job.id} job={job} onOpenJob={onOpenJob} onStage={onStage} />)}
          </ul>
          {rows.length === 0 ? <p className="p-4 text-center text-sm text-ink-muted">No jobs match.</p> : null}
        </>
      ) : (
      <div className="surface-card rounded-2xl bg-surface p-2 sm:overflow-x-auto">
        <table className="block w-full text-sm sm:table">
          <thead className="hidden sm:table-header-group">
            <tr className="text-left text-xs text-ink-muted"><th className="p-2">Job</th><th className="p-2">Where</th><th className="p-2">Fit</th><th className="p-2">Outreach</th><th className="p-2">Stage</th></tr>
          </thead>
          <tbody className="block divide-y divide-line sm:table-row-group">
            {rows.map((job) => (
              <tr key={job.id} className="block py-2 sm:table-row sm:py-0">
                <td className="block p-1 sm:table-cell sm:p-2"><button type="button" className="py-1 text-left font-bold text-ink hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center" onClick={() => onOpenJob(job.id)}>{job.title}</button> <small className="text-ink-muted">{job.company}</small></td>
                <td className="block p-1 sm:table-cell sm:p-2"><small>{job.location}</small></td>
                <td className="block p-1 sm:table-cell sm:p-2">{job.fit === null ? <span className="text-ink-muted">n/a</span> : <span className={`whitespace-nowrap font-bold ${FIT_TEXT[fitTone(job.fit)]}`}>Fit {job.fit}%</span>}</td>
                <td className="block p-1 sm:table-cell sm:p-2"><OutreachCounts job={job} /></td>
                <td className="block p-1 sm:table-cell sm:p-2">
                  <select aria-label={`Stage for ${job.title}`} value={job.status} onChange={(event) => onStage(job.id, event.target.value)} className="rounded-lg bg-surface-2 px-2 py-1 pointer-coarse:min-h-11">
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
      )}
    </div>
  );
}

/** One line of outreach counts for a job row, or nothing when no one has been contacted. Zeros stay quiet. */
function OutreachCounts({ job, className = 'whitespace-nowrap', compact = false }: { job: JobPayload; className?: string; /** Phone: say only what has happened, so the line fits beside the stage. */ compact?: boolean }) {
  if (job.contacted === 0 && job.accepted === 0 && job.replied === 0) return null;
  const all: [number, string][] = [[job.contacted, 'contacted'], [job.accepted, 'accepted'], [job.replied, 'replied']];
  const parts = compact ? all.filter(([count]) => count > 0) : all;
  return (
    <small className={className}>
      {parts.map(([count, label], i) => (
        <span key={label} className={count === 0 ? 'text-ink-muted' : undefined}>{i === 0 ? '' : ' · '}{count} {label}</span>
      ))}
    </small>
  );
}

function AddApplication({ onAdd }: { onAdd: (title: string, company: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [company, setCompany] = useState('');
  if (!open) {
    return <button type="button" className="rounded-xl bg-primary px-3 py-1.5 text-sm font-bold text-primary-foreground pointer-coarse:min-h-11 pointer-coarse:px-4" onClick={() => setOpen(true)}>+ Add application</button>;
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
  const field = 'rounded-xl bg-surface px-3 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 max-sm:w-full';
  return (
    <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => { void submit(event); }}>
      <input className={field} aria-label="Job title" placeholder="Job title" value={title} onChange={(event) => setTitle(event.target.value)} />
      <input className={field} aria-label="Company" placeholder="Company" value={company} onChange={(event) => setCompany(event.target.value)} />
      <button type="submit" className="rounded-xl bg-primary px-3 py-1.5 text-sm font-bold text-primary-foreground pointer-coarse:min-h-11 pointer-coarse:px-5">Add</button>
      <button type="button" className="rounded-xl bg-surface-2 px-3 py-1.5 text-sm font-bold pointer-coarse:min-h-11 pointer-coarse:px-5" onClick={() => setOpen(false)}>Cancel</button>
    </form>
  );
}

/**
 * Phone: the board's whole toolbar on one 44px row. The view switch and the open count on the left, search and Add as icon buttons on
 * the right. Search opens its field under the row (and stays open while it holds a query); Add opens a sheet. Before this the toolbar
 * was three stacked rows inside a card and the first job started 436px down the screen.
 */
function PhoneBoardBar({ mode, onMode, openCount, openLabel, query, onQuery, onAdd }: {
  mode: 'board' | 'list'; onMode: (next: 'board' | 'list') => void; openCount: number; openLabel: string;
  query: string; onQuery: (value: string) => void; onAdd: (title: string, company: string) => Promise<boolean>;
}) {
  const [searching, setSearching] = useState(false);
  const [adding, setAdding] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const open = mode === 'board' && (searching || query !== '');
  useEffect(() => { if (searching) field.current?.focus(); }, [searching]);
  const icon = 'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-surface-2';
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <ViewSwitch value={mode} onChange={onMode} />
        <div data-board-open={openCount} role="status" aria-live="polite" aria-label={`${openCount} ${openLabel}`} className="flex items-baseline gap-1.5 whitespace-nowrap">
          <b className="text-base font-bold tabular-nums leading-none text-ink">{openCount}</b>
          <span aria-hidden="true" className="text-xs font-medium text-ink-muted">open</span>
        </div>
        <span className="flex-1" />
        {mode === 'board' ? (
          <button type="button" aria-label={open ? 'Close search' : 'Search jobs'} aria-expanded={open} className={icon} onClick={() => { if (open) { onQuery(''); setSearching(false); } else setSearching(true); }}>
            {open ? <X className="h-5 w-5" aria-hidden="true" /> : <Search className="h-5 w-5" aria-hidden="true" />}
          </button>
        ) : null}
        <button type="button" aria-label="Add application" aria-haspopup="dialog" className={`${icon} bg-primary text-primary-foreground active:bg-accent-ink`} onClick={() => setAdding(true)}>
          <Plus className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      {open ? (
        <input
          ref={field}
          type="search"
          aria-label="Search jobs"
          placeholder="Search title or company"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          className="h-11 w-full rounded-xl bg-surface px-3 text-sm shadow-[0_0_0_1px_var(--jh-line)] outline-none placeholder:text-ink-muted focus-visible:ring-2 focus-visible:ring-ring"
        />
      ) : null}
      <AddSheet open={adding} onClose={() => setAdding(false)} onAdd={onAdd} />
    </div>
  );
}

/** Add an application from a sheet: two fields and one clear action, instead of a form that grows inside the toolbar. */
function AddSheet({ open, onClose, onAdd }: { open: boolean; onClose: () => void; onAdd: (title: string, company: string) => Promise<boolean> }) {
  const [title, setTitle] = useState('');
  const [company, setCompany] = useState('');
  const field = 'h-11 w-full rounded-xl bg-surface-2 px-3 text-sm outline-none placeholder:text-ink-muted focus-visible:ring-2 focus-visible:ring-ring';
  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    if (title.trim() === '' || company.trim() === '') return;
    if (await onAdd(title.trim(), company.trim())) { setTitle(''); setCompany(''); onClose(); }
  };
  return (
    <BottomSheet open={open} onClose={onClose} label="Add application" title="Add application">
      <form className="space-y-2 pb-1" onSubmit={(event) => { void submit(event); }}>
        <input className={field} aria-label="Job title" placeholder="Job title" autoComplete="off" value={title} onChange={(event) => setTitle(event.target.value)} />
        <input className={field} aria-label="Company" placeholder="Company" autoComplete="off" value={company} onChange={(event) => setCompany(event.target.value)} />
        <div className="flex items-center gap-2 pt-1">
          <button type="button" onClick={onClose} className="inline-flex h-11 flex-1 items-center justify-center rounded-xl bg-surface-2 text-sm font-bold text-ink outline-none focus-visible:ring-2 focus-visible:ring-ring">Cancel</button>
          <button type="submit" disabled={title.trim() === '' || company.trim() === ''} className="inline-flex h-11 flex-[2] items-center justify-center rounded-xl bg-primary text-sm font-bold text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">Add to Applied</button>
        </div>
      </form>
    </BottomSheet>
  );
}

/**
 * Phone: the five stages as one scrolling row of tabs. Each shows its count as a badge, a stage with nothing in it is dimmed so the
 * work stands out, and the open stage scrolls into view when it changes, so Onsite and Offer are never stranded off the edge.
 */
function StageTabs({ value, onChange, stages }: { value: BoardStage; onChange: (next: BoardStage) => void; stages: { id: BoardStage; name: string; count: number }[] }) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = row.current;
    const open = node?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (node === null || node === undefined || open === null || open === undefined || typeof node.scrollTo !== 'function') return;
    node.scrollTo({ left: Math.max(0, open.offsetLeft - (node.clientWidth - open.offsetWidth) / 2), behavior: 'smooth' });
  }, [value]);
  return (
    <div ref={row} role="group" aria-label="Stage" className="-mx-4 flex gap-1.5 overflow-x-auto overscroll-x-contain px-4 py-1 -mt-1 [mask-image:linear-gradient(to_right,transparent,#000_1rem,#000_calc(100%-1rem),transparent)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {stages.map((stage) => (
        <button
          key={stage.id}
          type="button"
          aria-pressed={value === stage.id}
          onClick={() => onChange(stage.id)}
          className={`inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-4 text-sm font-bold outline-none focus-visible:ring-2 focus-visible:ring-ring ${value === stage.id ? 'border-transparent bg-primary text-primary-foreground' : 'border-line bg-surface text-ink'} ${stage.count === 0 && value !== stage.id ? 'opacity-60' : ''}`}
        >
          {stage.name}
          <span className={`inline-flex min-w-5 items-center justify-center rounded-full px-1.5 text-xs font-bold leading-5 tabular-nums ${value === stage.id ? 'bg-current/15' : 'bg-surface-2 text-ink-muted'}`}>{stage.count}</span>
        </button>
      ))}
    </div>
  );
}

/** Phone, List view: search, one scrolling row of stage filters and a single line with the count and the sort. About 140px instead of 230. */
function PhoneListBar({ query, onQuery, filter, onFilter, sort, onSort, count }: {
  query: string; onQuery: (value: string) => void; filter: ListFilter; onFilter: (next: ListFilter) => void; sort: ListSort; onSort: (next: ListSort) => void; count: string;
}) {
  return (
    <div className="space-y-2">
      <input
        aria-label="Search jobs"
        type="search"
        placeholder="Search title or company"
        value={query}
        onChange={(event) => onQuery(event.target.value)}
        className="h-11 w-full rounded-xl bg-surface px-3 text-sm shadow-[0_0_0_1px_var(--jh-line)] outline-none placeholder:text-ink-muted focus-visible:ring-2 focus-visible:ring-ring"
      />
      <div className="-mx-4 px-4">
        <Segmented<ListFilter> label="Stage filter" scroll value={filter} onChange={onFilter} options={[['all', 'Open'], ['campaign_started', 'Campaign started'], ['applied', 'Applied'], ['phone_screen', 'Phone'], ['onsite', 'Onsite'], ['offer', 'Offer'], ['skipped', 'Archived'], ['rejected', 'Rejected']]} />
      </div>
      <div className="flex items-center justify-between gap-3 px-1 text-xs text-ink-muted">
        <span aria-hidden="true" className="tabular-nums">{count}</span>
        <label className="inline-flex items-center gap-1.5">
          Sort
          <select aria-label="Sort" value={sort} onChange={(event) => onSort(event.target.value as ListSort)} className="h-11 rounded-lg bg-transparent pr-1 text-xs font-bold text-ink outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <option value="time">Newest</option>
            <option value="alpha">A–Z</option>
            <option value="fit">Fit</option>
          </select>
        </label>
      </div>
    </div>
  );
}

/** Phone, List view: a job as two lines and a stage control, instead of five stacked cells. The title opens the job. */
function PhoneJobRow({ job, onOpenJob, onStage }: { job: JobPayload; onOpenJob: (id: string) => void; onStage: (id: string, status: string) => void }) {
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <button type="button" onClick={() => onOpenJob(job.id)} className="min-h-11 min-w-0 flex-1 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <b className="line-clamp-2 break-words text-[15px] font-extrabold leading-5 text-ink">{job.title}</b>
        <small className="mt-0.5 block truncate text-xs text-ink-muted">{job.company}{job.location === '' ? '' : ` · ${job.location}`}</small>
        <OutreachCounts job={job} compact className="mt-0.5 block text-xs" />
      </button>
      <div className="flex shrink-0 flex-col items-end gap-1">
        {job.fit === null ? null : <span className={`text-xs font-bold tabular-nums ${FIT_TEXT[fitTone(job.fit)]}`}>Fit {job.fit}%</span>}
        {/* A chip you can read at 13px; the real <select> lies over it, invisible, so the native picker still opens (and its 16px text never shows or zooms the page). */}
        <label className="relative inline-flex h-11 items-center gap-1 rounded-lg bg-surface-2 pl-3 pr-2 text-[13px] font-semibold text-ink focus-within:ring-2 focus-within:ring-ring">
          <span className="max-w-[8rem] truncate">{STAGES.find((stage) => stage.id === job.status)?.name ?? (job.status === 'rejected' ? 'Rejected' : 'Archived')}</span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
          <select aria-label={`Stage for ${job.title}`} value={job.status} onChange={(event) => onStage(job.id, event.target.value)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0">
            {STAGES.map((stage) => <option key={stage.id} value={stage.id}>{stage.name}</option>)}
            <option value="skipped">Archived</option>
            {job.status === 'rejected' ? <option value="rejected" disabled>Rejected</option> : null}
          </select>
        </label>
      </div>
    </li>
  );
}
