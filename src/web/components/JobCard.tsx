import { useRef, useState } from 'react';
import { motion, useDragControls } from 'motion/react';
import { Clock, Ellipsis, GripVertical, Info, ThumbsDown, X } from 'lucide-react';
import { BottomSheet, SheetAction } from '@/components/BottomSheet';
import { Media } from '@/components/Media';
import { Tip } from '@/components/ui/tooltip';
import { dropTarget, fitTone, nextStage, stageAge, STAGES, type BoardStage } from '@/lib/board';
import { useIsFinePointer, useIsPhone } from '@/lib/media';
import type { JobPayload } from '../../shared/api-contract';

type Tone = ReturnType<typeof fitTone>;

const PILL = 'inline-flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs font-medium leading-4 tabular-nums';

export const FIT_PILL: Record<Tone, string> = {
  mint: 'bg-mint-soft text-mint-ink', sun: 'bg-sun-soft text-sun-ink', coral: 'bg-coral-soft text-coral-ink', mute: 'bg-surface-2 text-ink-muted',
};
export const FIT_STROKE: Record<Tone, string> = {
  mint: 'var(--jh-mint-ink)', sun: 'var(--jh-sun-ink)', coral: 'var(--jh-coral-ink)', mute: 'var(--jh-ink-muted)',
};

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
  onReject?: (id: string) => void;
  now?: Date;
}

export function JobCard({ job, onOpenJob, onClear, onAdvance, onDrop, onHover, onReject, now }: JobCardProps) {
  const phone = useIsPhone();
  const fine = useIsFinePointer();
  const full = stageAge(job, now ?? new Date());
  const age = full === null ? null : { ...full, text: full.text.replace(/^[^·]+· /, '') };
  const next = nextStage(job.status);
  const nextName = STAGES.find((stage) => stage.id === next)?.name;
  const tone = fitTone(job.fit);
  const stop = { onPointerDown: (event: React.PointerEvent) => event.stopPropagation() };
  // With a mouse any part of the card starts a drag. On touch only the grip does, so a finger that lands elsewhere scrolls the page instead of being captured.
  const controls = useDragControls();
  // The grip's tooltip is held shut from the press until the drag ends, so it never rides along with the card.
  const [gripTip, setGripTip] = useState(false);
  const dragging = useRef(false);
  // A drag that ends over the card would otherwise be read as a click and open the job.
  const moved = useRef(false);
  const [lifted, setLifted] = useState(false);
  return (
    <motion.div
      layout
      layoutId={`job-${job.id}`}
      drag
      dragListener={fine}
      dragControls={controls}
      dragSnapToOrigin
      dragMomentum={false}
      dragElastic={0.12}
      whileDrag={{ scale: 1.04, zIndex: 60, cursor: 'grabbing' }}
      onDragStart={() => { moved.current = true; dragging.current = true; setLifted(true); setGripTip(false); }}
      onDrag={(_, info) => onHover(stageAt(info.point, job.status))}
      onDragEnd={(_, info) => {
        const stage = stageAt(info.point, job.status);
        dragging.current = false;
        setLifted(false);
        window.setTimeout(() => { moved.current = false; }, 60);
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
        <PhoneJobFace job={job} tone={tone} age={age} nextName={next === null ? undefined : nextName} onOpenJob={onOpenJob} onClear={onClear} onReject={onReject} onAdvance={onAdvance} />
      ) : (
      <div
        data-lifting={lifted}
        onClick={(event) => { if (!moved.current && !(event.target as HTMLElement).closest('button, a')) onOpenJob(job.id); }}
        className="job-card cursor-pointer select-none rounded-xl bg-surface p-3.5 md:pointer-fine:pr-11 shadow-[0_0_0_1px_var(--jh-line)] data-[lifting=true]:shadow-[0_0_0_1px_var(--jh-line),0_10px_20px_-14px_var(--jh-scrim)]!"
      >
      <div className="flex items-start gap-3">
        <div className="card-actions">
          <Tip label="Drag to move" open={gripTip} onOpenChange={(open) => setGripTip(open && !dragging.current)}>
            <button
              type="button"
              aria-label={`Drag ${job.title} to another stage`}
              data-drag-handle
              className="order-first -ml-1 mt-0.5 h-6 w-5 shrink-0 cursor-grab touch-none rounded max-md:hidden pointer-coarse:h-11 pointer-coarse:w-9 pointer-fine:hidden text-ink-muted hover:bg-surface-2 hover:text-ink active:cursor-grabbing"
              onPointerDown={(event) => { if (fine) return; event.preventDefault(); controls.start(event); }}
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
        <Media kind="company" mediaKey={job.mediaKey} label={job.company} className="h-10 w-10 rounded-xl ring-1 ring-line [&_.monogram]:text-sm" />
        <div className="min-w-0 flex-1">
          <small className="block break-words text-xs leading-4 text-ink-muted">{job.company}{job.location === '' ? '' : ` · ${job.location}`}</small>
          <b className="mt-0.5 block break-words text-[15px] font-medium leading-5 text-ink">{job.title}</b>
        </div>
      </div>
      <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <FitPill fit={job.fit} tone={tone} />
        {age === null ? null : age.stale ? (
          <p className="flex min-w-0 items-center gap-1 text-xs text-sun-ink" title={age.text}>
            <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="text-sun-ink">{age.text}</span>
          </p>
        ) : <p className="min-w-0 text-xs text-ink-muted">{age.text}</p>}
      </div>
      </div>
      )}
    </motion.div>
  );
}

