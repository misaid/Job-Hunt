import { Fragment, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { X } from 'lucide-react';
import { fitTone, stageLabel, stageTimeline, STAGES } from '@/lib/board';
import { Media } from '@/components/Media';
import { Button } from '@/components/ui/button';
import { FitTrace } from '@/components/FitTrace';
import { statusLabel } from '@/lib/labels';
import { useModalFocus } from '@/lib/modal-focus';
import type { JobDetailPayload } from '../../shared/api-contract';

const FIT_TEXT = { mint: 'text-mint-ink', sun: 'text-sun-ink', coral: 'text-coral-ink', mute: 'text-ink-muted' } as const;
const SEGMENT_TONE: Record<string, string> = {
  campaign_started: 'bg-accent', applied: 'bg-primary', phone_screen: 'bg-sun', onsite: 'bg-mint', offer: 'bg-mint', rejected: 'bg-coral', skipped: 'bg-line',
};
const flag = 'rounded-full px-2.5 py-0.5 text-xs font-medium';

export interface JobPanelProps {
  detail: JobDetailPayload;
  onClose: () => void;
  onOpenCampaign: (campaignId: string) => void;
  onOpenOutreach: (jobId: string) => void;
  onClear: (jobId: string) => void;
  onRestore: (jobId: string) => void;
  onSetInterview: (jobId: string, at: string | null) => void;
  onSaveDescription: (jobId: string, description: string) => Promise<void>;
}

function toLocalInput(iso: string | null): string {
  if (iso === null) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function JobPanel({ detail, onClose, onOpenCampaign, onOpenOutreach, onClear, onRestore, onSetInterview, onSaveDescription }: JobPanelProps) {
  const { job, fit, description, campaign, topContacts } = detail;
  const [more, setMore] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(detail.description);
  const [saving, setSaving] = useState(false);
  const saveDescription = async (): Promise<void> => {
    setSaving(true);
    try {
      await onSaveDescription(job.id, draft);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };
  const [interview, setInterview] = useState(toLocalInput(detail.job.interviewAt));
  const panel = useRef<HTMLElement>(null);
  useModalFocus(panel, { initialFocus: '[aria-label="Close"]' });
  const cleared = job.status === 'skipped';
  const total = fit?.total ?? job.fit;
  const current = stageTimeline(detail.history ?? [], new Date()).at(-1);
  const waitingDays = job.status === 'applied' && current !== undefined && current.days >= 7 ? current.days : null;
  return (
    <Fragment>
      <motion.div className="fixed inset-0 z-40 bg-scrim opacity-60" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
      <motion.aside
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={job.title}
        className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[35rem] flex-col [&>button]:self-start overflow-y-auto overscroll-contain bg-surface px-6 pt-6 shadow-[0_0_40px_-20px_color-mix(in_srgb,var(--jh-scrim-ink)_40%,transparent)]"
        initial={{ x: 60, opacity: 0 }}
        animate={{ x: 0, opacity: 1 }}
        exit={{ x: 60, opacity: 0 }}
        transition={{ type: 'spring', stiffness: 380, damping: 36 }}
      >
        <button type="button" aria-label="Close" className="absolute right-4 top-4 inline-flex h-8 w-8 items-center justify-center rounded-full text-ink-muted hover:bg-surface-2" onClick={onClose}><X className="h-4 w-4" aria-hidden="true" /></button>
        <div className="flex items-center gap-3 pr-10">
          <Media kind="company" mediaKey={job.mediaKey} label={job.company} className="h-11 w-11 shrink-0 rounded-xl ring-1 ring-line" />
          <div className="min-w-0">
            <h2 className="text-2xl font-semibold leading-8 text-ink">{job.title}</h2>
            <p className="text-sm text-ink-muted">{[job.company, job.location, job.workplaceType === 'unknown' ? '' : job.workplaceType.replace('_', '-'), job.postedText].filter(Boolean).join(' · ')}</p>
          </div>
        </div>
        <StageSteps status={job.status} />
        {waitingDays === null ? null : (
          <div className="mt-4 rounded-xl bg-surface-2 px-3.5 py-3 text-sm text-ink">
            <p>No reply for {waitingDays} days. Someone at {job.company} may be able to nudge it.</p>
            <button type="button" className="mt-2 inline-flex h-8 items-center rounded-lg bg-surface px-3 font-medium shadow-[inset_0_0_0_1px_var(--jh-line)] hover:bg-canvas pointer-coarse:h-11" onClick={() => (campaign === null ? onOpenOutreach(job.id) : onOpenCampaign(campaign.id))}>Find a contact</button>
          </div>
        )}

        <StageTimeline history={detail.history ?? []} />

        {total === null ? null : (
          <div className="mt-8 border-t border-line pt-5">
            <div>
              <div className="text-sm font-semibold text-ink">Fit</div>
              <div className={`text-2xl font-semibold leading-8 tabular-nums ${FIT_TEXT[fitTone(total)]}`}>{total}<span className="text-sm font-normal text-ink-muted"> / 100</span></div>
            </div>
            {fit === null ? null : (
              <ul className="mt-3 space-y-1 text-sm tabular-nums text-ink-muted">
                {fit.partial ? null : <li>Skills match · {fit.breakdown.skills}/50</li>}
                <li>Title match · {fit.breakdown.title}/40</li>
                <li>Location · {fit.breakdown.location}/10</li>
              </ul>
            )}
          </div>
        )}

        {fit === null ? null : (
          <>
            <h3 className="mb-2 mt-8 text-sm font-semibold text-ink">Skills</h3>
            {fit.partial && fit.matchedSkills.length + fit.missingSkills.length === 0 ? <p className="mb-1.5 text-xs text-ink-muted">Skills unknown without a description</p> : null}
            <div className="flex flex-wrap gap-1.5">
              {fit.matchedSkills.map((skill) => <span key={skill} className={`${flag} bg-mint-soft text-mint-ink`}>✓ {skill}</span>)}
              {fit.missingSkills.map((skill) => <span key={skill} className={`${flag} bg-surface-2 text-ink-muted`}>{skill}</span>)}
            </div>
            <FitTrace fit={fit} />
          </>
        )}

        <h3 className="mb-2 mt-8 text-sm font-semibold text-ink">Description</h3>
        {editing ? (
          <div className="space-y-2">
            <textarea aria-label="Job description" className="h-48 w-full rounded-xl bg-surface-2 p-2.5 text-sm text-ink" value={draft} onChange={(event) => setDraft(event.target.value)} />
            <div className="flex gap-2">
              <button type="button" disabled={saving} className="rounded-xl bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50" onClick={() => void saveDescription()}>Save description</button>
              <button type="button" disabled={saving} className="rounded-xl bg-surface-2 px-3 py-1.5 text-xs font-medium text-ink" onClick={() => { setDraft(description); setEditing(false); }}>Cancel</button>
            </div>
          </div>
        ) : description === '' ? (
          <>
            <p className="text-sm text-ink-muted">No description saved.</p>
            <button type="button" className="mt-2 inline-flex h-9 shrink-0 items-center self-start rounded-[0.625rem] px-3 text-sm font-medium text-ink shadow-[inset_0_0_0_1px_var(--jh-line)] hover:bg-surface-2 max-md:min-h-11 pointer-coarse:h-11" onClick={() => { setDraft(''); setEditing(true); }}>Paste the description</button>
          </>
        ) : (
          <>
            <p className={`whitespace-pre-line text-sm text-ink ${more ? '' : 'line-clamp-4'}`}>{description}</p>
            <button type="button" className="mt-1 text-xs font-medium text-accent-foreground hover:underline" onClick={() => setMore(!more)}>{more ? 'Show less' : 'Show more'}</button>
            <button type="button" className="ml-3 mt-1 text-xs font-medium text-accent-foreground hover:underline" onClick={() => { setDraft(description); setEditing(true); }}>Edit</button>
          </>
        )}

        <h3 className="mb-2 mt-8 text-sm font-semibold text-ink">Best contacts</h3>
        {topContacts.length === 0 ? (
          <p className="text-sm text-ink-muted">No contacts found.</p>
        ) : (
          <ul className="space-y-1.5">
            {topContacts.map((contact) => (
              <li key={contact.id} className="flex flex-wrap items-center gap-2 text-sm">
                <b className="text-ink">{contact.name}</b>
                {contact.status === null ? null : <span className={`${flag} bg-surface-2 text-ink-muted`}>{statusLabel(contact.status)}</span>}
                <small className="text-ink-muted">{contact.headline} · score {contact.score}</small>
              </li>
            ))}
          </ul>
        )}
        {campaign === null ? null : (
          <button type="button" className="mt-2 text-sm font-medium text-accent-foreground hover:underline" onClick={() => onOpenCampaign(campaign.id)}>
            {campaign.targets > topContacts.length ? `See all ${campaign.targets} in ${campaign.company} campaign →` : `Open ${campaign.company} campaign →`}
          </button>
        )}

        {cleared ? null : (
          <>
            <h3 className="mb-2 mt-8 text-sm font-semibold text-ink">Interview</h3>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="datetime-local"
                aria-label="Interview time"
                value={interview}
                onChange={(event) => setInterview(event.target.value)}
                className="rounded-xl bg-surface-2 px-3 py-1.5 text-sm text-ink"
              />
              <button
                type="button"
                disabled={interview === ''}
                className="rounded-xl bg-surface-2 px-3 py-1.5 text-sm font-medium text-ink disabled:opacity-50"
                onClick={() => onSetInterview(job.id, new Date(interview).toISOString())}
              >
                Save
              </button>
              {job.interviewAt === null ? null : (
                <button type="button" className="text-sm font-medium text-accent-foreground hover:underline" onClick={() => { setInterview(''); onSetInterview(job.id, null); }}>Clear interview</button>
              )}
            </div>
          </>
        )}

        <div className="sticky bottom-0 -mx-6 mt-auto flex shrink-0 gap-2 border-t border-line bg-surface px-6 py-4">
          {cleared ? null : <Button type="button" variant="cta" className="px-3.5" onClick={() => onOpenOutreach(job.id)}>Open in Outreach</Button>}
          {cleared
            ? <Button type="button" variant="soft" className="px-3.5" onClick={() => onRestore(job.id)}>Restore</Button>
            : <Button type="button" variant="soft" className="px-3.5" onClick={() => onClear(job.id)}>Archive job</Button>}
        </div>
      </motion.aside>
    </Fragment>
  );
}

/** Five steps share one row, so each name is one word. */
const STEP_NAME: Partial<Record<string, string>> = { campaign_started: 'Campaign', phone_screen: 'Screen' };

function StageSteps({ status }: { status: string }) {
  const at = STAGES.findIndex((stage) => stage.id === status);
  if (at === -1) return <p className="mt-4"><span className={`${flag} bg-surface-2 text-ink`}>{stageLabel(status)}</span></p>;
  return (
    <ol aria-label="Stage" className="mt-5 flex gap-1.5">
      {STAGES.map((stage, i) => (
        <li key={stage.id} aria-current={i === at ? 'step' : undefined} className="min-w-0 flex-1">
          <span aria-hidden="true" className={`block h-1 rounded-full ${i <= at ? 'bg-primary' : 'bg-surface-2'}`} />
          <span className={`mt-1.5 block truncate text-xs ${i === at ? 'font-medium text-ink' : 'text-ink-muted'}`}>{STEP_NAME[stage.id] ?? stage.name}</span>
        </li>
      ))}
    </ol>
  );
}

function StageTimeline({ history }: { history: { status: string; at: string }[] }) {
  const segments = stageTimeline(history, new Date());
  if (segments.length === 0) return null;
  const date = (iso: string): string => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return (
    <section aria-label="Stage timeline" className="mt-4">
      <h3 className="mb-2.5 text-sm font-semibold text-ink">Timeline</h3>
      <ol className="text-sm text-ink-muted">
        {segments.map((segment, i) => (
          <li key={`${segment.at}-${i}`} className="relative flex items-baseline gap-2.5 pb-2.5 last:pb-0">
            {i === segments.length - 1 ? null : <span aria-hidden="true" className="absolute left-[3.5px] top-4 h-[calc(100%-0.75rem)] w-px bg-line" />}
            <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${SEGMENT_TONE[segment.status] ?? 'bg-line'}`} />
            <span><b className="font-medium text-ink">{segment.label}</b> · {date(segment.at)}{i === segments.length - 1 ? (segment.days === 0 ? ' · today' : ` · ${segment.days} ${segment.days === 1 ? 'day' : 'days'} so far`) : ` · ${segment.days} ${segment.days === 1 ? 'day' : 'days'}`}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
