import { useMemo, useState } from 'react';
import { Briefcase, ExternalLink } from 'lucide-react';
import { Chip } from '@/components/Chip';
import { EmptyState } from '@/components/EmptyState';
import { ExportCsvButton } from '@/components/ExportCsvButton';
import { FilterBar, type FilterGroup } from '@/components/FilterBar';
import { MediaCell } from '@/components/MediaCell';
import { SortHeader, type SortDirection } from '@/components/SortableHeader';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatDate } from '@/lib/format';
import type { JobsPayload } from '../../shared/api-contract';

/**
 * Postings you are actually in process on. Everything else — `new` and
 * `skipped` — is still in triage. Kept here so the Applied tab and the
 * status tone map cannot disagree about what counts as a live application.
 */
export const APPLIED_STATUSES: ReadonlySet<string> = new Set([
  'applied', 'phone_screen', 'onsite', 'offer', 'rejected',
]);

export interface JobsProps {
  payload: JobsPayload;
  /** `all` is the triage table; `applied` is the same table narrowed to postings already in process. */
  scope?: 'all' | 'applied';
  /** Opens the campaign at this company, when one exists. */
  onOpenCampaign?: (campaignId: string) => void;
}

function useToggle(): [ReadonlySet<string>, (value: string) => void, () => void] {
  const [active, setActive] = useState<Set<string>>(new Set());
  const toggle = (value: string): void => {
    setActive((prev) => {
      const next = new Set(prev);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });
  };
  const clear = (): void => setActive(new Set());
  return [active, toggle, clear];
}

