import { useRef, useState } from 'react';
import { motion, useDragControls } from 'motion/react';
import { ArrowRight, Clock, Ellipsis, GripVertical, Info, ThumbsDown, X } from 'lucide-react';
import { BottomSheet, SheetAction } from '@/components/BottomSheet';
import { Media } from '@/components/Media';
import { Tip } from '@/components/ui/tooltip';
import { dropTarget, fitTone, nextStage, stageAge, STAGES, type BoardStage } from '@/lib/board';
import { useIsPhone } from '@/lib/media';
import type { JobPayload } from '../../shared/api-contract';

type Tone = ReturnType<typeof fitTone>;

/** One capsule shape for every tag on a card (the Fit pill and the stale-age chip): same height, type and radius. */
const PILL = 'inline-flex min-h-6 max-w-full items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold leading-4 tabular-nums';

/** The Fit pill: a soft tinted capsule. The tone is the one colour a card carries (mint from 60, sun from 30, quiet below that or when there is none). */
export const FIT_PILL: Record<Tone, string> = {
  mint: 'bg-mint-soft text-mint-ink', sun: 'bg-sun-soft text-sun-ink', coral: 'bg-coral-soft text-coral-ink', mute: 'bg-surface-2 text-ink-muted',
};
/** The same bands as a stroke colour, for the fit ring around an avatar (the ink of each tone, so the arc holds 3:1 in both themes). */
export const FIT_STROKE: Record<Tone, string> = {
  mint: 'var(--jh-mint-ink)', sun: 'var(--jh-sun-ink)', coral: 'var(--jh-coral-ink)', mute: 'var(--jh-ink-muted)',
};

/** The score as words: "Fit 40%" or "Fit n/a". Exported so other job rows (the chat's) wear the same pill. */
export function FitPill({ fit, tone = fitTone(fit) }: { fit: number | null; tone?: Tone }) {
  return <span data-fit className={`${PILL} ${FIT_PILL[tone]}`}>{`Fit ${fit === null ? 'n/a' : `${fit}%`}`}</span>;
}

function stageAt(point: { x: number; y: number }, current: string): BoardStage | null {
  const under = document.elementsFromPoint(point.x - window.scrollX, point.y - window.scrollY) as HTMLElement[];
  return dropTarget(under, current);
}

export interface JobCardProps {
  job: JobPayload;
  onOpenJob: (id: string) => void;
  onClear: (id: string) => void;
  onAdvance: (id: string) => void;
  onDrop: (id: string, stage: BoardStage) => void;
  onHover: (stage: BoardStage | null) => void;
  /** Opens Outreach on someone at this job's company, or says there is nobody. Nothing is drafted or sent. Without it the nudge button is not shown. */
  onNudge?: (job: JobPayload) => void;
  onReject?: (id: string) => void;
  now?: Date;
}

