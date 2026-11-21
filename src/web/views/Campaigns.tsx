import { useCallback, useMemo, useRef, useState } from 'react';
import { Archive, ArchiveRestore, ChevronRight, Megaphone } from 'lucide-react';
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
import type { CampaignsPayload } from '../../shared/api-contract';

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
        description="Create one from your AI client to start tracking targets against a role."
      />
    );
  }

  const clearAll = (): void => {
    setSearch('');
    clearStatus();
  };

  const groups: FilterGroup[] = [
    {
      key: 'status',
      label: 'status',
      active: activeStatuses,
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
        total={visible.length}
        noun="campaigns"
        onClear={clearAll}
        actions={
          <>
            {archivedCount === 0 ? null : (
              <Button type="button" variant="outline" size="sm" aria-pressed={showArchived} data-toggle-archived className="pointer-coarse:h-10" onClick={() => setShowArchived((value) => !value)}>
                {showArchived ? 'Hide archived' : `Show archived (${archivedCount})`}
              </Button>
            )}
          <ExportCsvButton
            filename="campaigns.csv"
            headers={['company', 'role', 'created', 'status', 'targets', 'contacted', 'accepted', 'replied', 'topScore']}
            rows={filtered.map((campaign) => [campaign.company, campaign.roleTitle, campaign.createdAt, campaign.status, campaign.targets, campaign.contacted, campaign.accepted, campaign.replied, campaign.topScore])}
          />
          </>
        }
      />
      <div className="flex justify-end">
        <Segmented<'created' | 'company'> label="Sort" value={sortKey} onChange={setSortKey} options={[['created', 'Newest'], ['company', 'A–Z']]} />
      </div>
      {error === null ? null : <p role="alert" className="text-sm text-destructive">{error}</p>}
      {filtered.length === 0 ? (
        visible.length === 0
          ? <p className="empty text-sm text-muted-foreground">Every campaign is archived. Use “Show archived” to see them.</p>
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
                className="lift-card cursor-pointer rounded-2xl bg-surface p-4 shadow-sm ring-1 ring-line/60"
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
                    {archived ? <Chip label="archived" kind="status-closed" /> : null}
                    <StatusPill status={campaign.status} />
                  </div>
                </div>
                {/* Four counts in one tray, hairlines between them; a zero is quiet so the live numbers stand out. */}
                <dl className="mt-3 grid grid-cols-4 divide-x divide-line rounded-xl bg-surface-2 py-2.5 text-center">
                  {([['targets', campaign.targets], ['contacted', campaign.contacted], ['accepted', campaign.accepted], ['replied', campaign.replied]] as const).map(([label, value]) => (
                    <div key={label} className="min-w-0 px-1">
                      <dd className={`text-lg font-extrabold leading-6 tabular-nums ${value === 0 ? 'text-ink-muted' : 'text-ink'}`}>{formatCount(value)}</dd>
                      <dt className="text-[11px] font-medium text-ink-muted">{label}</dt>
                    </div>
                  ))}
                </dl>
                <div className="mt-3 flex items-baseline justify-between text-[11px] font-medium text-ink-muted">
                  <span>Contacted</span>
                  <span className="tabular-nums">{progress}%</span>
                </div>
                <div role="progressbar" aria-label="Contacted share of targets" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} className="mt-1 h-2 overflow-hidden rounded-full bg-surface-2 shadow-[inset_0_0_0_1px_var(--jh-line)]">
                  <div className={`grow-x h-full rounded-full ${progress >= 100 ? 'bg-mint' : 'bg-gradient-to-r from-violet to-sky'}`} style={{ width: `${progress}%` }} />
                </div>
                </div>
                <div className="mt-3 flex items-center justify-between border-t border-line pt-2 text-xs text-ink-muted">
                  <span className={`min-w-0 flex-1 truncate ${archived ? 'opacity-60' : ''}`}>{campaign.topScore === null ? 'no score yet' : `top score ${formatCount(campaign.topScore)}`} · {formatDate(campaign.createdAt)}</span>
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="h-auto min-h-6 gap-1 px-1 py-1 text-xs pointer-coarse:min-h-11 pointer-coarse:px-2"
                    data-archive-campaign={campaign.campaignId}
                    onClick={(event) => { event.stopPropagation(); void toggleArchived(campaign.campaignId, !archived, `${campaign.company} · ${campaign.roleTitle}`); }}
                  >
                    {archived ? <ArchiveRestore className="h-3 w-3" aria-hidden="true" /> : <Archive className="h-3 w-3" aria-hidden="true" />}
                    {archived ? 'Restore' : 'Archive'}
                  </Button>
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="link h-auto min-h-6 gap-0.5 px-1 py-1 text-xs pointer-coarse:min-h-11 pointer-coarse:px-2"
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
