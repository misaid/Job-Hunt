import { useCallback, useMemo, useRef, useState } from 'react';
import { Archive as ArchiveIcon, ChevronRight, Megaphone } from 'lucide-react';
import { Chip, StatusPill } from '@/components/Chip';
import { EmptyState, FilterEmptyState } from '@/components/EmptyState';
import { ExportCsvButton } from '@/components/ExportCsvButton';
import { FilterBar, type FilterGroup } from '@/components/FilterBar';
import { MediaCell } from '@/components/MediaCell';
import { Segmented } from '@/components/Segmented';
import { Toast, type ToastMessage } from '@/components/Toast';
import { Button } from '@/components/ui/button';
import { setCampaignArchived } from '@/lib/api';
import { formatCount, formatDate } from '@/lib/format';
import { statusLabel } from '@/lib/labels';
import { cn } from '@/lib/utils';
import type { CampaignsPayload } from '../../shared/api-contract';

// Both row actions share one phone-sized tap target; desktop keeps its quiet text links.
const PHONE_ACTION = 'max-md:inline-flex max-md:min-h-11 max-md:items-center max-md:justify-center max-md:gap-1 max-md:rounded-lg max-md:bg-surface-2 max-md:px-3 max-md:text-xs max-md:font-bold max-md:text-ink max-md:no-underline max-md:shadow-[inset_0_0_0_1px_var(--jh-line)] max-md:hover:bg-line max-md:hover:text-ink max-md:hover:no-underline';

