import { useMemo, useState } from 'react';
import { ChevronRight, Megaphone } from 'lucide-react';
import { Chip } from '@/components/Chip';
import { EmptyState } from '@/components/EmptyState';
import { ExportCsvButton } from '@/components/ExportCsvButton';
import { FilterBar, type FilterGroup } from '@/components/FilterBar';
import { MediaCell } from '@/components/MediaCell';
import { SortHeader, type SortDirection } from '@/components/SortableHeader';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatCount, formatDate } from '@/lib/format';
import type { CampaignsPayload } from '../../shared/api-contract';

export interface CampaignsProps {
  payload: CampaignsPayload;
  /** Opens the drill-down for one campaign. */
  onOpen: (campaignId: string) => void;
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

/** One row per campaign, with the rollup the old table carried — filterable by status. */
export default function Campaigns({ payload, onOpen }: CampaignsProps) {
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<{ key: 'company' | 'created'; dir: SortDirection } | null>(null);
  const toggleSort = (key: 'company' | 'created'): void =>
    setSort((prev) => (prev?.key === key ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }));
  const [statusActive, toggleStatus, clearStatus] = useToggle();

  const statusCounts = useMemo(() => countBy(payload.campaigns, (campaign) => campaign.status), [payload.campaigns]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return payload.campaigns.filter((campaign) => {
      if (statusActive.size > 0 && !statusActive.has(campaign.status)) return false;
      if (needle === '') return true;
      return [campaign.company, campaign.roleTitle].some((field) => field.toLowerCase().includes(needle));
    });
  }, [payload.campaigns, search, statusActive]);

  const sorted = useMemo(() => {
    if (sort === null) return filtered;
    const mul = sort.dir === 'asc' ? 1 : -1;
    const arr = [...filtered];
    if (sort.key === 'company') arr.sort((a, b) => mul * (a.company.localeCompare(b.company) || a.roleTitle.localeCompare(b.roleTitle)));
    if (sort.key === 'created') arr.sort((a, b) => mul * a.createdAt.localeCompare(b.createdAt));
    return arr;
  }, [filtered, sort]);

  if (payload.campaigns.length === 0) {
    return (
      <EmptyState
        icon={<Megaphone aria-hidden="true" />}
        title="No campaigns yet"
        description="Create one from your AI client to start tracking targets against a role."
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
  ];

  return (
    <div className="space-y-2.5">
      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search company or role…"
        groups={groups}
        matched={filtered.length}
        total={payload.campaigns.length}
        noun="campaigns"
        onClear={() => {
          setSearch('');
          clearStatus();
        }}
        actions={
          <ExportCsvButton
            filename="campaigns.csv"
            headers={['company', 'role', 'created', 'status', 'targets', 'contacted', 'accepted', 'replied', 'topScore']}
            rows={filtered.map((campaign) => [campaign.company, campaign.roleTitle, campaign.createdAt, campaign.status, campaign.targets, campaign.contacted, campaign.accepted, campaign.replied, campaign.topScore])}
          />
        }
      />
      {filtered.length === 0 ? (
        <p className="empty text-sm text-muted-foreground">No campaigns match these filters.</p>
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
              <TableHead className="h-8 px-2 text-xs">role</TableHead>
              <SortHeader
                label="created"
                active={sort?.key === 'created'}
                direction={sort?.key === 'created' ? sort.dir : 'asc'}
                onClick={() => toggleSort('created')}
              />
              <TableHead className="h-8 px-2 text-xs">status</TableHead>
              <TableHead className="h-8 px-2 text-right text-xs">targets</TableHead>
              <TableHead className="h-8 px-2 text-right text-xs">contacted</TableHead>
              <TableHead className="h-8 px-2 text-right text-xs">accepted</TableHead>
              <TableHead className="h-8 px-2 text-right text-xs">replied</TableHead>
              <TableHead className="h-8 px-2 text-right text-xs">top score</TableHead>
              <TableHead className="h-8 px-2 text-xs" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.map((campaign) => (
              <TableRow
                key={campaign.campaignId}
                data-campaign={campaign.campaignId}
                className="cursor-pointer"
                onClick={() => onOpen(campaign.campaignId)}
              >
                <TableCell className="px-2 py-1.5">
                  <button
                    type="button"
                    onClick={(event) => { event.stopPropagation(); onOpen(campaign.campaignId); }}
                    className="flex max-w-full items-center gap-2 rounded text-left font-medium hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                  >
                    <MediaCell kind="company" mediaKey={campaign.companyMediaKey} label={campaign.company} />
                  </button>
                </TableCell>
                <TableCell className="px-2 py-1.5">{campaign.roleTitle}</TableCell>
                <TableCell className="px-2 py-1.5 whitespace-nowrap text-muted-foreground">{formatDate(campaign.createdAt)}</TableCell>
                <TableCell className="px-2 py-1.5">
                  <Chip label={campaign.status} kind={`status-${campaign.status}`} />
                </TableCell>
                <TableCell className="px-2 py-1.5 text-right tabular-nums">{formatCount(campaign.targets)}</TableCell>
                <TableCell className="px-2 py-1.5 text-right tabular-nums">{formatCount(campaign.contacted)}</TableCell>
                <TableCell className="px-2 py-1.5 text-right tabular-nums">{formatCount(campaign.accepted)}</TableCell>
                <TableCell className="px-2 py-1.5 text-right tabular-nums">{formatCount(campaign.replied)}</TableCell>
                <TableCell className="px-2 py-1.5 text-right font-medium tabular-nums">
                  {campaign.topScore === null ? '—' : formatCount(campaign.topScore)}
                </TableCell>
                <TableCell className="px-2 py-1.5">
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="link h-auto gap-0.5 p-0 text-xs"
                    data-open-campaign={campaign.campaignId}
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpen(campaign.campaignId);
                    }}
                  >
                    detail
                    <ChevronRight className="h-3 w-3" aria-hidden="true" />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
