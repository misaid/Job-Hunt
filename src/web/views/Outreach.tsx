import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useEndpoint } from '@/lib/api';
import { conversation, currentDraft, queueFromRungs, type Conversation, type QueueGroup } from '@/lib/outreach';
import { formatAge } from '@/lib/format';
import type { PersonDetailPayload, SummaryPayload } from '../../shared/api-contract';

const TONE_FLAG = { mint: 'bg-mint-soft text-mint-ink', violet: 'bg-violet-soft text-violet-ink', sun: 'bg-sun-soft text-sun-ink' } as const;

export interface OutreachProps {
  payload: SummaryPayload;
  onOpenPerson?: (personId: string) => void;
}

/** A focus inbox: the people who need you on the left, their conversation and draft in the middle, why them on the right. */
export default function Outreach({ payload, onOpenPerson }: OutreachProps) {
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [picked, setPicked] = useState<string | null>(null);
  const groups = queueFromRungs(payload.rungs, skipped);
  const all = groups.flatMap((group) => group.entries);
  const current = all.find((entry) => entry.personId === picked) ?? all[0] ?? null;
  const skip = (personId: string): void => {
    setSkipped((previous) => new Set(previous).add(personId));
    setPicked(null);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 rounded-2xl bg-surface px-4 py-2.5 text-sm text-ink-muted">
        <span><b className="mr-1 text-lg text-ink">{payload.counts.sent}</b> sent</span>
        <span><b className="mr-1 text-lg text-ink">{payload.counts.accepted}</b> accepted</span>
        <span><b className="mr-1 text-lg text-ink">{all.length}</b> need you</span>
        <span className="flex-1" />
        <span className="text-xs">Nothing sends automatically.</span>
      </div>
      {current === null ? (
        <div className="rounded-2xl bg-surface p-12 text-center">
          <div className="text-4xl text-mint-ink">✓</div>
          <h2 className="mt-2 text-xl font-extrabold text-ink">Inbox zero</h2>
          <p className="text-sm text-ink-muted">Everything that needed you is handled.</p>
        </div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-[290px_minmax(0,1fr)] xl:grid-cols-[290px_minmax(0,1fr)_280px]">
          <Queue groups={groups} currentId={current.personId} onPick={setPicked} />
          <PersonPane key={current.personId} personId={current.personId} title={current.title} subtitle={current.subtitle} score={current.score} onSkip={skip} onOpenPerson={onOpenPerson} />
        </div>
      )}
    </div>
  );
}

function Queue({ groups, currentId, onPick }: { groups: QueueGroup[]; currentId: string; onPick: (personId: string) => void }) {
  return (
    <aside className="max-h-[70vh] space-y-3 overflow-y-auto rounded-2xl bg-surface p-2">
      {groups.map((group) => (
        <div key={group.rung}>
          <div className="mb-1 flex items-center justify-between px-2 text-xs font-extrabold uppercase tracking-wide text-ink-muted"><span>{group.label}</span><span>{group.entries.length}</span></div>
          <AnimatePresence initial={false}>
            {group.entries.map((entry) => {
              const on = entry.personId === currentId;
              return (
                <motion.button
                  key={entry.personId}
                  layout
                  exit={{ opacity: 0, x: 60 }}
                  type="button"
                  aria-current={on ? 'true' : undefined}
                  onClick={() => onPick(entry.personId)}
                  className={`block w-full rounded-xl px-2.5 py-2 text-left ${on ? 'bg-violet-soft' : 'hover:bg-surface-2'}`}
                >
                  <b className="block truncate text-sm text-ink">{entry.title}</b>
                  <small className="block truncate text-xs text-ink-muted">{entry.subtitle}</small>
                  <small className={`mt-1 inline-block rounded-full px-2 text-[11px] font-bold ${TONE_FLAG[group.tone]}`}>{entry.detail ?? group.label}</small>
                </motion.button>
              );
            })}
          </AnimatePresence>
        </div>
      ))}
    </aside>
  );
}