export interface CampaignsProps {
  payload: CampaignsPayload;
  /** Opens the drill-down for one campaign. */
  onOpen: (campaignId: string) => void;
  /** Called after an archive or restore so the list reloads. */
  onChanged?: () => void;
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
export default function Campaigns({ payload, onOpen, onChanged }: CampaignsProps) {
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<'company' | 'created'>('created');
  const [statusActive, toggleStatus, clearStatus] = useToggle();
  const [showArchived, setShowArchived] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What the reader has just archived or restored, applied on top of the payload so the list keeps its state.
  const [overrides, setOverrides] = useState<ReadonlyMap<string, boolean>>(new Map());
  const isArchived = (campaign: CampaignsPayload['campaigns'][number]): boolean => overrides.get(campaign.campaignId) ?? campaign.archivedAt !== null;

  const archivedCount = payload.campaigns.filter(isArchived).length;

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastId = useRef(0);
  const dismiss = useCallback(() => setToast(null), []);

  const toggleArchived = async (campaignId: string, archived: boolean, label: string, undoable = true): Promise<void> => {
    setError(null);
    try {
      await setCampaignArchived(campaignId, archived);
      setOverrides((prev) => new Map(prev).set(campaignId, archived));
      onChanged?.();
      toastId.current += 1;
      // Undo is the inverse call, and is itself final: undoing an undo is just a click on the card.
      setToast({
        id: toastId.current,
        text: `${label} ${archived ? 'archived' : 'restored'}`,
        ...(undoable ? { undo: () => { void toggleArchived(campaignId, !archived, label, false); } } : {}),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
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

  // One status value filters nothing, so the chips only show once there are two to choose between.
  const groups: FilterGroup[] = statusCounts.size < 2 ? [] : [
    {
      key: 'status',
      label: 'Status',
      active: activeStatuses,
      onToggle: toggleStatus,
      options: [...statusCounts.entries()].map(([value, count]) => ({ value, label: statusLabel(value), count, tone: `status-${value}` })),
    },
  ];
  // When every card is active the pill says nothing.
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
            <div
              data-campaign-controls
              className="contents max-md:inline-flex max-md:flex-col max-md:items-center max-md:gap-0 max-md:rounded-md max-md:bg-surface-2 max-md:p-0.5"
            >
              {archivedCount === 0 ? null : (
                <Button
                  type="button"
                  variant="soft"
                  aria-label={showArchived ? 'Hide archived' : `Show archived (${archivedCount})`}
                  aria-pressed={showArchived}
                  data-toggle-archived
                  className={cn(
                    'pointer-coarse:h-11 max-md:h-8 max-md:rounded-md max-md:px-2.5 max-md:text-[13px] max-md:font-bold max-md:shadow-none',
                    showArchived
                      ? 'max-md:bg-ink max-md:text-surface max-md:hover:bg-ink'
                      : 'max-md:bg-transparent max-md:text-ink-muted max-md:hover:bg-surface/60'
                  )}
                  onClick={() => setShowArchived((value) => !value)}
                >
                  <span className="max-md:hidden">{showArchived ? 'Hide archived' : `Show archived (${archivedCount})`}</span>
                  <span className="md:hidden">Archived ({archivedCount})</span>
                </Button>
              )}
              <Segmented<'created' | 'company'>
                compact
                label="Sort"
                value={sortKey}
                onChange={setSortKey}
                options={[['created', 'Newest'], ['company', 'Name']]}
                className="max-md:rounded-none max-md:bg-transparent max-md:p-0 [&>button[aria-pressed=true]>span[data-segment-pill]]:max-md:bg-ink [&>button[aria-pressed=true]]:max-md:text-surface"
              />
            </div>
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
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {sorted.map((campaign) => {
            const archived = isArchived(campaign);
            const progress = campaign.targets === 0 ? 0 : Math.round((campaign.contacted / campaign.targets) * 100);
            return (
              <article
                key={campaign.campaignId}
                data-campaign={campaign.campaignId}
                data-campaign-card={campaign.campaignId}
                data-archived={archived ? 'true' : undefined}
                className="lift-card surface-card card-pad cursor-pointer rounded-2xl bg-surface"
                onClick={() => onOpen(campaign.campaignId)}
              >
                {/* Only the summary dims for an archived campaign; the action links below stay at full contrast. */}
                <div className={archived ? 'opacity-60' : undefined}>
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <MediaCell kind="company" mediaKey={campaign.companyMediaKey} label={campaign.company} className="font-bold" />
                    <p className="mt-1 truncate text-sm text-ink-muted">{campaign.roleTitle}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {archived ? <Chip label="Archived" kind="status-closed" /> : null}
                    {showStatusPill ? <StatusPill status={campaign.status} label={statusLabel(campaign.status)} /> : null}
                  </div>
                </div>
                {/* Four counts in one tray on desktop; one compact label/value line on a phone. */}
                  <dl className="mt-3 grid grid-cols-4 divide-x divide-line rounded-xl bg-surface-2 py-2.5 text-center max-md:mt-2 max-md:flex max-md:items-baseline max-md:gap-x-2 max-md:rounded-none max-md:bg-transparent max-md:p-0 max-md:text-left">
                    {([['targets', campaign.targets], ['contacted', campaign.contacted], ['accepted', campaign.accepted], ['replied', campaign.replied]] as const).map(([label, value]) => (
                      <div key={label} className="min-w-0 px-1 max-md:flex max-md:items-baseline max-md:gap-1 max-md:px-2 max-md:first:pl-0">
                        <dd className={cn('text-lg font-extrabold leading-6 tabular-nums max-md:order-2 max-md:text-xs max-md:font-extrabold max-md:leading-none max-md:text-ink', value === 0 ? 'text-ink-muted' : 'text-ink')}>{formatCount(value)}</dd>
                        <dt className="text-[11px] font-medium text-ink-muted max-md:order-1 max-md:font-semibold">{label}</dt>
                      </div>
                    ))}
                  </dl>
                  <div data-campaign-progress className={cn('contents', progress === 0 ? 'max-md:hidden' : undefined)}>
                    <div className="mt-3 flex items-baseline justify-between text-[11px] font-medium text-ink-muted">
                      <span>Contacted</span>
                      <span className="tabular-nums">{progress}%</span>
                    </div>
                    <div role="progressbar" aria-label="Contacted share of targets" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} className="mt-1 h-2 overflow-hidden rounded-full bg-surface-2 shadow-[inset_0_0_0_1px_var(--jh-line)]">
                      <div className={cn('grow-x h-full rounded-full max-md:bg-primary', progress >= 100 ? 'bg-mint' : 'bg-primary')} style={{ width: `${progress}%` }} />
                    </div>
                  </div>
                </div>
                <div className="mt-3 flex items-center gap-3 border-t border-line pt-2 text-xs text-ink-muted">
                  <span className={`min-w-0 flex-1 truncate ${archived ? 'opacity-60' : ''}`}>
                    {campaign.topScore === null ? 'No score' : `Top score ${formatCount(campaign.topScore)}`}
                    <span className="max-md:hidden">{' · '}{formatDate(campaign.createdAt)}</span>
                    <span className="hidden max-md:inline">{' · '}{new Date(campaign.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}</span>
                  </span>
                  <button
                    type="button"
                    aria-label={`${archived ? 'Restore' : 'Archive'} ${campaign.company} · ${campaign.roleTitle}`}
                    className={cn(PHONE_ACTION, 'shrink-0 rounded px-1 py-1 text-ink-muted hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:min-h-11 pointer-coarse:px-2')}
                    data-archive-campaign={campaign.campaignId}
                    onClick={(event) => { event.stopPropagation(); void toggleArchived(campaign.campaignId, !archived, `${campaign.company} · ${campaign.roleTitle}`); }}
                  >
                    <ArchiveIcon className="h-3 w-3 md:hidden" aria-hidden="true" />
                    {archived ? 'Restore' : 'Archive'}
                  </button>
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    aria-label={`Details for ${campaign.company} · ${campaign.roleTitle}`}
                    className={cn(PHONE_ACTION, 'link h-auto min-h-6 shrink-0 gap-0.5 px-1 py-1 text-xs font-bold text-accent-foreground no-underline hover:underline pointer-coarse:min-h-11 pointer-coarse:px-2')}
                    data-open-campaign={campaign.campaignId}
                    onClick={(event) => { event.stopPropagation(); onOpen(campaign.campaignId); }}
                  >
                    Details
                    <ChevronRight className="h-3 w-3" aria-hidden="true" />
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}
      <Toast toast={toast} onDone={dismiss} />
    </div>
  );
}
