import { Fragment, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { X } from 'lucide-react';
import { fitTone, stageLabel, stageTimeline } from '@/lib/board';
import { Button } from '@/components/ui/button';
import { FitTrace } from '@/components/FitTrace';
import { ToolChipRow } from '@/components/ToolChip';
import { stageChips, stageSummary } from '@/lib/activity';
import { useModalFocus } from '@/lib/modal-focus';
import type { JobDetailPayload } from '../../shared/api-contract';

const FIT_TEXT = { mint: 'text-mint-ink', sun: 'text-sun-ink', coral: 'text-coral-ink', mute: 'text-ink-muted' } as const;
const SEGMENT_TONE: Record<string, string> = {
  campaign_started: 'bg-violet-soft', applied: 'bg-violet', phone_screen: 'bg-sun', onsite: 'bg-mint', offer: 'bg-mint', rejected: 'bg-coral', skipped: 'bg-line',
};
const flag = 'rounded-full px-2.5 py-0.5 text-xs font-bold';

export interface JobPanelProps {
  detail: JobDetailPayload;
  onClose: () => void;
  onOpenCampaign: (campaignId: string) => void;
  onOpenOutreach: (jobId: string) => void;
  onClear: (jobId: string) => void;
  onRestore: (jobId: string) => void;
  /** `at` is an ISO time, or null to clear. */
  onSetInterview: (jobId: string, at: string | null) => void;
  /** Saves pasted posting text; an empty string removes it. */
  onSaveDescription: (jobId: string, description: string) => Promise<void>;
}

/** An ISO time as the `YYYY-MM-DDTHH:mm` a datetime-local input wants, in the browser's zone. */
function toLocalInput(iso: string | null): string {
  if (iso === null) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Right-hand drawer with everything known about one job. Esc and the scrim close it (Esc is handled by the app). */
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
  // Modal behaviour (focus in, Tab trapped, focus restored on close); Esc is handled by the app.
  useModalFocus(panel, { initialFocus: '[aria-label="Close"]' });
  const cleared = job.status === 'skipped';
  const total = fit?.total ?? job.fit;
  return (
    <Fragment>
      <motion.div className="fixed inset-0 z-40 bg-scrim-ink/40" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
      <motion.aside
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={job.title}
        className="fixed inset-y-0 right-0 z-50 w-full max-w-md overflow-y-auto overscroll-contain bg-surface p-5 shadow-2xl"
        initial={{ x: 60, opacity: 0 }}
        animate={{ x: 0, opacity: 1 }}
        exit={{ x: 60, opacity: 0 }}
        transition={{ type: 'spring', stiffness: 380, damping: 36 }}
      >
        <button type="button" aria-label="Close" className="absolute right-4 top-4 inline-flex h-8 w-8 items-center justify-center rounded-full text-ink-muted hover:bg-surface-2" onClick={onClose}><X className="h-4 w-4" aria-hidden="true" /></button>
        <h2 className="pr-10 text-xl font-extrabold text-ink">{job.title}</h2>
        <small className="text-ink-muted">{job.company}</small>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          <span className={`${flag} bg-violet-soft text-violet-ink`}>{stageLabel(job.status)}</span>
          {job.location === '' ? null : <span className={`${flag} bg-surface-2 text-ink-muted`}>{job.location}</span>}
          {job.workplaceType === 'unknown' ? null : <span className={`${flag} bg-surface-2 text-ink-muted`}>{job.workplaceType.replace('_', '-')}</span>}
          {job.postedText === '' ? null : <span className={`${flag} bg-surface-2 text-ink-muted`}>{job.postedText}</span>}
        </div>

        <StageHistoryChips history={detail.history ?? []} />
        <StageTimeline history={detail.history ?? []} />

        {total === null ? null : (
          <div className="mt-4 flex items-center gap-4">
            <div className={`text-5xl font-extrabold tabular-nums ${FIT_TEXT[fitTone(total)]}`}>{total}</div>
            {fit === null ? null : (
              <ul className="text-sm text-ink-muted">
                {fit.partial ? null : <li>Skills match · {fit.breakdown.skills}/50</li>}
                <li>Title match · {fit.breakdown.title}/40</li>
                <li>Location · {fit.breakdown.location}/10</li>
              </ul>
            )}
          </div>
        )}

        {fit === null ? null : (
          <>
            <h4 className="mb-1.5 mt-5 text-sm font-extrabold text-ink">Skills</h4>
            {fit.partial && fit.matchedSkills.length + fit.missingSkills.length === 0 ? <p className="mb-1.5 text-xs text-ink-muted">Skills unknown without a description</p> : null}
            <div className="flex flex-wrap gap-1.5">
              {fit.matchedSkills.map((skill) => <span key={skill} className={`${flag} bg-mint-soft text-mint-ink`}>✓ {skill}</span>)}
              {fit.missingSkills.map((skill) => <span key={skill} className={`${flag} bg-surface-2 text-ink-muted`}>{skill}</span>)}
            </div>
            <FitTrace fit={fit} />
          </>
        )}

        <h4 className="mb-1.5 mt-5 text-sm font-extrabold text-ink">Description</h4>
        {editing ? (
          <div className="space-y-2">
            <textarea aria-label="Job description" className="h-48 w-full rounded-xl bg-surface-2 p-2.5 text-sm text-ink" value={draft} onChange={(event) => setDraft(event.target.value)} />
            <div className="flex gap-2">
              <button type="button" disabled={saving} className="rounded-xl bg-violet px-3 py-1.5 text-xs font-bold text-on-violet disabled:opacity-50" onClick={() => void saveDescription()}>Save description</button>
              <button type="button" disabled={saving} className="rounded-xl bg-surface-2 px-3 py-1.5 text-xs font-bold text-ink" onClick={() => { setDraft(description); setEditing(false); }}>Cancel</button>
            </div>
          </div>
        ) : description === '' ? (
          <>
            <p className="text-sm text-ink-muted">No description saved for this job.</p>
            <button type="button" className="mt-1 text-xs font-bold text-violet-ink hover:underline" onClick={() => { setDraft(''); setEditing(true); }}>Paste the description</button>
          </>
        ) : (
          <>
            <p className={`whitespace-pre-line text-sm text-ink ${more ? '' : 'line-clamp-4'}`}>{description}</p>
            <button type="button" className="mt-1 text-xs font-bold text-violet-ink hover:underline" onClick={() => setMore(!more)}>{more ? 'Show less' : 'Show more'}</button>
            <button type="button" className="ml-3 mt-1 text-xs font-bold text-violet-ink hover:underline" onClick={() => { setDraft(description); setEditing(true); }}>Edit</button>
          </>
        )}

        <h4 className="mb-1.5 mt-5 text-sm font-extrabold text-ink">Best contacts for this job</h4>
        {topContacts.length === 0 ? (
          <p className="text-sm text-ink-muted">No contacts found yet.</p>
        ) : (
          <ul className="space-y-1.5">
            {topContacts.map((contact) => (
              <li key={contact.id} className="flex flex-wrap items-center gap-2 text-sm">
                <b className="text-ink">{contact.name}</b>
                <span className={`${flag} bg-surface-2 text-ink-muted`}>{contact.status}</span>
                <small className="text-ink-muted">{contact.headline} · score {contact.score}</small>
              </li>
            ))}
          </ul>
        )}
        {campaign === null ? null : (
          <button type="button" className="mt-2 text-sm font-bold text-violet-ink hover:underline" onClick={() => onOpenCampaign(campaign.id)}>
            {campaign.targets > topContacts.length ? `See all ${campaign.targets} in ${campaign.company} campaign →` : `Open ${campaign.company} campaign →`}
          </button>
        )}

        {cleared ? null : (
          <>
            <h4 className="mb-1.5 mt-5 text-sm font-extrabold text-ink">Interview</h4>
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
                className="rounded-xl bg-surface-2 px-3 py-1.5 text-sm font-bold text-ink disabled:opacity-50"
                onClick={() => onSetInterview(job.id, new Date(interview).toISOString())}
              >
                Save
              </button>
              {job.interviewAt === null ? null : (
                <button type="button" className="text-sm font-bold text-violet-ink hover:underline" onClick={() => { setInterview(''); onSetInterview(job.id, null); }}>Clear interview</button>
              )}
            </div>
          </>
        )}

        <div className="mt-6 flex gap-2">
          {cleared ? null : <Button type="button" variant="cta" className="px-3.5" onClick={() => onOpenOutreach(job.id)}>Open in Outreach</Button>}
          {cleared
            ? <Button type="button" variant="soft" className="px-3.5" onClick={() => onRestore(job.id)}>Restore</Button>
            : <Button type="button" variant="soft" className="px-3.5" onClick={() => onClear(job.id)}>Archive job</Button>}
        </div>
      </motion.aside>
    </Fragment>
  );
}

/** Read-only: one segment per stage the job has been in, from the stored history. */
/** The stage history as a row of chips with a count line. The timeline below keeps the day counts. */
function StageHistoryChips({ history }: { history: { status: string; at: string }[] }) {
  const chips = stageChips(history, new Date());
  if (chips.length === 0) return null;
  return <ToolChipRow label="Stage history" summary={stageSummary(chips)} chips={chips} className="mt-4" />;
}

function StageTimeline({ history }: { history: { status: string; at: string }[] }) {
  const segments = stageTimeline(history, new Date());
  if (segments.length === 0) return null;
  const date = (iso: string): string => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return (
    <section aria-label="Stage timeline" className="mt-4">
      <h4 className="mb-1.5 text-sm font-extrabold text-ink">Timeline</h4>
      <div className="flex h-2 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
        {segments.map((segment, i) => <span key={`${segment.at}-${i}`} className={`block h-full ${SEGMENT_TONE[segment.status] ?? 'bg-line'}`} style={{ width: `${segment.share * 100}%` }} />)}
      </div>
      <ol className="mt-2 space-y-0.5 text-xs text-ink-muted">
        {segments.map((segment, i) => (
          <li key={`${segment.at}-${i}`}><b className="text-ink">{segment.label}</b> · {date(segment.at)}{i === segments.length - 1 ? (segment.days === 0 ? ' · today' : ` · ${segment.days} ${segment.days === 1 ? 'day' : 'days'} so far`) : ` · ${segment.days} ${segment.days === 1 ? 'day' : 'days'}`}</li>
        ))}
      </ol>
    </section>
  );
}
