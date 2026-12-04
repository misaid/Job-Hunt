import { useCallback, useMemo, useRef, useState } from 'react';
import { Archive, ArchiveRestore, Briefcase, Building2, ChevronRight, ExternalLink } from 'lucide-react';
import { Chip, StatusPill } from '@/components/Chip';
import { FilterBar, type FilterGroup } from '@/components/FilterBar';
import { Media } from '@/components/Media';
import { MediaCell } from '@/components/MediaCell';
import { Toast, type ToastMessage } from '@/components/Toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { setCampaignArchived, setCampaignCompany } from '@/lib/api';
import { formatCount, phoneMeta } from '@/lib/format';
import { useIsPhone } from '@/lib/media';
import { statusLabel } from '@/lib/labels';
import type { CampaignDetailPayload } from '../../shared/api-contract';

export interface CampaignDetailProps {
  payload: CampaignDetailPayload;
  /** Goes back to where the campaign was opened from. */
  onBack: () => void;
  /** Opens one target's person detail. */
  onOpenPerson?: (personId: string) => void;
  /** Opens the job panel for one of this campaign's jobs. */
  onOpenJob?: (jobId: string) => void;
  /** Called after an archive or restore so the page reloads. */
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

/** One style for links that lead somewhere: bold accent ink, underline on hover only. */
const NAV_LINK = 'inline-flex items-center gap-1 rounded text-xs font-bold text-accent-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:min-h-11';

/** View, set or clear the saved LinkedIn company id and page address. Saving writes only those two fields. */
function CompanyIds({ campaignId, companyId, companyUrl, onChanged }: { campaignId: string; companyId: string | null; companyUrl: string | null; onChanged?: () => void }) {
  const [id, setId] = useState(companyId ?? '');
  const [url, setUrl] = useState(companyUrl ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async (next: { companyId: string | null; companyUrl: string | null }): Promise<void> => {
    setError(null);
    setSaved(false);
    setBusy(true);
    try {
      await setCampaignCompany(campaignId, next);
      setId(next.companyId ?? '');
      setUrl(next.companyUrl ?? '');
      setSaved(true);
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const missing = companyId === null && companyUrl === null;
  return (
    <details id="company-ids" className="mt-2.5 rounded-lg border bg-muted/30 px-2.5 py-1.5 text-xs">
      <summary className="cursor-pointer select-none font-medium text-muted-foreground pointer-coarse:min-h-11">
        Company link
        {missing ? <span className="ml-1.5 font-normal">Not set</span> : null}
      </summary>
      <form
        className="mt-1.5 flex flex-wrap items-end gap-2"
        onSubmit={(event) => { event.preventDefault(); void save({ companyId: id.trim() === '' ? null : id.trim(), companyUrl: url.trim() === '' ? null : url.trim() }); }}
      >
        <label className="flex flex-col gap-0.5">
          Company id
          <Input value={id} onChange={(event) => setId(event.target.value)} inputMode="numeric" className="h-7 w-36 text-xs pointer-coarse:h-11" />
        </label>
        <label className="flex min-w-[14rem] flex-1 flex-col gap-0.5">
          Page address
          <Input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://www.linkedin.com/company/acme/" className="h-7 text-xs pointer-coarse:h-11" />
        </label>
        <Button type="submit" size="sm" disabled={busy}>Save</Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy || missing} onClick={() => { void save({ companyId: null, companyUrl: null }); }}>Clear both</Button>
      </form>
      {error === null ? null : <p role="alert" className="mt-1 text-destructive">{error}</p>}
      {saved ? <p role="status" className="mt-1 text-muted-foreground">Saved.</p> : null}
    </details>
  );
}

/** One campaign and the people it targets, with their scores — targets filterable by status. */
export default function CampaignDetail({ payload, onBack, onOpenPerson, onOpenJob, onChanged }: CampaignDetailProps) {
  const { campaign, targets, jobs } = payload;
  const [archivedNow, setArchivedNow] = useState<boolean | null>(null);
  const archived = archivedNow ?? campaign.archivedAt !== null;
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastId = useRef(0);
  const dismiss = useCallback(() => setToast(null), []);
  const setArchived = async (next: boolean, undoable = true): Promise<void> => {
    setArchiveError(null);
    try {
      await setCampaignArchived(campaign.id, next);
      setArchivedNow(next);
      onChanged?.();
      toastId.current += 1;
      setToast({
        id: toastId.current,
        text: `${campaign.company} · ${campaign.roleTitle} ${next ? 'archived' : 'restored'}`,
        ...(undoable ? { undo: () => { void setArchived(!next, false); } } : {}),
      });
    } catch (err) {
      setArchiveError(err instanceof Error ? err.message : String(err));
    }
  };
  const phone = useIsPhone();
  const manyJobs = jobs.length >= 2;
  const [jobFilter, setJobFilter] = useState('all');
  const jobTitle = (id: string | null): string => jobs.find((job) => job.id === id)?.title ?? '';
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
      if (manyJobs && jobFilter !== 'all' && target.bestJobId !== jobFilter) return false;
      if (statusActive.size > 0 && (target.status === null || !statusActive.has(target.status))) return false;
      if (needle === '') return true;
      return [target.name, target.headline, target.company].some((field) => field.toLowerCase().includes(needle));
    });
  }, [targets, search, statusActive, manyJobs, jobFilter]);

  const groups: FilterGroup[] = [
    {
      key: 'status',
      label: 'Status',
      active: statusActive,
      onToggle: toggleStatus,
      options: [...statusCounts.entries()].map(([value, count]) => ({ value, label: statusLabel(value), count, tone: `status-${value}` })),
    },
  ];

  return (
    <div className="detail-head space-y-3">
      <Button type="button" variant="link" size="sm" className="link h-auto p-0 text-xs" data-back onClick={onBack}>
        ← All campaigns
      </Button>

      <div className="surface-card rounded-2xl bg-surface p-4 max-md:p-3">
        <div className="flex flex-wrap items-start gap-3">
          <Media kind="company" mediaKey={campaign.companyMediaKey} label={campaign.company} className="h-10 w-10 rounded-lg text-xs ring-1 ring-border" />
          <div className="min-w-0 flex-1 max-sm:basis-[calc(100%-3.25rem)]">
            <h2 className="text-xl font-extrabold leading-tight text-ink max-md:text-lg">
              {campaign.company} · {campaign.roleTitle}
            </h2>
            {phone ? (
              // Phone: the stage as one chip, the numbers as one quiet line (six chips wrapped onto three).
              <>
                <div className="chips mt-1.5 flex flex-wrap items-center gap-1">
                  <Chip label={statusLabel(campaign.status)} kind={`status-${campaign.status}`} />
                  {archived ? <Chip label="Archived" kind="status-closed" /> : null}
                </div>
                <p className="mt-1.5 text-xs tabular-nums text-ink-muted">
                  {[
                    `${formatCount(campaign.targets)} ${campaign.targets === 1 ? 'target' : 'targets'}`,
                    `${formatCount(campaign.contacted)} contacted`,
                    `${formatCount(campaign.accepted)} accepted`,
                    `${formatCount(campaign.replied)} replied`,
                    campaign.topScore === null ? null : `top score ${formatCount(campaign.topScore)}`,
                  ].filter(Boolean).join(' · ')}
                </p>
              </>
            ) : (
              <div className="chips mt-1.5 flex flex-wrap items-center gap-1">
                <Chip label={statusLabel(campaign.status)} kind={`status-${campaign.status}`} />
                {archived ? <Chip label="Archived" kind="status-closed" /> : null}
                <Chip label={`${formatCount(campaign.targets)} ${campaign.targets === 1 ? 'target' : 'targets'}`} />
                <Chip label={`${formatCount(campaign.contacted)} contacted`} />
                <Chip label={`${formatCount(campaign.accepted)} accepted`} />
                <Chip label={`${formatCount(campaign.replied)} replied`} />
                {campaign.topScore === null ? null : <Chip label={`Top score ${formatCount(campaign.topScore)}`} />}
              </div>
            )}
            {archiveError === null ? null : <p role="alert" className="mt-1.5 text-xs text-destructive">{archiveError}</p>}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-3 text-xs max-md:w-full max-md:gap-x-4 max-md:border-t max-md:border-line max-md:pt-1">
            <Button type="button" variant="ghost" size="sm" data-archive-campaign={campaign.id} onClick={() => { void setArchived(!archived); }}>
              {archived ? <ArchiveRestore className="h-3 w-3" aria-hidden="true" /> : <Archive className="h-3 w-3" aria-hidden="true" />}
              {archived ? 'Restore' : 'Archive'}
            </Button>
            {campaign.companyUrl === null ? null : (
              <a
                href={campaign.companyUrl}
                rel="noreferrer noopener"
                target="_blank"
                className={NAV_LINK}
              >
                <Building2 className="h-3 w-3" aria-hidden="true" />
                Company
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            )}
            {campaign.jobUrl === null ? null : (
              <a
                href={campaign.jobUrl}
                rel="noreferrer noopener"
                target="_blank"
                className={NAV_LINK}
              >
                <Briefcase className="h-3 w-3" aria-hidden="true" />
                Job posting
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            )}
          </div>
        </div>
        <CompanyIds campaignId={campaign.id} companyId={campaign.companyId} companyUrl={campaign.companyUrl} {...(onChanged === undefined ? {} : { onChanged })} />
        {campaign.jobDescription.trim() === '' ? null : (
          <details className="mt-2.5 rounded-lg border bg-muted/30 px-2.5 py-1.5 text-xs">
            <summary className="cursor-pointer select-none font-medium text-muted-foreground pointer-coarse:min-h-11">Job description</summary>
            <p className="mt-1.5 max-h-48 overflow-y-auto whitespace-pre-wrap text-muted-foreground">{campaign.jobDescription}</p>
          </details>
        )}
      </div>

      <section className="surface-card rounded-2xl bg-surface p-4">
        <h3 className="mb-2 text-sm font-extrabold">Jobs</h3>
        {jobs.length === 0 ? (
          <p className="text-xs text-muted-foreground">No jobs yet.</p>
        ) : (
          <ul className="divide-y">
            {jobs.map((job) => (
              <li key={job.id} className="flex items-center gap-3 py-1.5 text-xs">
                <span className="min-w-0 flex-1"><b>{job.title}</b> <span className="text-muted-foreground">{job.location}</span></span>
                <Chip label={statusLabel(job.status)} kind={`status-${job.status}`} />
                {onOpenJob === undefined ? null : (
                  <Button type="button" variant="link" size="sm" className={`${NAV_LINK} h-auto p-0 no-underline`} onClick={() => onOpenJob(job.id)}>Open job</Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {targets.length === 0 ? (
        <p className="empty text-sm text-muted-foreground">No targets yet.</p>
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
          {manyJobs ? (
            <label className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              Best for
              <select aria-label="Filter by job" value={jobFilter} onChange={(event) => setJobFilter(event.target.value)} className="rounded-md border bg-background px-2 py-1 text-xs pointer-coarse:min-h-11">
                <option value="all">All jobs</option>
                {jobs.map((job) => <option key={job.id} value={job.id}>{job.title}</option>)}
              </select>
            </label>
          ) : null}
          {filtered.length === 0 ? (
            <p className="empty text-sm text-muted-foreground">No targets match these filters.</p>
          ) : (
            <Table className="table-fixed text-xs">
              <TableHeader>
                <TableRow>
                  <TableHead className="h-8 px-2 text-xs md:w-[25%]">name</TableHead>
                  <TableHead className="hidden h-8 w-[27%] px-2 text-xs md:table-cell">headline</TableHead>
                  <TableHead className="hidden h-8 w-[14%] px-2 text-xs md:table-cell">company</TableHead>
                  <TableHead className="hidden h-8 w-[6%] px-2 text-xs lg:table-cell">degree</TableHead>
                  <TableHead className="hidden h-8 w-[9%] px-2 text-xs lg:table-cell">relationship</TableHead>
                  {manyJobs ? <TableHead className="hidden h-8 w-[12%] px-2 text-xs md:table-cell">best for</TableHead> : null}
                  <TableHead className="h-8 w-24 px-2 text-xs max-md:hidden md:w-[10%]">status</TableHead>
                  <TableHead className="h-8 w-12 px-2 text-right text-xs md:w-[5%]">score</TableHead>
                  <TableHead className={phone ? 'hidden' : 'h-8 w-16 px-1 text-xs md:w-[4%]'} />
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((target) => (
                  <TableRow
                    key={target.personId}
                    data-person={target.personId}
                    className={onOpenPerson === undefined ? undefined : 'cursor-pointer'}
                    onClick={onOpenPerson === undefined ? undefined : () => onOpenPerson(target.personId)}
                  >
                    <TableCell className="max-w-0 px-2 py-1.5">
                      {onOpenPerson === undefined ? (
                        <MediaCell kind="person" mediaKey={target.mediaKey} label={target.name} />
                      ) : (
                        <button
                          type="button"
                          onClick={(event) => { event.stopPropagation(); onOpenPerson(target.personId); }}
                          className="flex w-full min-w-0 max-w-full items-center gap-2 rounded text-left font-medium hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:min-h-11"
                        >
                          <MediaCell kind="person" mediaKey={target.mediaKey} label={target.name} />
                        </button>
                      )}
                      {phone ? (
                        // Phone: status pill, then the headline on one line (the status column is gone).
                        target.status === null && phoneMeta(target.headline, target.company) === '' ? null : (
                          <span className="mt-0.5 flex min-w-0 items-center gap-2 pl-11 text-xs text-ink-muted">
                            {target.status === null ? null : <StatusPill status={target.status} className="shrink-0" />}
                            <span className="min-w-0 truncate">{phoneMeta(target.headline, target.company)}</span>
                          </span>
                        )
                      ) : (
                        <>
                          {/* Below md the headline and company columns are hidden, so what they said sits under the name. */}
                          <span className="block truncate pl-11 text-xs text-ink-muted md:hidden">{target.headline}</span>
                          <span className="block truncate pl-11 text-[11px] text-muted-foreground md:hidden">
                            {[target.company, target.degree === null ? null : `${target.degree}${target.degree === 1 ? 'st' : target.degree === 2 ? 'nd' : 'rd'} degree`, target.relationship === 'none' ? null : statusLabel(target.relationship)].filter(Boolean).join(' · ')}
                          </span>
                        </>
                      )}
                    </TableCell>
                    <TableCell className="hidden max-w-0 px-2 py-1.5 md:table-cell">
                      <span className="block truncate" title={target.headline}>{target.headline}</span>
                    </TableCell>
                    <TableCell className="hidden max-w-0 px-2 py-1.5 md:table-cell">
                      <span className="block truncate" title={target.company}>{target.company}</span>
                    </TableCell>
                    <TableCell className="hidden px-2 py-1.5 lg:table-cell">{target.degree === null ? null : String(target.degree)}</TableCell>
                    <TableCell className="hidden px-2 py-1.5 lg:table-cell">{target.relationship === 'none' ? null : statusLabel(target.relationship)}</TableCell>
                    {manyJobs ? (
                      <TableCell className="hidden max-w-0 px-2 py-1.5 md:table-cell">
                        <span className="block truncate" title={jobTitle(target.bestJobId)}>{jobTitle(target.bestJobId)}</span>
                      </TableCell>
                    ) : null}
                    <TableCell className="px-2 py-1.5 max-md:hidden">
                      {target.status === null ? null : <Chip label={statusLabel(target.status)} kind={`status-${target.status}`} />}
                    </TableCell>
                    <TableCell className="px-2 py-1.5 text-right font-medium tabular-nums">{formatCount(target.score ?? 0)}</TableCell>
                    <TableCell className={phone ? 'hidden' : 'px-1 py-1.5'}>
                      {phone ? null : <div className="flex items-center gap-1">
                        <a
                          href={target.profileUrl}
                          rel="noreferrer noopener"
                          target="_blank"
                          title="Open LinkedIn profile"
                          aria-label="Open LinkedIn profile"
                          onClick={(event) => event.stopPropagation()}
                          className="inline-flex rounded text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:-m-3 pointer-coarse:p-3"
                        >
                          <ExternalLink className="h-3.5 w-3.5 pointer-coarse:h-5 pointer-coarse:w-5" aria-hidden="true" />
                        </a>
                        {onOpenPerson === undefined ? null : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />}
                      </div>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </>
      )}
      <Toast toast={toast} onDone={dismiss} />
    </div>
  );
}
