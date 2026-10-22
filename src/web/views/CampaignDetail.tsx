import { useMemo, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Chip } from '@/components/Chip';
import { FilterBar, type FilterGroup } from '@/components/FilterBar';
import { MediaCell } from '@/components/MediaCell';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatCount } from '@/lib/format';
import type { CampaignDetailPayload } from '../../shared/api-contract';

export interface CampaignDetailProps {
  payload: CampaignDetailPayload;
  /** Goes back to the campaign list. */
  onBack: () => void;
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

/** One campaign and the people it targets, with their scores — targets filterable by status. */
export default function CampaignDetail({ payload, onBack }: CampaignDetailProps) {
  const { campaign, targets } = payload;
  const [search, setSearch] = useState('');
  const [statusActive, toggleStatus, clearStatus] = useToggle();

  const statusCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const target of targets) {
      if (target.status === null) continue;
      counts.set(target.status, (counts.get(target.status) ?? 0) + 1);
    }
    return counts;
  }, [targets]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return targets.filter((target) => {
      if (statusActive.size > 0 && (target.status === null || !statusActive.has(target.status))) return false;
      if (needle === '') return true;
      return [target.name, target.headline, target.company].some((field) => field.toLowerCase().includes(needle));
    });
  }, [targets, search, statusActive]);

  const groups: FilterGroup[] = [
    {
      key: 'status',
      label: 'status',
      active: statusActive,
      onToggle: toggleStatus,
      options: [...statusCounts.entries()].map(([value, count]) => ({ value, label: value, count, tone: `status-${value}` })),
    },
  ];

  return (
    <div className="detail-head space-y-3">
      <Button type="button" variant="link" size="sm" className="link h-auto p-0 text-xs" data-back onClick={onBack}>
        ← all campaigns
      </Button>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3.5 shadow-sm">
        <h2 className="text-sm font-semibold">
          {campaign.company} — {campaign.roleTitle}
        </h2>
        <div className="chips flex flex-wrap items-center gap-1">
          <Chip label={campaign.status} kind={`status-${campaign.status}`} />
          <Chip label={`${formatCount(campaign.targets)} targets`} />
          <Chip label={`${formatCount(campaign.accepted)} accepted`} />
        </div>
        {campaign.jobUrl === null ? null : (
          <a
            href={campaign.jobUrl}
            rel="noreferrer noopener"
            target="_blank"
            className="note ml-auto inline-flex items-center gap-1 text-xs text-primary underline underline-offset-2"
          >
            job posting
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        )}
      </div>

      {targets.length === 0 ? (
        <p className="empty text-sm text-muted-foreground">No targets in this campaign yet.</p>
      ) : (
        <>
          <FilterBar
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search name, headline, or company…"
            groups={groups}
            matched={filtered.length}
            total={targets.length}
            noun="targets"
            onClear={() => {
              setSearch('');
              clearStatus();
            }}
          />
          {filtered.length === 0 ? (
            <p className="empty text-sm text-muted-foreground">No targets match these filters.</p>
          ) : (
            <Table className="text-xs">
              <TableHeader>
                <TableRow>
                  <TableHead className="h-8 px-2 text-xs">name</TableHead>
                  <TableHead className="h-8 px-2 text-xs">headline</TableHead>
                  <TableHead className="h-8 px-2 text-xs">company</TableHead>
                  <TableHead className="h-8 px-2 text-xs">degree</TableHead>
                  <TableHead className="h-8 px-2 text-xs">relationship</TableHead>
                  <TableHead className="h-8 px-2 text-xs">status</TableHead>
                  <TableHead className="h-8 px-2 text-right text-xs">score</TableHead>
                  <TableHead className="h-8 px-2 text-xs" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((target) => (
                  <TableRow key={target.personId}>
                    <TableCell className="px-2 py-1.5">
                      <MediaCell kind="person" mediaKey={target.mediaKey} label={target.name} />
                    </TableCell>
                    <TableCell className="max-w-80 truncate px-2 py-1.5">{target.headline}</TableCell>
                    <TableCell className="max-w-56 truncate px-2 py-1.5">{target.company}</TableCell>
                    <TableCell className="px-2 py-1.5">{target.degree === null ? '—' : String(target.degree)}</TableCell>
                    <TableCell className="px-2 py-1.5">{target.relationship}</TableCell>
                    <TableCell className="px-2 py-1.5">
                      {target.status === null ? '—' : <Chip label={target.status} kind={`status-${target.status}`} />}
                    </TableCell>
                    <TableCell className="px-2 py-1.5 text-right font-medium tabular-nums">{formatCount(target.score ?? 0)}</TableCell>
                    <TableCell className="px-2 py-1.5">
                      <a
                        href={target.profileUrl}
                        rel="noreferrer noopener"
                        target="_blank"
                        className="text-primary underline underline-offset-2"
                      >
                        profile
                      </a>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </>
      )}
    </div>
  );
}
