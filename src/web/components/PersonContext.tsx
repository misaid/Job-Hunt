import { useEndpoint } from '@/lib/api';
import { SCORE_PARTS } from '@/components/charts/chart-kit';
import { statusLabel } from '@/lib/labels';
import { formatCount } from '@/lib/format';
import type { PersonDetailPayload } from '../../shared/api-contract';

const ordinal = (n: number): string => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : 'rd'}`;

/** The workspace's right pane: what you want to know about the person while you write to them. Read only. */
export function PersonContext({ personId, onOpenPerson }: { personId: string; onOpenPerson?: (personId: string) => void }) {
  const { data } = useEndpoint<PersonDetailPayload>(`/api/person/${encodeURIComponent(personId)}`, 0);
  if (data === null) return <aside aria-label="Details" className="ws-context" />;
  const { person, campaigns, scoreBreakdown, notes } = data;
  return (
    <aside aria-label="Details" className="ws-context">
      <dl className="space-y-3 text-sm">
        {person.headline === '' ? null : <div><dt>Role</dt><dd>{person.headline}</dd></div>}
        {person.company === '' ? null : <div><dt>Company</dt><dd>{person.company}</dd></div>}
        <div><dt>Connection</dt><dd>{[person.degree === null ? null : `${ordinal(person.degree)} degree`, person.relationship === 'none' ? 'Not connected' : statusLabel(person.relationship)].filter(Boolean).join(' · ')}</dd></div>
        {campaigns.map((row) => <div key={row.campaignId}><dt>Campaign</dt><dd>{row.company} · {row.roleTitle}</dd></div>)}
        {notes === null || notes.trim() === '' ? null : <div><dt>Notes</dt><dd className="whitespace-pre-wrap">{notes}</dd></div>}
      </dl>
      {scoreBreakdown === null ? null : (
        <div className="border-t border-line pt-3 text-sm">
          <p className="mb-1.5 flex justify-between font-semibold text-ink"><span>Score</span><span className="tabular-nums">{formatCount(scoreBreakdown.total)}</span></p>
          <ul className="space-y-1 text-ink-muted">
            {SCORE_PARTS.filter((part) => scoreBreakdown[part.key] !== 0).map((part) => (
              <li key={part.key} className="flex justify-between gap-3"><span>{part.name}</span><span className="tabular-nums">{part.key === 'unknownTitlePenalty' ? '−' : '+'}{scoreBreakdown[part.key]}</span></li>
            ))}
          </ul>
        </div>
      )}
      {onOpenPerson === undefined ? null : <button type="button" className="ws-context-open" onClick={() => onOpenPerson(personId)}>Full history</button>}
    </aside>
  );
}
