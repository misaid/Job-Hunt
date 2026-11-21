import { useRef, useState } from 'react';
import { motion, useDragControls } from 'motion/react';
import { ArrowRight, Clock, GripVertical, Info, ThumbsDown, X } from 'lucide-react';
import { Media } from '@/components/Media';
import { Tip } from '@/components/ui/tooltip';
import { dropTarget, fitTone, nextStage, stageAge, STAGES, type BoardStage } from '@/lib/board';
import type { JobPayload } from '../../shared/api-contract';

type Tone = ReturnType<typeof fitTone>;

/** One capsule shape for every tag on a card (the Fit pill and the stale-age chip): same height, type and radius. */
const PILL = 'inline-flex min-h-6 items-center gap-1.5 rounded-full py-0.5 pr-2.5 text-xs font-bold leading-4 tabular-nums';

/** The Fit pill: a soft tinted capsule with the ring stroked in the same hue. */
const FIT_PILL: Record<Tone, string> = {
  mint: 'bg-mint-soft text-mint-ink', sun: 'bg-sun-soft text-sun-ink', coral: 'bg-coral-soft text-coral-ink', mute: 'bg-surface-2 text-ink-muted',
};
// The arc takes the pill's text colour so the icon and the words read as one thing.
const FIT_STROKE: Record<Tone, string> = {
  mint: 'stroke-current', sun: 'stroke-current', coral: 'stroke-current', mute: 'stroke-current',
};

/** A company with no logo gets a monogram tile; the tint follows the name so a company keeps its colour. */
const TILES = [
  '[&_.monogram]:bg-violet-soft [&_.monogram]:text-violet-ink',
  '[&_.monogram]:bg-sky-soft [&_.monogram]:text-sky-ink',
  '[&_.monogram]:bg-mint-soft [&_.monogram]:text-mint-ink',
  '[&_.monogram]:bg-sun-soft [&_.monogram]:text-sun-ink',
  '[&_.monogram]:bg-coral-soft [&_.monogram]:text-coral-ink',
];
function tileFor(name: string): string {
  let sum = 0;
  for (const ch of name) sum += ch.charCodeAt(0);
  return TILES[sum % TILES.length] as string;
}

/** A small ring that fills to the score, then the words. The text stays "Fit 40%" or "Fit n/a". */
function FitPill({ fit, tone }: { fit: number | null; tone: Tone }) {
  const fraction = Math.min(1, Math.max(0, (fit ?? 0) / 100));
  return (
    <span data-fit className={`${PILL} pl-1 ${FIT_PILL[tone]}`}>
      <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
        <circle cx="12" cy="12" r="9" fill="none" strokeWidth="3.5" className="stroke-current opacity-20" />
        {fraction === 0 ? null : (
          <motion.circle
            cx="12" cy="12" r="9" fill="none" strokeWidth="3.5" strokeLinecap="round" transform="rotate(-90 12 12)" className={FIT_STROKE[tone]}
            initial={false}
            animate={{ pathLength: fraction }}
            transition={{ duration: 0.3, ease: [0.23, 1, 0.32, 1] }}
          />
        )}
      </svg>
      {`Fit ${fit === null ? 'n/a' : `${fit}%`}`}
    </span>
  );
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
  // While the grip holds the card it lifts: a deeper, longer shadow (see data-lifting below).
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
      whileHover={{ y: -2 }}
      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
      data-lifting={lifted}
      className="job-card group relative mb-2.5 rounded-2xl bg-surface p-3 shadow-sm transition-shadow duration-200 hover:shadow-lg data-[lifting=true]:shadow-[0_22px_36px_-12px_color-mix(in_srgb,var(--jh-scrim-ink)_45%,transparent),0_6px_12px_-6px_color-mix(in_srgb,var(--jh-scrim-ink)_30%,transparent),0_0_0_1px_color-mix(in_srgb,var(--jh-violet)_35%,transparent)]!"
    >
      <div className="flex items-start gap-2">
        <div className="card-actions">
          <Tip label="Drag to another stage" open={gripTip} onOpenChange={(open) => setGripTip(open && !dragging.current)}>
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
                className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-violet-soft text-violet-ink pointer-coarse:h-10 pointer-coarse:w-10"
                onClick={(event) => { event.stopPropagation(); onOpenJob(job.id); }}
                {...stop}
              >
                <Info className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </Tip>
            {onReject === undefined ? null : (
              <Tip label="Mark as rejected">
                <button
                  type="button"
                  aria-label={`Mark ${job.title} rejected`}
                  data-job-reject={job.id}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full text-ink-muted hover:bg-coral-soft hover:text-coral-ink pointer-coarse:h-10 pointer-coarse:w-10"
                  onClick={(event) => { event.stopPropagation(); onReject(job.id); }}
                  {...stop}
                >
                  <ThumbsDown className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </Tip>
            )}
            <Tip label="Archive this job">
              <button
                type="button"
                aria-label={`Archive ${job.title}`}
                className="inline-flex h-6 w-6 items-center justify-center rounded-full text-ink-muted hover:bg-surface-2 hover:text-ink pointer-coarse:h-10 pointer-coarse:w-10"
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
            <Media kind="company" mediaKey={job.mediaKey} label={job.company} className={`h-7 w-7 rounded-lg ring-1 ring-line ${tileFor(job.company)}`} />
            <small className="line-clamp-2 min-w-0 flex-1 break-words text-xs leading-4 text-ink-muted">{job.company}{job.location === '' ? '' : ` · ${job.location}`}</small>
          </div>
          <b className="block break-words text-sm font-extrabold leading-5 text-ink">{job.title}</b>
        </div>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <FitPill fit={job.fit} tone={tone} />
        {age?.stale === true ? (
          <p className={`${PILL} pl-2 ${FIT_PILL.sun}`}>
            <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {age.text}
          </p>
        ) : null}
      </div>
      {age === null || age.stale ? null : <p className="mt-2 text-xs text-ink-muted">{age.text}</p>}
      {age?.stale !== true ? null : (
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
          {onNudge === undefined ? null : <button type="button" className="inline-flex min-h-6 items-center px-1 text-xs font-bold text-violet-ink hover:underline pointer-coarse:min-h-10" onClick={() => onNudge(job)} {...stop}>Nudge a contact</button>}
          {onReject === undefined ? null : <button type="button" className="inline-flex min-h-6 items-center px-1 text-xs font-bold text-ink-muted hover:underline pointer-coarse:min-h-10" aria-label={`Mark rejected, ${job.title}`} onClick={() => onReject(job.id)} {...stop}>Mark rejected</button>}
        </div>
      )}
      {next === null ? null : (
        // A quiet ghost button with a mouse (the arrow leans 2px toward the next lane on hover); on touch it becomes the full-width tinted button.
        <button
          type="button"
          className="group/move -ml-2 mt-1.5 inline-flex min-h-7 items-center gap-1 rounded-lg px-2 text-xs font-bold text-violet-ink hover:bg-violet-soft pointer-coarse:ml-0 pointer-coarse:mt-2 pointer-coarse:flex pointer-coarse:min-h-11 pointer-coarse:w-full pointer-coarse:items-center pointer-coarse:justify-center pointer-coarse:rounded-xl pointer-coarse:bg-violet-soft pointer-coarse:text-[13px]"
          onClick={() => onAdvance(job.id)}
          {...stop}
        >
          Move to {nextName}
          <ArrowRight className="h-3.5 w-3.5 transition-transform duration-150 ease-out group-hover/move:translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover/move:translate-x-0" aria-hidden="true" />
        </button>
      )}
    </motion.div>
  );
}
