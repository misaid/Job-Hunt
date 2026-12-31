import { Pager, usePaged } from '@/components/Pager';
import { useMemo, useState } from 'react';
import { Archive, ArchiveRestore, ChevronRight, Megaphone } from 'lucide-react';
import { Chip, StatusPill } from '@/components/Chip';
import { EmptyState, FilterEmptyState } from '@/components/EmptyState';
import { ExportCsvButton } from '@/components/ExportCsvButton';
import { FilterBar, type FilterGroup } from '@/components/FilterBar';
import { Media } from '@/components/Media';
import { Segmented } from '@/components/Segmented';
import { Toast, useToast } from '@/components/Toast';
import { Button } from '@/components/ui/button';
import { setCampaignArchived } from '@/lib/api';
import { errorMessage } from '@/lib/error-message';
import { formatCount } from '@/lib/format';
import { campaignNextStep, statusLabel } from '@/lib/labels';
import { countBy } from '@/lib/count-by';
import { useToggle } from '@/lib/use-toggle';
import type { CampaignsPayload } from '../../shared/api-contract';

export interface CampaignsProps {
  payload: CampaignsPayload;
  onOpen: (campaignId: string) => void;
  onChanged?: () => void;
}

const PAGE_SIZE = 25;

export default function Campaigns({ payload, onOpen, onChanged }: CampaignsProps) {
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<'company' | 'created'>('created');
  const [statusActive, toggleStatus, clearStatus] = useToggle();
  const [showArchived, setShowArchived] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<ReadonlyMap<string, boolean>>(new Map());
  const isArchived = (campaign: CampaignsPayload['campaigns'][number]): boolean => overrides.get(campaign.campaignId) ?? campaign.archivedAt !== null;

  const archivedCount = payload.campaigns.filter(isArchived).length;

  const { toast, show, dismiss } = useToast();

  const toggleArchived = async (campaignId: string, archived: boolean, label: string, undoable = true): Promise<void> => {
    setError(null);
    try {
      await setCampaignArchived(campaignId, archived);
      setOverrides((prev) => new Map(prev).set(campaignId, archived));
      onChanged?.();
      show({
        text: `${label} ${archived ? 'archived' : 'restored'}`,
        ...(undoable ? { undo: () => { void toggleArchived(campaignId, !archived, label, false); } } : {}),
      });
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const visible = payload.campaigns.filter((campaign) => showArchived || !isArchived(campaign));
  const statusCounts = countBy(visible, (campaign) => campaign.status);
  // A chip that vanished (its campaigns were archived away) must stop filtering, or the list
  // is empty with nothing left to untoggle.
  const activeStatuses = new Set([...statusActive].filter((status) => statusCounts.has(status)));

  const needle = search.trim().toLowerCase();
  const filtered = visible.filter((campaign) => {
    if (activeStatuses.size > 0 && !activeStatuses.has(campaign.status)) return false;
    if (needle === '') return true;
    return [campaign.company, campaign.roleTitle].some((field) => field.toLowerCase().includes(needle));
  });

  const sorted = useMemo(() => {
    const arr = [...filtered];
    if (sortKey === 'company') arr.sort((x, y) => x.company.localeCompare(y.company) || x.roleTitle.localeCompare(y.roleTitle));
    else arr.sort((x, y) => y.createdAt.localeCompare(x.createdAt));
    return arr;
  }, [filtered, sortKey]);

  const paged = usePaged(sorted, PAGE_SIZE, JSON.stringify([needle, [...activeStatuses], showArchived, sortKey]));

  if (payload.campaigns.length === 0) {
    return (
      <EmptyState
        icon={<Megaphone aria-hidden="true" />}
        title="No campaigns yet"
        description="Create one from your AI client."
      />
    );
  }

  const clearAll = (): void => {
    setSearch('');
    clearStatus();
  };

  const groups: FilterGroup[] = statusCounts.size < 2 ? [] : [
    {
      key: 'status',
      label: 'Status',
      active: activeStatuses,
      onToggle: toggleStatus,
      options: [...statusCounts.entries()].map(([value, count]) => ({ value, label: statusLabel(value), count, tone: `status-${value}` })),
    },
  ];
  const showStatusPill = statusCounts.size > 1 || (statusCounts.size === 1 && !statusCounts.has('active'));

  return (
    <div className="page-stack">
      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search company or role…"
        groups={groups}
        matched={filtered.length}
        total={visible.length}
        noun="campaigns"
        onClear={clearAll}
        actions={
          <>
            {archivedCount === 0 ? null : (
              <Button type="button" variant="soft" aria-pressed={showArchived} data-toggle-archived className="pointer-coarse:h-11" onClick={() => setShowArchived((value) => !value)}>
                {showArchived ? 'Hide archived' : `Show archived (${archivedCount})`}
              </Button>
            )}
            <Segmented<'created' | 'company'> label="Sort" value={sortKey} onChange={setSortKey} options={[['created', 'Newest'], ['company', 'Name']]} />
            <ExportCsvButton
            filename="campaigns.csv"
            headers={['company', 'role', 'created', 'status', 'targets', 'contacted', 'accepted', 'replied', 'topScore']}
            rows={filtered.map((campaign) => [campaign.company, campaign.roleTitle, campaign.createdAt, campaign.status, campaign.targets, campaign.contacted, campaign.accepted, campaign.replied, campaign.topScore])}
          />
          </>
        }
      />
      {error === null ? null : <p role="alert" className="text-sm text-destructive">{error}</p>}
      {filtered.length === 0 ? (
        visible.length === 0
          ? <p className="empty text-sm text-muted-foreground">Every campaign is archived.</p>
          : <FilterEmptyState message="No campaigns match these filters." onClear={clearAll} />
      ) : (
        <div>
        <div className="divide-y divide-line border-y border-line">
          {paged.visible.map((campaign) => {
            const archived = isArchived(campaign);
            const progress = campaign.targets === 0 ? 0 : Math.round((campaign.contacted / campaign.targets) * 100);
            return (
              <article
                key={campaign.campaignId}
                data-campaign={campaign.campaignId}
                data-campaign-card={campaign.campaignId}
                data-archived={archived ? 'true' : undefined}
                className="relative flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-2 px-1 py-4 transition-colors hover:bg-surface-2/60 sm:px-3"
                onClick={() => onOpen(campaign.campaignId)}
              >
                <div className={`flex min-w-0 flex-1 flex-wrap items-center gap-x-6 gap-y-2 ${archived ? 'opacity-60' : ''}`}>
                  <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
                    <Media kind="company" mediaKey={campaign.companyMediaKey} label={campaign.company} className="h-10 w-10 shrink-0 rounded-lg text-xs ring-1 ring-border" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[15px] font-medium text-ink">{campaign.company}</span>
                        {archived ? <Chip label="Archived" kind="status-closed" /> : null}
                        {showStatusPill ? <StatusPill status={campaign.status} label={statusLabel(campaign.status)} /> : null}
                      </div>
                      <p className="truncate text-sm text-ink-muted">{campaign.roleTitle}</p>
                      <dl className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-ink-muted">
                        {([[campaign.targets === 1 ? 'target' : 'targets', campaign.targets], ['contacted', campaign.contacted], ['accepted', campaign.accepted], ['replied', campaign.replied]] as const).filter(([, value], index) => index === 0 || value > 0).map(([label, value]) => (
                          <div key={label} className="flex gap-1">
                            <dd className="tabular-nums">{formatCount(value)}</dd>
                            <dt>{label}</dt>
                          </div>
                        ))}
                      </dl>
                    </div>
                  </div>
                  <div role="progressbar" aria-label="Contacted share of targets" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} className="sr-only">{progress}% contacted</div>
                  <span className="w-44 text-right text-sm text-ink max-sm:w-auto max-sm:basis-full max-sm:pl-[3.25rem] max-sm:text-left">
                    {campaignNextStep(campaign)}
                    {campaign.topScore === null ? null : <span className="block text-xs text-ink-muted">Top score {formatCount(campaign.topScore)}</span>}
                  </span>
                </div>
                <div className="flex items-center justify-end text-xs text-ink-muted max-sm:absolute max-sm:right-0 max-sm:top-2">
                  <button
                    type="button"
                    className="row-quick shrink-0 rounded-md px-2 py-1 text-ink-muted hover:bg-surface-2 hover:text-ink sm:pointer-fine:absolute sm:pointer-fine:right-12 sm:pointer-fine:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:min-h-11 pointer-coarse:px-2"
                    data-archive-campaign={campaign.campaignId}
                    onClick={(event) => { event.stopPropagation(); void toggleArchived(campaign.campaignId, !archived, `${campaign.company} · ${campaign.roleTitle}`); }}
                  >
                    <span className="max-sm:sr-only">{archived ? 'Restore' : 'Archive'}</span>
                    {archived ? <ArchiveRestore className="h-4 w-4 sm:hidden" aria-hidden="true" /> : <Archive className="h-4 w-4 sm:hidden" aria-hidden="true" />}
                  </button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-auto min-h-6 shrink-0 gap-0.5 px-2 py-1 text-xs font-medium max-sm:hidden pointer-coarse:min-h-11"
                    data-open-campaign={campaign.campaignId}
                    onClick={(event) => { event.stopPropagation(); onOpen(campaign.campaignId); }}
                  >
                    <span className="sr-only">Details</span>
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
        </div>
      )}
      <Pager label="Campaign pages" page={paged.page} size={PAGE_SIZE} total={sorted.length} onPage={paged.setPage} />
      <Toast toast={toast} onDone={dismiss} />
    </div>
  );
}