function countBy<T>(items: T[], pick: (item: T) => string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = pick(item);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** Every job the search found, in a dense table — filterable by status and workplace type. */
export default function Jobs({ payload, scope = 'all', onOpenCampaign }: JobsProps) {
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<{ key: 'company' | 'posted'; dir: SortDirection } | null>(null);
  const toggleSort = (key: 'company' | 'posted'): void =>
    setSort((prev) => (prev?.key === key ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }));
  const [statusActive, toggleStatus, clearStatus] = useToggle();
  const [workplaceActive, toggleWorkplace, clearWorkplace] = useToggle();

  // Narrow at the source, not with a pre-set status chip: clearing the chips
  // must not pull this tab back out to the full triage list.
  const inScope = useMemo(
    () => (scope === 'applied' ? payload.jobs.filter((job) => APPLIED_STATUSES.has(job.status)) : payload.jobs),
    [payload.jobs, scope]
  );

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return inScope.filter((job) => {
      if (statusActive.size > 0 && !statusActive.has(job.status)) return false;
      if (workplaceActive.size > 0 && !workplaceActive.has(job.workplaceType)) return false;
      if (needle === '') return true;
      return [job.title, job.company, job.location].some((field) => field.toLowerCase().includes(needle));
    });
  }, [inScope, search, statusActive, workplaceActive]);

  const sorted = useMemo(() => {
    if (sort === null) return filtered;
    const mul = sort.dir === 'asc' ? 1 : -1;
    const arr = [...filtered];
    if (sort.key === 'company') arr.sort((a, b) => mul * (a.company.localeCompare(b.company) || a.title.localeCompare(b.title)));
    if (sort.key === 'posted') arr.sort((a, b) => mul * (a.postedAt ?? '').localeCompare(b.postedAt ?? ''));
    return arr;
  }, [filtered, sort]);

  const statusCounts = useMemo(() => countBy(inScope, (job) => job.status), [inScope]);
  const workplaceCounts = useMemo(() => countBy(inScope, (job) => job.workplaceType), [inScope]);

  if (inScope.length === 0) {
    return scope === 'applied' ? (
      <EmptyState
        icon={<Briefcase aria-hidden="true" />}
        title="No applications yet"
        description="Set a job's status to applied from your AI client and it will show up here."
      />
    ) : (
      <EmptyState
        icon={<Briefcase aria-hidden="true" />}
        title="No jobs yet"
        description="Run search_jobs from your AI client to start pulling in postings."
      />
    );
  }

  const groups: FilterGroup[] = [
    {
      key: 'status',
      label: 'status',
      active: statusActive,
      onToggle: toggleStatus,
      options: [...statusCounts.entries()].map(([value, count]) => ({ value, label: value, count, tone: `status-${value}` })),
    },
    {
      key: 'workplace',
      label: 'workplace',
      active: workplaceActive,
      onToggle: toggleWorkplace,
      options: [...workplaceCounts.entries()].map(([value, count]) => ({ value, label: value.replace(/_/g, ' '), count })),
    },
  ];

  return (
    <div className="space-y-2.5">
      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search title, company, or location…"
        groups={groups}
        matched={filtered.length}
        total={inScope.length}
        noun="jobs"
        onClear={() => {
          setSearch('');
          clearStatus();
          clearWorkplace();
        }}
        actions={
          <ExportCsvButton
            filename={scope === 'applied' ? 'applications.csv' : 'jobs.csv'}
            headers={['title', 'company', 'location', 'workplace', 'posted', 'status', 'url']}
            rows={filtered.map((job) => [job.title, job.company, job.location, job.workplaceType, job.postedText, job.status, job.url])}
          />
        }
      />
      {filtered.length === 0 ? (
        <p className="empty text-sm text-muted-foreground">No jobs match these filters.</p>
      ) : (
        <Table className="dense text-xs">
          <TableHeader>
            <TableRow>
              <SortHeader
                label="company"
                active={sort?.key === 'company'}
                direction={sort?.key === 'company' ? sort.dir : 'asc'}
                onClick={() => toggleSort('company')}
              />
              <TableHead className="h-8 px-2 text-xs">title</TableHead>
              <TableHead className="h-8 px-2 text-xs">location</TableHead>
              <TableHead className="h-8 px-2 text-xs">workplace</TableHead>
              <SortHeader
                label="posted"
                active={sort?.key === 'posted'}
                direction={sort?.key === 'posted' ? sort.dir : 'asc'}
                onClick={() => toggleSort('posted')}
              />
              <TableHead className="h-8 px-2 text-xs">status</TableHead>
              <TableHead className="h-8 px-2 text-xs">fit</TableHead>
              <TableHead className="h-8 px-2 text-xs">outreach</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.map((job) => (
              <TableRow key={job.id}>
                <TableCell className="px-2 py-1.5">
                  {job.campaignId === null || onOpenCampaign === undefined ? (
                    <MediaCell kind="company" mediaKey={job.mediaKey} label={job.company} />
                  ) : (
                    <button
                      type="button"
                      onClick={() => onOpenCampaign(job.campaignId as string)}
                      title={`Open campaign for ${job.company}`}
                      className="flex max-w-full items-center gap-2 rounded text-left hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    >
                      <MediaCell kind="company" mediaKey={job.mediaKey} label={job.company} />
                    </button>
                  )}
                </TableCell>
                <TableCell className="px-2 py-1.5">
                  {job.url ? (
                    <a
                      href={job.url}
                      rel="noreferrer noopener"
                      target="_blank"
                      className="inline-flex items-center gap-1 text-primary underline underline-offset-2"
                    >
                      {job.title}
                      <ExternalLink className="h-3 w-3 shrink-0 opacity-60" aria-hidden="true" />
                    </a>
                  ) : (
                    job.title
                  )}
                </TableCell>
                <TableCell className="px-2 py-1.5">{job.location}</TableCell>
                <TableCell className="px-2 py-1.5">{job.workplaceType.replace(/_/g, ' ')}</TableCell>
                <TableCell className="whitespace-nowrap px-2 py-1.5 text-muted-foreground">
                  <span className="block">{job.postedText}</span>
                  <span className="block text-[10px] opacity-75" title="Exact posting date from the job record">
                    {formatDate(job.postedAt)}
                  </span>
                </TableCell>
                <TableCell className="px-2 py-1.5">
                  <Chip label={job.status} kind={`status-${job.status}`} />
                </TableCell>
                <TableCell className="px-2 py-1.5 text-xs font-medium text-foreground">
                  {job.fit !== undefined && job.fit !== null ? `${job.fit}` : '—'}
                </TableCell>
                <TableCell className="px-2 py-1.5 text-muted-foreground">
                  {job.contacted === 0 ? (
                    '—'
                  ) : job.campaignId !== null && onOpenCampaign !== undefined ? (
                    <button
                      type="button"
                      onClick={() => onOpenCampaign(job.campaignId as string)}
                      title="Open the campaign behind this outreach"
                      className="rounded text-left hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    >
                      {job.contacted} contacted · {job.accepted} accepted · {job.replied} replied
                    </button>
                  ) : (
                    `${job.contacted} contacted · ${job.accepted} accepted · ${job.replied} replied`
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
