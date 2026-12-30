import type { ReactNode } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { formatCount, formatDate } from '@/lib/format';
import type { MePayload } from '../../shared/api-contract';

function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-w-0 border-t border-line pt-4 first:border-t-0 first:pt-0">
      <h4 className="mb-2 text-sm font-semibold text-ink">{title}</h4>
      {children}
    </section>
  );
}

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="grid gap-x-4 sm:grid-cols-[7.5rem_minmax(0,1fr)]">
    <dt className="text-ink-muted">{label}</dt>
    <dd className="min-w-0 text-ink">{children}</dd>
  </div>
);

function Row({ label, value, n }: { label: string; value: ReactNode; n?: number }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1 text-sm">
      <span className="text-ink-muted">{label}</span>
      <b className={`text-right font-medium tabular-nums ${n === 0 ? 'text-ink-muted' : 'text-ink'}`}>{value}</b>
    </div>
  );
}

/** A neutral chip: amber means a warning elsewhere in the app, and a skill or a connected tool is not one. */
const Chip = ({ children }: { children: ReactNode }) => (
  <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs font-medium text-ink">{children}</span>
);

export default function YourData({ payload }: { payload: MePayload }) {
  const { profile, stored, connections } = payload;
  return (
    <Card><CardContent className="p-0">
      <div className="space-y-5">
        <div>
          <h3 className="card-h">Your data</h3>
          <p className="mt-1 text-sm text-ink-muted">Kept on this machine. Keys and cookies are never shown.</p>
        </div>

        <Section title="Your profile">
          {profile === null ? (
            <p className="text-sm text-ink-muted">No profile saved yet.</p>
          ) : (
            <div className="text-sm">
              <dl className="space-y-2.5">
                <Fact label="Headline">{profile.headline}</Fact>
                <Fact label="Summary">{profile.summary}</Fact>
                {profile.location ? <Fact label="Location">{profile.location}</Fact> : null}
                <Fact label="Skills"><span className="flex flex-wrap gap-1.5">{profile.skills.map((s) => <Chip key={s}>{s}</Chip>)}</span></Fact>
                {profile.targetRoles.length > 0 ? <Fact label="Looking for">{profile.targetRoles.join(', ')}</Fact> : null}
                {profile.proofPoints.length > 0 ? <Fact label="Highlights"><ul>{profile.proofPoints.map((p) => <li key={p}>{p}</li>)}</ul></Fact> : null}
                {profile.links && profile.links.length > 0 ? <Fact label="Links"><span className="break-all">{profile.links.join(' · ')}</span></Fact> : null}
              </dl>
              <p className="mt-3 text-xs text-ink-muted">Updated {formatDate(profile.updatedAt)}</p>
            </div>
          )}
        </Section>

        <Section title="Your files">
          <ul className="space-y-2 text-sm">
            {payload.files.map((f) => (
              <li key={f.name} className="min-w-0">
                {f.text !== null ? (
                  <details>
                    <summary className="cursor-pointer font-medium text-ink">{f.name}</summary>
                    <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-2 p-2 text-xs text-ink">{f.text}</pre>
                  </details>
                ) : (
                  <span className="font-medium text-ink">{f.name}</span>
                )}
                <span className="block text-xs text-ink-muted">
                  {f.purpose} · {bytes(f.bytes)} · changed {formatDate(f.modifiedAt)}
                  {f.text === null ? ' · too long to show' : ''}
                </span>
              </li>
            ))}
          </ul>
          {payload.resumeFiles.length > 0 ? (
            <div className="mt-3">
              <p className="mb-1 text-xs font-medium text-ink-muted">Resume files</p>
              <ul className="flex flex-wrap gap-1.5">{payload.resumeFiles.map((n) => <li key={n}><Chip>{n}</Chip></li>)}</ul>
            </div>
          ) : null}
        </Section>

        <details className="border-t border-line pt-4">
        <summary className="flex cursor-pointer items-center text-sm font-semibold text-ink">What is stored, logins and file locations</summary>
        <div className="mt-4 space-y-5">
        <Section title="What is stored">
          <Row label="People" value={formatCount(stored.people)} n={stored.people} />
          <Row label="Campaigns" value={formatCount(stored.campaigns)} n={stored.campaigns} />
          <Row label="Jobs" value={formatCount(stored.jobs)} n={stored.jobs} />
          <Row label="Messages sent" value={formatCount(stored.messagesSent)} n={stored.messagesSent} />
          <Row label="Logged interactions" value={formatCount(stored.interactions)} n={stored.interactions} />
          <Row label="Approvals" value={formatCount(stored.approvals)} n={stored.approvals} />
          <Row label="Message variants" value={formatCount(stored.variants)} n={stored.variants} />
          <Row label="Scheduled tasks" value={formatCount(stored.scheduledTasks)} n={stored.scheduledTasks} />
          {stored.firstActivityAt !== null ? (
            <p className="mt-1 text-xs text-ink-muted">Activity from {formatDate(stored.firstActivityAt)} to {formatDate(stored.lastActivityAt)}</p>
          ) : null}
          <Row label="Custom prompts" value={payload.customPrompts.length === 0 ? 'None' : payload.customPrompts.join(', ')} n={payload.customPrompts.length} />
        </Section>

        <Section title="Access and logins">
          <Row label="Connected tools" value={connections.mcpClients.length === 0 ? 'None' : <span className="flex flex-wrap justify-end gap-1.5">{connections.mcpClients.map((c) => <Chip key={c}>{c}</Chip>)}</span>} n={connections.mcpClients.length} />
          <Row label="Dashboard token" value={connections.dashboardToken ? 'Saved' : 'None'} />
          <Row label="LinkedIn browser login" value={connections.linkedinBrowserProfile ? 'Saved' : 'None'} />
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
        </details>
      </div>
    </CardContent></Card>
  );
}