/** One application. Dragging moves it between columns; only the (i) button opens the job panel. */
export function JobCard({ job, onOpenJob, onClear, onAdvance, onDrop, onHover, onNudge, onReject, now }: JobCardProps) {
  const phone = useIsPhone();
  const age = stageAge(job, now ?? new Date());
  const next = nextStage(job.status);
  const nextName = STAGES.find((stage) => stage.id === next)?.name;
  const tone = fitTone(job.fit);
  const stop = { onPointerDown: (event: React.PointerEvent) => event.stopPropagation() };
  // Only the grip starts a drag. The rest of the card is plain content, so a finger that lands on it
  // scrolls the page instead of being captured (the whole card used to be touch-action: none).
  const controls = useDragControls();
  // The grip's tooltip is held shut from the press until the drag ends, so it never rides along with the card.
  const [gripTip, setGripTip] = useState(false);
  const dragging = useRef(false);
  // While the grip holds the card it lifts: one longer soft shadow (see data-lifting below).
  const [lifted, setLifted] = useState(false);
  return (
    <motion.div
      layout
      layoutId={`job-${job.id}`}
      drag
      dragListener={false}
      dragControls={controls}
      dragSnapToOrigin
      dragMomentum={false}
      dragElastic={0.12}
      whileDrag={{ scale: 1.04, zIndex: 60, cursor: 'grabbing' }}
      onDrag={(_, info) => onHover(stageAt(info.point, job.status))}
      onDragEnd={(_, info) => {
        const stage = stageAt(info.point, job.status);
        dragging.current = false;
        setLifted(false);
        onHover(null);
        if (stage !== null) onDrop(job.id, stage);
      }}
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.9 }}
      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
      className="group relative mb-2.5"
    >
      {/* Motion owns this element's transform while it drags, so the hover rise lives on the face inside it. */}
      {phone ? (
        <PhoneJobFace job={job} tone={tone} age={age} nextName={next === null ? undefined : nextName} onOpenJob={onOpenJob} onClear={onClear} onReject={onReject} onNudge={onNudge} onAdvance={onAdvance} />
      ) : (
      <div
        data-lifting={lifted}
        className="job-card rounded-2xl bg-surface p-3 shadow-[0_0_0_1px_var(--jh-line)] data-[lifting=true]:shadow-[0_0_0_1px_var(--jh-line),0_10px_20px_-14px_var(--jh-scrim)]!"
      >
      <div className="flex items-start gap-2">
        <div className="card-actions">
          <Tip label="Drag to move" open={gripTip} onOpenChange={(open) => setGripTip(open && !dragging.current)}>
            <button
              type="button"
              aria-label={`Drag ${job.title} to another stage`}
              data-drag-handle
              className="order-first -ml-1 mt-0.5 h-6 w-5 shrink-0 cursor-grab touch-none rounded max-md:hidden pointer-coarse:h-11 pointer-coarse:w-9 pointer-fine:ml-0 pointer-fine:mt-0 pointer-fine:rounded-full pointer-fine:h-6 pointer-fine:w-6 text-ink-muted hover:bg-surface-2 hover:text-ink active:cursor-grabbing"
              onPointerDown={(event) => { event.preventDefault(); dragging.current = true; setLifted(true); setGripTip(false); controls.start(event); }}
              onPointerUp={() => { dragging.current = false; setLifted(false); }}
              onPointerCancel={() => { dragging.current = false; setLifted(false); }}
            >
              <GripVertical className="mx-auto h-4 w-4" aria-hidden="true" />
            </button>
          </Tip>
          <div className="order-last flex shrink-0 items-center gap-1 pointer-coarse:gap-2 pointer-fine:gap-0.5">
            <Tip label="Job details">
              <button
                type="button"
                aria-label={`Details for ${job.title}`}
                data-job-details={job.id}
                className="inline-flex h-6 w-6 items-center justify-center rounded-full text-ink-muted hover:bg-surface-2 hover:text-ink pointer-coarse:h-11 pointer-coarse:w-11"
                onClick={(event) => { event.stopPropagation(); onOpenJob(job.id); }}
                {...stop}
              >
                <Info className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </Tip>
            {onReject === undefined ? null : (
              <Tip label="Mark rejected">
                <button
                  type="button"
                  aria-label={`Mark ${job.title} rejected`}
                  data-job-reject={job.id}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full text-ink-muted hover:bg-coral-soft hover:text-coral-ink pointer-coarse:h-11 pointer-coarse:w-11"
                  onClick={(event) => { event.stopPropagation(); onReject(job.id); }}
                  {...stop}
                >
                  <ThumbsDown className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </Tip>
            )}
            <Tip label="Archive">
              <button
                type="button"
                aria-label={`Archive ${job.title}`}
                className="inline-flex h-6 w-6 items-center justify-center rounded-full text-ink-muted hover:bg-surface-2 hover:text-ink pointer-coarse:h-11 pointer-coarse:w-11"
                onClick={(event) => { event.stopPropagation(); onClear(job.id); }}
                {...stop}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </Tip>
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex items-center gap-2">
            <Media kind="company" mediaKey={job.mediaKey} label={job.company} className="h-7 w-7 rounded-lg ring-1 ring-line" />
            <small className="line-clamp-2 min-w-0 flex-1 break-words text-xs leading-4 text-ink-muted">{job.company}{job.location === '' ? '' : ` · ${job.location}`}</small>
          </div>
          <b className="block break-words text-sm font-extrabold leading-5 text-ink">{job.title}</b>
        </div>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <FitPill fit={job.fit} tone={tone} />
        {age?.stale === true ? (
          <p className={`${PILL} ${FIT_PILL.sun} !whitespace-normal`}>
            <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {age.text}
          </p>
        ) : null}
      </div>
      {age === null || age.stale ? null : <p className="mt-2 text-xs text-ink-muted">{age.text}</p>}
      {age?.stale !== true ? null : (
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
          {onNudge === undefined ? null : <button type="button" className="inline-flex min-h-6 items-center px-1 text-xs font-bold text-accent-foreground hover:underline pointer-coarse:min-h-11" onClick={() => onNudge(job)} {...stop}>Nudge a contact</button>}
          {onReject === undefined ? null : <button type="button" className="inline-flex min-h-6 items-center px-1 text-xs font-bold text-ink-muted hover:underline pointer-coarse:min-h-11" aria-label={`Mark rejected, ${job.title}`} onClick={() => onReject(job.id)} {...stop}>Mark rejected</button>}
        </div>
      )}
      {next === null ? null : (
        // A quiet ghost button with a mouse (the arrow leans 2px toward the next lane on hover); on touch it becomes the full-width tinted button.
        <button
          type="button"
          className="group/move -ml-2 mt-1.5 inline-flex min-h-7 items-center gap-1 rounded-lg px-2 text-xs font-bold text-accent-foreground hover:bg-accent pointer-coarse:ml-0 pointer-coarse:mt-2 pointer-coarse:flex pointer-coarse:min-h-11 pointer-coarse:w-full pointer-coarse:items-center pointer-coarse:justify-center pointer-coarse:rounded-xl pointer-coarse:bg-accent pointer-coarse:text-[13px]"
          onClick={() => onAdvance(job.id)}
          {...stop}
        >
          Move to {nextName}
          <ArrowRight className="h-3.5 w-3.5 transition-transform duration-150 ease-out group-hover/move:translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover/move:translate-x-0" aria-hidden="true" />
        </button>
      )}
      </div>
      )}
    </motion.div>
  );
}

