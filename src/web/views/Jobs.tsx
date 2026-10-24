import { useMemo, useState } from 'react';
import { Briefcase, ExternalLink } from 'lucide-react';
import { Chip } from '@/components/Chip';
import { EmptyState } from '@/components/EmptyState';
import { ExportCsvButton } from '@/components/ExportCsvButton';
import { FilterBar, type FilterGroup } from '@/components/FilterBar';
import { MediaCell } from '@/components/MediaCell';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { JobsPayload } from '../../shared/api-contract';

export interface JobsProps {
  payload: JobsPayload;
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
export default function Jobs({ payload }: JobsProps) {
  const [search, setSearch] = useState('');
  const [statusActive, toggleStatus, clearStatus] = useToggle();
  const [workplaceActive, toggleWorkplace, clearWorkplace] = useToggle();

  const statusCounts = useMemo(() => countBy(payload.jobs, (job) => job.status), [payload.jobs]);
  const workplaceCounts = useMemo(() => countBy(payload.jobs, (job) => job.workplaceType), [payload.jobs]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return payload.jobs.filter((job) => {
      if (statusActive.size > 0 && !statusActive.has(job.status)) return false;
      if (workplaceActive.size > 0 && !workplaceActive.has(job.workplaceType)) return false;
      if (needle === '') return true;
      return [job.title, job.company, job.location].some((field) => field.toLowerCase().includes(needle));
    });
  }, [payload.jobs, search, statusActive, workplaceActive]);

  if (payload.jobs.length === 0) {
    return (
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
        total={payload.jobs.length}
        noun="jobs"
        onClear={() => {
          setSearch('');
          clearStatus();
          clearWorkplace();
        }}
        actions={
          <ExportCsvButton
            filename="jobs.csv"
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
              <TableHead className="h-8 px-2 text-xs">company</TableHead>
              <TableHead className="h-8 px-2 text-xs">title</TableHead>
              <TableHead className="h-8 px-2 text-xs">location</TableHead>
              <TableHead className="h-8 px-2 text-xs">workplace</TableHead>
              <TableHead className="h-8 px-2 text-xs">posted</TableHead>
              <TableHead className="h-8 px-2 text-xs">status</TableHead>
              <TableHead className="h-8 px-2 text-xs">outreach</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((job) => (
              <TableRow key={job.id}>
                <TableCell className="px-2 py-1.5">
                  <MediaCell kind="company" mediaKey={job.mediaKey} label={job.company} />
                </TableCell>
                <TableCell className="px-2 py-1.5">
                  <a
                    href={job.url}
                    rel="noreferrer noopener"
                    target="_blank"
                    className="inline-flex items-center gap-1 text-primary underline underline-offset-2"
                  >
                    {job.title}
                    <ExternalLink className="h-3 w-3 shrink-0 opacity-60" aria-hidden="true" />
                  </a>
                </TableCell>
                <TableCell className="px-2 py-1.5">{job.location}</TableCell>
                <TableCell className="px-2 py-1.5">{job.workplaceType.replace(/_/g, ' ')}</TableCell>
                <TableCell className="px-2 py-1.5 text-muted-foreground">{job.postedText}</TableCell>
                <TableCell className="px-2 py-1.5">
                  <Chip label={job.status} kind={`status-${job.status}`} />
                </TableCell>
                <TableCell className="px-2 py-1.5 text-muted-foreground">
                  {job.contacted === 0 ? '—' : `${job.contacted} contacted · ${job.replied} replied`}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
