import type { ReactNode } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { formatCount, formatDate } from '@/lib/format';
import { ScheduledTaskList } from '@/views/ScheduledTasks';
import type { MePayload, ScheduledPayload } from '../../shared/api-contract';

function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-w-0 border-t border-line pt-4 first:border-t-0 first:pt-0">
      <h4 className="mb-2 text-sm font-extrabold text-ink">{title}</h4>
      {children}
    </section>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1 text-sm">
      <span className="text-ink-muted">{label}</span>
      <b className="tabular-nums text-ink">{value}</b>
    </div>
  );
}

const Chip = ({ children }: { children: ReactNode }) => (
  <span className="rounded-full bg-sun-soft px-2 py-0.5 text-xs font-bold text-sun-ink">{children}</span>
);

/** Read-only: everything the app holds about its owner. Secrets are named, never shown. */
export default function YourData({ payload, scheduled = null, now }: { payload: MePayload; /** The scheduled tasks, when the owner has them; the section shows them as compact rows under the count. */ scheduled?: ScheduledPayload | null; now?: Date }) {
  const { profile, stored, connections } = payload;
  return (
    <Card><CardContent className="pt-5">
      <div className="space-y-5">
        <p className="text-sm text-ink-muted">
          Everything the app keeps about you, on this machine. Nothing here leaves it. Keys and cookies are never shown, only that they exist.
        </p>

        <Section title="Your profile">
          {profile === null ? (
            <p className="text-sm text-ink-muted">No profile saved yet.</p>
          ) : (
            <div className="space-y-2 text-sm">
              <p className="font-bold text-ink">{profile.headline}</p>
              <p className="text-ink">{profile.summary}</p>
              {profile.location ? <p className="text-ink-muted">{profile.location}</p> : null}
              <div className="flex flex-wrap gap-1.5">{profile.skills.map((s) => <Chip key={s}>{s}</Chip>)}</div>
              {profile.targetRoles.length > 0 ? <p className="text-ink-muted">Looking for: {profile.targetRoles.join(', ')}</p> : null}
              {profile.proofPoints.length > 0 ? (
                <ul className="list-disc pl-5 text-ink">{profile.proofPoints.map((p) => <li key={p}>{p}</li>)}</ul>
              ) : null}
              {profile.links && profile.links.length > 0 ? <p className="break-all text-ink-muted">{profile.links.join(' · ')}</p> : null}
              <p className="text-xs text-ink-muted">Updated {formatDate(profile.updatedAt)}</p>
            </div>
          )}
        </Section>

        <Section title="Your files">
          <ul className="space-y-2 text-sm">
            {payload.files.map((f) => (
              <li key={f.name} className="min-w-0">
                {f.text !== null ? (
                  <details>
                    <summary className="cursor-pointer font-bold text-ink">{f.name}</summary>
                    <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-2 p-2 text-xs text-ink">{f.text}</pre>
                  </details>
                ) : (
                  <span className="font-bold text-ink">{f.name}</span>
                )}
                <span className="block text-xs text-ink-muted">
                  {f.purpose} · {bytes(f.bytes)} · changed {formatDate(f.modifiedAt)}
                  {f.text === null ? ' · too long to show here' : ''}
                </span>
              </li>
            ))}
          </ul>
          {payload.resumeFiles.length > 0 ? (
            <div className="mt-3">
              <p className="mb-1 text-xs font-bold text-ink-muted">Resume files</p>
              <ul className="flex flex-wrap gap-1.5">{payload.resumeFiles.map((n) => <li key={n}><Chip>{n}</Chip></li>)}</ul>
            </div>
          ) : null}
        </Section>

        <Section title="What is stored">
          <Row label="People" value={formatCount(stored.people)} />
          <Row label="Campaigns" value={formatCount(stored.campaigns)} />
          <Row label="Jobs" value={formatCount(stored.jobs)} />
          <Row label="Messages sent" value={formatCount(stored.messagesSent)} />
          <Row label="Logged interactions" value={formatCount(stored.interactions)} />
          <Row label="Approvals" value={formatCount(stored.approvals)} />
          <Row label="Message variants" value={formatCount(stored.variants)} />
          <Row label="Scheduled tasks" value={formatCount(stored.scheduledTasks)} />
          {scheduled === null || scheduled.tasks.length === 0 ? null : (
            <div className="mb-1 mt-1 rounded-2xl bg-surface-2 px-3 py-1"><ScheduledTaskList tasks={scheduled.tasks} now={now ?? new Date()} compact /></div>
          )}
          {stored.firstActivityAt !== null ? (
            <p className="mt-1 text-xs text-ink-muted">Activity from {formatDate(stored.firstActivityAt)} to {formatDate(stored.lastActivityAt)}</p>
          ) : null}
          <p className="mt-2 text-sm text-ink-muted">
            Custom prompts: {payload.customPrompts.length === 0 ? 'none, the defaults are in use' : payload.customPrompts.join(', ')}
          </p>
        </Section>

        <Section title="Access and logins">
          <div className="flex flex-wrap items-center gap-1.5 text-sm">
            <span className="text-ink-muted">Connected tools:</span>
            {connections.mcpClients.length === 0 ? <span className="text-ink-muted">none</span> : connections.mcpClients.map((c) => <Chip key={c}>{c}</Chip>)}
          </div>
          <Row label="Dashboard token" value={connections.dashboardToken ? 'saved' : 'none'} />
          <Row label="LinkedIn browser login" value={connections.linkedinBrowserProfile ? 'saved' : 'none'} />
        </Section>

        <Section title="Logs, backups and location">
          {payload.logs.map((l) => <Row key={l.name} label={l.name} value={bytes(l.bytes)} />)}
          <Row label={`Backups (${formatCount(payload.backups.count)})`} value={bytes(payload.backups.bytes)} />
          <dl className="mt-2 space-y-1 text-xs text-ink-muted">
            <div><dt className="inline">App data: </dt><dd className="inline break-all">{payload.locations.data}</dd></div>
            <div><dt className="inline">Your files: </dt><dd className="inline break-all">{payload.locations.jobhunt}</dd></div>
          </dl>
        </Section>
      </div>
    </CardContent></Card>
  );
}