type Age = ReturnType<typeof stageAge>;

/**
 * The phone card: the job and who it is with on two lines, one ⋯ for the actions that remove it from the column, and the move to
 * the next stage as a quiet link. About 120px tall instead of 190, so a column shows four or five jobs instead of one and a half.
 * Tapping the title opens the job. Reject and Archive sit behind the menu, away from Details, so a thumb cannot hit them by accident.
 */
function PhoneJobFace({ job, tone, age, nextName, onOpenJob, onClear, onReject, onNudge, onAdvance }: {
  job: JobPayload; tone: Tone; age: Age; nextName: string | undefined;
  onOpenJob: (id: string) => void; onClear: (id: string) => void; onReject: ((id: string) => void) | undefined; onNudge: ((job: JobPayload) => void) | undefined; onAdvance: (id: string) => void;
}) {
  const [menu, setMenu] = useState(false);
  const place = `${job.company}${job.location === '' ? '' : ` · ${job.location}`}`;
  return (
    <div className="job-card rounded-2xl bg-surface pb-1 pl-3 pr-1 pt-3 shadow-[0_0_0_1px_var(--jh-line)]">
      <div className="flex items-start gap-2.5">
        <Media kind="company" mediaKey={job.mediaKey} label={job.company} className="h-9 w-9 shrink-0 rounded-lg ring-1 ring-line" />
        <button type="button" data-job-details={job.id} aria-label={`Details for ${job.title}`} onClick={() => onOpenJob(job.id)} className="min-w-0 flex-1 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <b className="line-clamp-2 break-words text-[15px] font-extrabold leading-5 text-ink">{job.title}</b>
          <small className="mt-0.5 block truncate text-xs text-ink-muted">{place}</small>
        </button>
        <button type="button" aria-label={`Actions for ${job.title}`} aria-haspopup="dialog" onClick={() => setMenu(true)} className="-mt-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-muted outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-surface-2">
          <Ellipsis className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      <div className="flex min-h-11 flex-wrap items-center gap-x-1.5 pr-2">
        {job.fit === null ? null : <FitPill fit={job.fit} tone={tone} />}
        {age === null ? null : age.stale ? (
          <span className={`${PILL} ${FIT_PILL.sun}`}><Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{age.text}</span>
        ) : <span className="truncate text-xs text-ink-muted">{age.text}</span>}
        <span className="flex-1" />
        {age?.stale === true && onNudge !== undefined ? <button type="button" className="inline-flex min-h-11 shrink-0 items-center px-2 text-xs font-bold text-accent-foreground" onClick={() => onNudge(job)}>Nudge</button> : null}
        {nextName === undefined ? null : (
          <button type="button" className="inline-flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-[13px] font-bold text-accent-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-accent" onClick={() => onAdvance(job.id)}>
            Move to {nextName}
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>
      <BottomSheet open={menu} onClose={() => setMenu(false)} label={`Actions for ${job.title}`} title={job.title}>
        <div className="space-y-1 pb-1">
          <SheetAction onClick={() => { setMenu(false); onOpenJob(job.id); }}>Details</SheetAction>
          {onReject === undefined ? null : <SheetAction danger note="Moves it to Rejected. You can restore it." onClick={() => { setMenu(false); onReject(job.id); }}>Mark rejected</SheetAction>}
          <SheetAction note="Hides it from the board. You can restore it." onClick={() => { setMenu(false); onClear(job.id); }}>Archive</SheetAction>
        </div>
      </BottomSheet>
    </div>
  );
}