function PersonPane({ personId, title, subtitle, score, onSkip, onOpenPerson }: {
  personId: string; title: string; subtitle: string; score: number | undefined;
  onSkip: (personId: string) => void; onOpenPerson: ((personId: string) => void) | undefined;
}) {
  const { data, error } = useEndpoint<PersonDetailPayload>(`/api/person/${encodeURIComponent(personId)}`);
  const convo = data === null ? null : conversation(data.interactions, data.thread);
  const draft = data === null ? null : currentDraft(data.interactions);
  return (
    <>
      <section className="space-y-3 rounded-2xl bg-surface p-4">
        <div>
          <h2 className="text-xl font-extrabold text-ink">{title}</h2>
          <small className="text-ink-muted">{subtitle}</small>
          {score === undefined ? null : <span className="ml-2 rounded-full bg-surface-2 px-2 py-0.5 text-xs font-bold text-ink-muted">score {score}</span>}
        </div>
        {error === null ? null : <p className="text-sm text-coral-ink">{error}</p>}
        {data === null && error === null ? <p className="text-sm text-ink-muted">Loading…</p> : null}
        {convo === null ? null : <ThreadView name={title} conversation={convo} />}
        <div className="rounded-xl bg-violet-soft p-3">
          <small className="text-xs font-bold text-violet-ink">{draft === null ? 'No draft yet' : 'Draft · not sent'}</small>
          {draft === null ? null : <p className="mt-1 whitespace-pre-line text-sm text-ink">{draft.text}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" disabled title="Sending from the dashboard is not connected yet" className="cursor-not-allowed rounded-xl bg-violet px-3.5 py-2 text-sm font-bold text-on-violet opacity-50">Approve &amp; send</button>
            <button type="button" className="rounded-xl bg-surface px-3.5 py-2 text-sm font-bold text-ink" onClick={() => onSkip(personId)}>Skip</button>
            {onOpenPerson === undefined ? null : <button type="button" className="text-sm font-bold text-violet-ink hover:underline" onClick={() => onOpenPerson(personId)}>Open person →</button>}
          </div>
          <p className="mt-2 text-xs text-ink-muted">Sending from the dashboard is not connected yet; approve and send through the MCP for now.</p>
        </div>
      </section>
      <SidePane detail={data} />
    </>
  );
}

function SidePane({ detail }: { detail: PersonDetailPayload | null }) {
  if (detail === null) return <aside className="hidden xl:block" />;
  const b = detail.scoreBreakdown;
  const parts: [string, number][] = b === null ? [] : [['Role fit', b.functionRelevance], ['Persona', b.persona], ['Degree', b.degreeBonus], ['Mutual', b.mutualBonus]];
  return (
    <aside className="space-y-4 rounded-2xl bg-surface p-4 lg:col-span-2 xl:col-span-1">
      <div>
        <h4 className="mb-1.5 text-sm font-extrabold text-ink">Why this person{b === null ? '' : ` · ${b.total}`}</h4>
        {b === null ? <p className="text-sm text-ink-muted">No score recorded.</p> : (
          <ul className="space-y-1 text-sm text-ink-muted">{parts.map(([label, value]) => <li key={label} className="flex justify-between"><span>{label}</span><b className="text-ink">{value}</b></li>)}</ul>
        )}
      </div>
      <div>
        <h4 className="mb-1.5 text-sm font-extrabold text-ink">Campaigns</h4>
        {detail.campaigns.length === 0 ? <p className="text-sm text-ink-muted">None.</p> : (
          <ul className="space-y-1 text-sm text-ink-muted">{detail.campaigns.map((c) => <li key={c.campaignId}>{c.company} · {c.roleTitle}</li>)}</ul>
        )}
      </div>
      {detail.notes === null || detail.notes === '' ? null : (
        <div><h4 className="mb-1.5 text-sm font-extrabold text-ink">Your note</h4><p className="text-sm text-ink-muted">{detail.notes}</p></div>
      )}
    </aside>
  );
}

const SENTIMENT_CHIP = { positive: 'bg-mint-soft text-mint-ink', neutral: 'bg-surface-2 text-ink-muted', negative: 'bg-coral-soft text-coral-ink' } as const;

/**
 * The conversation so far. With a saved thread it is the whole conversation as read; otherwise it is your sends plus
 * any reply known only from the inbox preview, which is marked as such since reading the whole thread marks it seen.
 * A summary you logged is shown apart from the messages, with its sentiment.
 */
export function ThreadView({ name, conversation: convo }: { name: string; conversation: Conversation }) {
  const preview = convo.messages.some((bubble) => bubble.unopened);
  return (
    <div className="space-y-2">
      {convo.full && convo.readAt !== null ? (
        <p className="text-xs text-ink-muted">Full conversation · read {formatAge(convo.readAt, new Date())}</p>
      ) : null}
      {convo.messages.map((bubble) => (
        <div key={bubble.id} className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${bubble.direction === 'out' ? 'ml-auto bg-violet text-on-violet' : 'bg-surface-2 text-ink'}`}>
          <small className="block text-[11px] opacity-70">
            {bubble.direction === 'out' ? 'You' : name} · {bubble.label ?? formatAge(bubble.at, new Date())}{bubble.unopened ? ' · Preview only' : ''}
          </small>
          {bubble.text}
        </div>
      ))}
      {convo.messages.length === 0 ? <p className="text-sm text-ink-muted">No messages yet.</p> : null}
      {preview ? (
        <p className="rounded-xl bg-sun-soft px-3 py-2 text-xs text-sun-ink">
          This is LinkedIn's preview of their latest message; the thread hasn't been opened. When you're ready to answer, ask Claude to run check_replies for {name}: that opens only their conversation and marks it seen.
        </p>
      ) : null}
      {convo.notes.map((note) => (
        <div key={note.id} className="rounded-xl border border-line px-3 py-2 text-xs text-ink-muted">
          <b className="text-ink">Summary (logged)</b> · {formatAge(note.at, new Date())}
          {note.sentiment ? <span className={`ml-2 rounded-full px-2 py-0.5 font-bold ${SENTIMENT_CHIP[note.sentiment]}`}>{note.sentiment}</span> : null}
          <p className="mt-1 text-sm text-ink">{note.text}</p>
        </div>
      ))}
    </div>
  );
}
