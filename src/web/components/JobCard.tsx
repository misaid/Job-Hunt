import { useRef, useState } from 'react';
import { motion, useDragControls } from 'motion/react';
import { GripVertical, Info, X } from 'lucide-react';
import { Tip } from '@/components/ui/tooltip';
import { dropTarget, fitTone, nextStage, stageAge, STAGES, type BoardStage } from '@/lib/board';
import type { JobPayload } from '../../shared/api-contract';

const TONE_BAR: Record<ReturnType<typeof fitTone>, string> = {
  mint: 'bg-mint', sun: 'bg-sun', coral: 'bg-coral', mute: 'bg-line',
};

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
        onHover(null);
        if (stage !== null) onDrop(job.id, stage);
      }}
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.9 }}
      whileHover={{ y: -2 }}
      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
      className="mb-2.5 rounded-2xl bg-surface p-3 shadow-sm transition-shadow duration-200 hover:shadow-lg"
    >
      <div className="flex items-start gap-2">
        <Tip label="Drag to another stage" open={gripTip} onOpenChange={(open) => setGripTip(open && !dragging.current)}>
          <button
            type="button"
            aria-label={`Drag ${job.title} to another stage`}
            data-drag-handle
            className="-ml-1 mt-0.5 h-6 w-5 shrink-0 cursor-grab touch-none rounded max-md:hidden pointer-coarse:h-11 pointer-coarse:w-9 text-ink-muted hover:bg-surface-2 hover:text-ink active:cursor-grabbing"
            onPointerDown={(event) => { event.preventDefault(); dragging.current = true; setGripTip(false); controls.start(event); }}
            onPointerUp={() => { dragging.current = false; }}
            onPointerCancel={() => { dragging.current = false; }}
          >
            <GripVertical className="mx-auto h-4 w-4" aria-hidden="true" />
          </button>
        </Tip>
        <div className="min-w-0 flex-1">
          <b className="block break-words text-sm font-extrabold leading-5 text-ink">{job.title}</b>
          <small className="block break-words text-xs text-ink-muted">{job.company}{job.location === '' ? '' : ` · ${job.location}`}</small>
        </div>
        <div className="flex shrink-0 items-center gap-1 pointer-coarse:gap-2">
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
      <div className="mt-2 flex items-center gap-2 text-xs font-bold text-ink-muted">
        Fit {job.fit === null ? 'n/a' : `${job.fit}%`}
        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
          <motion.span
            className={`block h-full rounded-full ${TONE_BAR[tone]}`}
            initial={false}
            animate={{ width: `${job.fit ?? 0}%` }}
            transition={{ duration: 0.3, ease: [0.23, 1, 0.32, 1] }}
          />
        </span>
      </div>
      {age === null ? null : (
        <p className={age.stale ? 'mt-2 rounded-lg bg-sun-soft px-2 py-1 text-xs font-bold text-sun-ink' : 'mt-2 text-xs text-ink-muted'}>{age.text}</p>
      )}
      {age?.stale !== true ? null : (
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
          {onNudge === undefined ? null : <button type="button" className="inline-flex min-h-6 items-center px-1 text-xs font-bold text-violet-ink hover:underline pointer-coarse:min-h-10" onClick={() => onNudge(job)} {...stop}>Nudge a contact</button>}
          {onReject === undefined ? null : <button type="button" className="inline-flex min-h-6 items-center px-1 text-xs font-bold text-ink-muted hover:underline pointer-coarse:min-h-10" aria-label={`Mark ${job.title} rejected`} onClick={() => onReject(job.id)} {...stop}>Mark rejected</button>}
        </div>
      )}
      {next === null ? null : (
        <button
          type="button"
          className="mt-2 text-xs font-bold text-violet-ink hover:underline pointer-coarse:flex pointer-coarse:min-h-11 pointer-coarse:w-full pointer-coarse:items-center pointer-coarse:justify-center pointer-coarse:rounded-xl pointer-coarse:bg-violet-soft pointer-coarse:text-[13px] pointer-coarse:no-underline"
          onClick={() => onAdvance(job.id)}
          {...stop}
        >
          Move to {nextName} →
        </button>
      )}
    </motion.div>
  );
}