type Age = ReturnType<typeof stageAge>;

function PhoneJobFace({ job, tone, age, nextName, onOpenJob, onClear, onReject, onAdvance }: {
  job: JobPayload; tone: Tone; age: Age; nextName: string | undefined;
  onOpenJob: (id: string) => void; onClear: (id: string) => void; onReject: ((id: string) => void) | undefined; onAdvance: (id: string) => void;
}) {
  const [menu, setMenu] = useState(false);
  const place = `${job.company}${job.location === '' ? '' : ` · ${job.location}`}`;
  return (
    <div className="job-card rounded-2xl bg-surface pb-1 pl-3 pr-1 pt-3 shadow-[0_0_0_1px_var(--jh-line)]">
      <div className="flex items-start gap-2.5">
        <Media kind="company" mediaKey={job.mediaKey} label={job.company} className="h-9 w-9 shrink-0 rounded-lg ring-1 ring-line" />
        <button type="button" data-job-details={job.id} aria-label={`Details for ${job.title}`} onClick={() => onOpenJob(job.id)} className="min-w-0 flex-1 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <b className="line-clamp-2 break-words text-[15px] font-semibold leading-5 text-ink">{job.title}</b>
          <small className="mt-0.5 block truncate text-xs text-ink-muted">{place}</small>
        </button>
        <button type="button" aria-label={`Actions for ${job.title}`} aria-haspopup="dialog" onClick={() => setMenu(true)} className="-mt-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-muted outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-surface-2">
          <Ellipsis className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      <div className="flex min-h-11 flex-wrap items-center gap-x-2.5 pr-2 pt-1">
        {job.fit === null ? null : <FitPill fit={job.fit} tone={tone} />}
        {age === null ? null : age.stale ? (
          <span className={`${PILL} ${FIT_PILL.sun}`}><Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{age.text}</span>
        ) : <span className="truncate text-xs text-ink-muted">{age.text}</span>}
      </div>
      <BottomSheet open={menu} onClose={() => setMenu(false)} label={`Actions for ${job.title}`} title={job.title}>
        <div className="space-y-1 pb-1">
          <SheetAction onClick={() => { setMenu(false); onOpenJob(job.id); }}>Details</SheetAction>
          {nextName === undefined ? null : <SheetAction onClick={() => { setMenu(false); onAdvance(job.id); }}>Move to {nextName}</SheetAction>}
          {onReject === undefined ? null : <SheetAction danger note="Moves it to Rejected. You can restore it." onClick={() => { setMenu(false); onReject(job.id); }}>Mark rejected</SheetAction>}
          <SheetAction note="Hides it from the board. You can restore it." onClick={() => { setMenu(false); onClear(job.id); }}>Archive</SheetAction>
        </div>
      </BottomSheet>
    </div>
  );
}
