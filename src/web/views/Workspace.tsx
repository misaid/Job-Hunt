import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ListPager, usePaged } from '@/components/Pager';
import { Segmented } from '@/components/Segmented';
import { RowAvatar } from '@/components/FitRing';
import { Media } from '@/components/Media';
import { StatusPill } from '@/components/Chip';
import { campaignNextStep, statusLabel } from '@/lib/labels';
import type { CampaignsPayload, PeoplePayload } from '../../shared/api-contract';

export type WorkspaceView = 'outreach' | 'people' | 'campaigns';

export function WorkspaceSwitch({ view, onView }: { view: WorkspaceView; onView: (next: WorkspaceView) => void }) {
  return <Segmented<WorkspaceView> label="Workspace view" value={view} onChange={onView} options={[['outreach', 'Needs you'], ['people', 'People'], ['campaigns', 'Campaigns']]} />;
}

const PAGE = 25;

/** Holds on to the record opened by default, so a search, sort or refetch does not swap it out mid-edit. */
function useStickyDefault(first: string | null, exists: (id: string) => boolean): string | null {
  const [kept, setKept] = useState(first);
  const next = kept !== null && exists(kept) ? kept : first;
  if (next !== kept) setKept(next);
  return next;
}

function Panes({ label, tools, list, pager, page, children }: { label: string; tools: ReactNode; list: ReactNode; pager: ReactNode; page: number; children: ReactNode }) {
  const scroller = useRef<HTMLElement>(null);
  // A new page starts at its first row.
  useEffect(() => { if (scroller.current !== null) scroller.current.scrollTop = 0; }, [page]);
  return (
    <div className="ws">
      <aside ref={scroller} aria-label={label} className="ws-list">
        <div className="ws-tools">{tools}</div>
        {list}
        {pager}
      </aside>
      <section className="ws-main">{children}</section>
    </div>
  );
}

const SearchBox = ({ label, value, onChange }: { label: string; value: string; onChange: (next: string) => void }) => (
  <input type="search" aria-label={label} placeholder={label} value={value} onChange={(event) => onChange(event.target.value)} className="ws-search" />
);

export function PeoplePanes({ payload, selected, onSelect, onTable, focusIds, onClearFocus, detail }: {
  payload: PeoplePayload;
  selected: string | null;
  onSelect: (personId: string) => void;
  onTable: () => void;
  focusIds: readonly string[] | null;
  onClearFocus: () => void;
  detail: (personId: string) => ReactNode;
}) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [sort, setSort] = useState<'score' | 'name' | 'newest'>('score');
  const needle = search.trim().toLowerCase();
  const scoped = focusIds === null ? payload.people : payload.people.filter((person) => focusIds.includes(person.id));
  const statuses = [...new Set(scoped.flatMap((person) => (person.status === null ? [] : [person.status])))];
  const rows = scoped
    .filter((person) => (status === '' || person.status === status) && (needle === '' || [person.name, person.headline, person.company].some((text) => text.toLowerCase().includes(needle))))
    .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : sort === 'newest' ? b.discoveredAt.localeCompare(a.discoveredAt) : (b.score ?? -1) - (a.score ?? -1)));
  const fallback = useStickyDefault(rows[0]?.id ?? null, (id) => scoped.some((person) => person.id === id));
  const open = selected ?? fallback;
  const paged = usePaged(rows, PAGE, JSON.stringify([needle, status, sort, focusIds]), { id: selected, index: rows.findIndex((person) => person.id === selected) });
  return (
    <Panes
      label="People"
      page={paged.page}
      pager={<ListPager label="People pages" page={paged.page} size={PAGE} total={rows.length} onPage={paged.setPage} />}
      tools={(
        <>
          <SearchBox label="Search people" value={search} onChange={setSearch} />
          <div className="flex items-center gap-2">
            <select aria-label="Filter by status" value={status} onChange={(event) => setStatus(event.target.value)} className="ws-select">
              <option value="">Any status</option>
              {statuses.map((value) => <option key={value} value={value}>{statusLabel(value)}</option>)}
            </select>
            <select aria-label="Sort people" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)} className="ws-select">
              <option value="score">Top score</option>
              <option value="newest">Newest</option>
              <option value="name">Name</option>
            </select>
            <button type="button" className="ws-link" onClick={onTable}>Table</button>
          </div>
          {focusIds === null ? null : <button type="button" className="ws-link justify-start" onClick={onClearFocus}>High scorers only · show everyone</button>}
        </>
      )}
      list={rows.length === 0 ? <p className="ws-empty">No one matches.</p> : (
        <ul>
          {paged.visible.map((person) => (
            <li key={person.id}>
              <button type="button" aria-current={person.id === open ? 'true' : undefined} onClick={() => onSelect(person.id)} className="ws-row">
                <RowAvatar score={person.score} mediaKey={person.mediaKey} label={person.name} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2"><b className="min-w-0 flex-1 truncate">{person.name}</b></span>
                  <span className="flex items-center gap-2"><small className="min-w-0 flex-1 truncate">{person.company || person.headline}</small>{person.status === null ? null : <StatusPill status={person.status} />}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    >
      {open === null ? <p className="ws-empty">Pick a person to see the conversation.</p> : detail(open)}
    </Panes>
  );
}

export function CampaignPanes({ payload, selected, onSelect, onTable, detail }: {
  payload: CampaignsPayload;
  selected: string | null;
  onSelect: (campaignId: string) => void;
  onTable: () => void;
  detail: (campaignId: string) => ReactNode;
}) {
  const [search, setSearch] = useState('');
  const needle = search.trim().toLowerCase();
  const rows = payload.campaigns
    .filter((campaign) => campaign.archivedAt === null && (needle === '' || [campaign.company, campaign.roleTitle].some((text) => text.toLowerCase().includes(needle))))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const fallback = useStickyDefault(rows[0]?.campaignId ?? null, (id) => payload.campaigns.some((campaign) => campaign.campaignId === id));
  const open = selected ?? fallback;
  const paged = usePaged(rows, PAGE, needle, { id: selected, index: rows.findIndex((campaign) => campaign.campaignId === selected) });
  return (
    <Panes
      label="Campaigns"
      page={paged.page}
      pager={<ListPager label="Campaign pages" page={paged.page} size={PAGE} total={rows.length} onPage={paged.setPage} />}
      tools={(
        <>
          <SearchBox label="Search campaigns" value={search} onChange={setSearch} />
          <button type="button" className="ws-link justify-start" onClick={onTable}>Manage all, archived and export</button>
        </>
      )}
      list={rows.length === 0 ? <p className="ws-empty">{payload.campaigns.length === 0 ? 'No campaigns yet.' : 'No campaigns match.'}</p> : (
        <ul>
          {paged.visible.map((campaign) => (
            <li key={campaign.campaignId}>
              <button type="button" aria-current={campaign.campaignId === open ? 'true' : undefined} onClick={() => onSelect(campaign.campaignId)} className="ws-row">
                <Media kind="company" mediaKey={campaign.companyMediaKey} label={campaign.company} className="h-9 w-9 shrink-0 rounded-lg text-xs ring-1 ring-line" />
                <span className="min-w-0 flex-1">
                  <b className="block truncate">{campaign.company}</b>
                  <small className="block truncate">{campaign.roleTitle}</small>
                  <small className="block truncate">{campaignNextStep(campaign)}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    >
      {open === null ? <p className="ws-empty">Pick a campaign.</p> : detail(open)}
    </Panes>
  );
}
