import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, ExternalLink, Users2 } from 'lucide-react';
import { StatusPill } from '@/components/Chip';
import { EmptyState, FilterEmptyState } from '@/components/EmptyState';
import { ExportCsvButton } from '@/components/ExportCsvButton';
import { FilterBar, type FilterGroup } from '@/components/FilterBar';
import { MediaCell } from '@/components/MediaCell';
import { SortHeader, type SortDirection } from '@/components/SortableHeader';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { fitTone } from '@/lib/board';
import { useIsPhone } from '@/lib/media';
import { ringColorFor } from '@/lib/status-tone';
import { formatCount, formatDate } from '@/lib/format';
import { statusLabel } from '@/lib/labels';
import type { PeoplePayload } from '../../shared/api-contract';

export interface PeopleProps {
  payload: PeoplePayload;
  /** Opens the detail panel for one person. Optional so the view still renders standalone. */
  onOpen?: (personId: string) => void;
  /** Opens the campaign a person is a target in. */
  onOpenCampaign?: (campaignId: string) => void;
  /** Narrows the roster to these people — the high-score rung's own list. */
  focusIds?: readonly string[] | null;
  /** Drops the focus scope and shows everyone again. */
  onClearFocus?: () => void;
}

/** Rows per page. A roster of hundreds as one table is thousands of nodes: switching to this tab froze the page. */
const PAGE_SIZE = 60;

/** The page controls read as one segmented tray: a hairline-edged well with the buttons inside it. */
const PAGE_GROUP = 'inline-flex items-center gap-0.5 rounded-xl bg-surface-2 p-0.5 shadow-[inset_0_0_0_1px_var(--jh-line)]';
const PAGE_BTN = 'h-7 rounded-lg px-2.5 font-bold text-ink hover:bg-surface disabled:opacity-40 disabled:hover:bg-transparent pointer-coarse:h-11 pointer-coarse:px-4';

const SCORE_BAR = { mint: 'bg-mint', sun: 'bg-sun', coral: 'bg-coral', mute: 'bg-line' } as const;

/** The page buttons to show: first, last, and the pages around the current one, with a gap marker between runs. */
export function pageItems(current: number, count: number): (number | 'gap')[] {
  const wanted = new Set([0, count - 1, current - 1, current, current + 1]);
  const pages = [...wanted].filter((n) => n >= 0 && n < count).sort((a, b) => a - b);
  const items: (number | 'gap')[] = [];
  pages.forEach((n, i) => {
    const before = pages[i - 1];
    if (before !== undefined && n - before > 1) items.push(n - before === 2 ? n - 1 : 'gap');
    items.push(n);
  });
  return items;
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

function countBy<T>(items: T[], pick: (item: T) => string | null): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = pick(item);
    if (key === null) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * The one line under a name on a phone: what they do, where. The headline is the most useful thing to know about a
 * person, so it leads; the company is added only when the headline does not already name it.
 */
function phoneMeta(headline: string, company: string): string {
  const line = headline.trim();
  if (line === '') return company;
  if (company === '' || line.toLowerCase().includes(company.toLowerCase())) return line;
  return `${line} · ${company}`;
}

/** Everyone the searches found, best score first — filterable by status and relationship. */
export default function People({ payload, onOpen, onOpenCampaign, focusIds, onClearFocus }: PeopleProps) {
  const phone = useIsPhone();
  const [search, setSearch] = useState('');
  type SortKey = 'name' | 'discovered' | 'score';
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDirection } | null>(null);
  // Score opens high to low, since the best people are what you came for; the rest open A to Z or oldest first.
  const toggleSort = (key: SortKey): void =>
    setSort((prev) => (prev?.key === key ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'score' ? 'desc' : 'asc' }));
  const [statusActive, toggleStatus, clearStatus] = useToggle();
  const [relationshipActive, toggleRelationship, clearRelationship] = useToggle();

  const ranked = useMemo(
    () => payload.people.slice().sort((a, b) => (b.score ?? -1) - (a.score ?? -1)),
    [payload.people]
  );

  // A focus scope is a different starting roster, not a filter chip: counts,
  // search, and the export all see only these people until it is cleared.
  const focus = useMemo(
    () => (focusIds === null || focusIds === undefined ? null : new Set(focusIds)),
    [focusIds]
  );
  const scoped = useMemo(
    () => (focus === null ? ranked : ranked.filter((person) => focus.has(person.id))),
    [ranked, focus]
  );

  const statusCounts = useMemo(() => countBy(scoped, (p) => p.status), [scoped]);
  const relationshipCounts = useMemo(() => countBy(scoped, (p) => p.relationship), [scoped]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return scoped.filter((person) => {
      if (statusActive.size > 0 && (person.status === null || !statusActive.has(person.status))) return false;
      if (relationshipActive.size > 0 && !relationshipActive.has(person.relationship)) return false;
      if (needle === '') return true;
      return [person.name, person.headline, person.company].some((field) => field.toLowerCase().includes(needle));
    });
  }, [scoped, search, statusActive, relationshipActive]);

  const [page, setPage] = useState(0);
  const tableTop = useRef<HTMLDivElement>(null);
  const goToPage = (next: number): void => {
    setPage(next);
    // A new page starts at its first row, not wherever the last one was scrolled to.
    tableTop.current?.scrollIntoView?.({ block: 'start' });
  };
  // A new search, filter, sort or scope starts again from the first page.
  useEffect(() => { setPage(0); }, [search, statusActive, relationshipActive, sort, focus]);

  const sorted = useMemo(() => {
    if (sort === null) return filtered;
    const mul = sort.dir === 'asc' ? 1 : -1;
    const arr = [...filtered];
    if (sort.key === 'name') arr.sort((a, b) => mul * a.name.localeCompare(b.name));
    if (sort.key === 'discovered') arr.sort((a, b) => mul * a.discoveredAt.localeCompare(b.discoveredAt));
    // People with no score stay at the bottom in either direction.
    if (sort.key === 'score') arr.sort((a, b) => (a.score === null ? 1 : 0) - (b.score === null ? 1 : 0) || (a.score === null || b.score === null ? 0 : mul * (a.score - b.score)));
    return arr;
  }, [filtered, sort]);

  // Sorting, searching and filtering run over everyone first; only then is a page cut from the result.
  const paged = sorted.length > PAGE_SIZE;
  const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const current = Math.min(page, pageCount - 1);
  const visible = paged ? sorted.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE) : sorted;

  if (payload.people.length === 0) {
    return (
      <EmptyState
        icon={<Users2 aria-hidden="true" />}
        title="No people yet"
        description="Search for people in a campaign from your AI client."
      />
    );
  }

  const groups: FilterGroup[] = [
    {
      key: 'status',
      label: 'Status',
      active: statusActive,
      onToggle: toggleStatus,
      options: [...statusCounts.entries()].map(([value, count]) => ({ value, label: statusLabel(value), count, tone: `status-${value}` })),
    },
    {
      key: 'relationship',
      label: 'Relationship',
      active: relationshipActive,
      onToggle: toggleRelationship,
      options: [...relationshipCounts.entries()].map(([value, count]) => ({ value, label: statusLabel(value), count })),
    },
  ];

  const clearAll = (): void => {
    setSearch('');
    clearStatus();
    clearRelationship();
    onClearFocus?.();
  };

  return (
    <div className="page-stack">
      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search name, headline, or company…"
        groups={groups}
        matched={filtered.length}
        total={scoped.length}
        noun="people"
        onClear={clearAll}
        actions={
          <ExportCsvButton
            filename="people.csv"
            headers={['name', 'headline', 'company', 'degree', 'relationship', 'discovered', 'status', 'score', 'profileUrl']}
            rows={filtered.map((person) => [person.name, person.headline, person.company, person.degree, person.relationship, person.discoveredAt, person.status, person.score, person.profileUrl])}
          />
        }
      />
      {focus === null ? null : (
        <p className="focus-scope flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          <span data-focus-count>Showing {formatCount(scoped.length)} high scorers.</span>
          <button
            type="button"
            data-clear-focus
            onClick={() => onClearFocus?.()}
            className="link font-medium text-primary underline underline-offset-2 hover:text-primary/80"
          >
            show everyone
          </button>
        </p>
      )}
      <div ref={tableTop} className="scroll-mt-4" />
      {!paged ? null : (
        // A page is long: the same controls up here save the scroll back to the top. Numbers and the live range stay in the bottom bar.
        <div aria-label="People pages, top" role="group" className="flex items-center justify-end text-xs">
          <div className={PAGE_GROUP}>
            <button type="button" data-top-prev disabled={current === 0} className={PAGE_BTN} onClick={() => goToPage(current - 1)}>Previous</button>
            <span className="min-w-12 px-1 text-center tabular-nums text-ink-muted">{current + 1} / {pageCount}</span>
            <button type="button" data-top-next disabled={current >= pageCount - 1} className={PAGE_BTN} onClick={() => goToPage(current + 1)}>Next</button>
          </div>
        </div>
      )}
      {filtered.length === 0 ? (
        <FilterEmptyState message="No one matches these filters." onClear={clearAll} />
      ) : (
        // The wrapper does not scroll: a scroll container would pin the sticky header to the table instead of the page.
        <Table className="sticky-head table-fixed text-xs" wrapperClassName="overflow-visible">
          <TableHeader>
            <TableRow>
              <SortHeader
                label="Name"
                active={sort?.key === 'name'}
                direction={sort?.key === 'name' ? sort.dir : 'asc'}
                className="md:w-[22%]"
                onClick={() => toggleSort('name')}
              />
              <TableHead className="hidden h-8 w-[20%] px-2 text-xs md:table-cell">headline</TableHead>
              <TableHead className="hidden h-8 w-[16%] px-2 text-xs md:table-cell">company</TableHead>
              <TableHead className="hidden h-8 w-[6%] px-2 text-xs lg:table-cell">degree</TableHead>
              <TableHead className="hidden h-8 w-[9%] px-2 text-xs lg:table-cell">relationship</TableHead>
              <SortHeader
                label="discovered"
                active={sort?.key === 'discovered'}
                direction={sort?.key === 'discovered' ? sort.dir : 'asc'}
                className="hidden w-[9%] lg:table-cell"
                onClick={() => toggleSort('discovered')}
              />
              <TableHead className="h-8 w-28 px-2 text-xs max-md:hidden md:w-[12%]">status</TableHead>
              <SortHeader
                label="score"
                align="right"
                active={sort?.key === 'score'}
                direction={sort?.key === 'score' ? sort.dir : 'desc'}
                className="w-14 md:w-[6%]"
                onClick={() => toggleSort('score')}
              />
              <TableHead className={phone ? 'hidden' : 'h-8 w-16 px-1 text-xs md:w-[4%]'} />
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((person) => {
              // The company under the name on a phone: the person's own, else the campaign's they were found for.
              const phoneCompany = person.company !== '' ? person.company : person.campaignCompany ?? '';
              return (
              <TableRow
                key={person.id}
                data-person={person.id}
                className={`group/row hover:bg-accent/50 focus-within:bg-accent/50 ${onOpen ? 'cursor-pointer' : ''}`}
                onClick={onOpen ? () => onOpen(person.id) : undefined}
              >
                <TableCell className="max-w-0 px-2 py-1.5">
                  {onOpen === undefined ? (
                    <MediaCell kind="person" mediaKey={person.mediaKey} label={person.name} ring={ringColorFor(person.status)} />
                  ) : (
                    <button
                      type="button"
                      onClick={(event) => { event.stopPropagation(); onOpen(person.id); }}
                      className="flex w-full min-w-0 max-w-full items-center gap-2 rounded-lg text-left font-medium hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas pointer-coarse:min-h-11"
                    >
                      <MediaCell kind="person" mediaKey={person.mediaKey} label={person.name} ring={ringColorFor(person.status)} />
                    </button>
                  )}
                  {/* On a phone the headline, company and status columns are hidden, so the status pill and the company sit under the name (the name gets the width the status column used). */}
                  {phone ? (
                    // Phone: status pill, then the headline on one line. The relationship is said in words, not by the ring colour alone.
                    person.status === null && phoneMeta(person.headline, phoneCompany) === '' ? null : (
                      <span className="mt-0.5 flex min-w-0 items-center gap-2 pl-11 text-xs text-ink-muted">
                        {person.status === null ? null : <StatusPill status={person.status} className="shrink-0" />}
                        <span className="min-w-0 truncate">{phoneMeta(person.headline, phoneCompany)}</span>
                      </span>
                    )
                  ) : person.status === null && phoneCompany === '' ? null : (
                    <span className="mt-0.5 flex min-w-0 items-center gap-2 pl-11 text-xs text-ink-muted md:hidden">
                      {person.status === null ? null : <StatusPill status={person.status} className="shrink-0" />}
                      {phoneCompany === '' ? null : <span className="truncate min-w-0">{phoneCompany}</span>}
                    </span>
                  )}
                </TableCell>
                <TableCell className="hidden px-2 py-1.5 md:table-cell">
                  <span className="block truncate text-ink-muted" title={person.headline}>{person.headline}</span>
                </TableCell>
                <TableCell className="hidden max-w-0 px-2 py-1.5 md:table-cell">
                  {person.campaignId !== null && onOpenCampaign !== undefined ? (
                    <button
                      type="button"
                      onClick={(event) => { event.stopPropagation(); onOpenCampaign(person.campaignId as string); }}
                      title={person.campaignRole === null ? 'Open campaign' : `Open campaign: ${person.campaignRole}`}
                      className="block max-w-full truncate text-left hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:min-h-11"
                    >
                      {person.company || person.campaignCompany || 'Campaign'}
                    </button>
                  ) : (
                    <span className="block truncate">{person.company}</span>
                  )}
                  {person.campaignRole === null ? null : (
                    <span className="block truncate text-[11px] text-muted-foreground">{person.campaignRole}</span>
                  )}
                </TableCell>
                <TableCell className="hidden px-2 py-1.5 lg:table-cell">{person.degree === null ? null : String(person.degree)}</TableCell>
                <TableCell className="hidden px-2 py-1.5 lg:table-cell">{person.relationship === 'none' ? null : statusLabel(person.relationship)}</TableCell>
                <TableCell className="hidden whitespace-nowrap px-2 py-1.5 text-muted-foreground lg:table-cell">{formatDate(person.discoveredAt)}</TableCell>
                <TableCell className="px-2 py-1.5 max-md:hidden">
                  {person.status === null ? null : <StatusPill status={person.status} />}
                </TableCell>
                <TableCell className="px-2 py-1.5 font-medium tabular-nums">
                  {person.score === null ? null : (
                    // The number and its bar share one 40px column, so the digits end where the bar ends.
                    <span className="ml-auto flex w-10 flex-col gap-1">
                      <span className="block text-right text-[13px] font-semibold leading-4 text-ink">{formatCount(person.score)}</span>
                      <span aria-hidden="true" className="block h-1.5 w-full overflow-hidden rounded-full bg-line">
                        <span className={`block h-full rounded-full ${SCORE_BAR[fitTone(person.score)]}`} style={{ width: `${Math.min(100, Math.max(0, person.score))}%` }} />
                      </span>
                    </span>
                  )}
                </TableCell>
                <TableCell className={phone ? 'hidden' : 'px-1 py-1.5'}>
                  {phone ? null : (
                  <div className="row-quick flex items-center gap-1">
                    <a
                      href={person.profileUrl}
                      rel="noreferrer noopener"
                      target="_blank"
                      title="Open LinkedIn profile"
                      aria-label="Open LinkedIn profile"
                      onClick={(event) => event.stopPropagation()}
                      className="inline-flex rounded text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:-m-3 pointer-coarse:p-3"
                    >
                      <ExternalLink className="h-3.5 w-3.5 pointer-coarse:h-5 pointer-coarse:w-5" aria-hidden="true" />
                    </a>
                    {onOpen ? <ChevronRight className="h-3.5 w-3.5 text-accent-foreground transition-transform duration-150 ease-out group-hover/row:translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover/row:translate-x-0" aria-hidden="true" /> : null}
                  </div>
                  )}
                </TableCell>
              </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {!paged ? null : (
        <nav aria-label="People pages" className="flex flex-wrap items-center justify-between gap-3 pt-3 text-xs text-ink-muted">
          <span role="status" className="tabular-nums">{formatCount(current * PAGE_SIZE + 1)}–{formatCount(Math.min(sorted.length, (current + 1) * PAGE_SIZE))} of {formatCount(sorted.length)}</span>
          <div className={PAGE_GROUP}>
            <button type="button" data-prev-page disabled={current === 0} className={PAGE_BTN} onClick={() => goToPage(current - 1)}>Previous</button>
            {pageItems(current, pageCount).map((item, i) => item === 'gap'
              ? <span key={`gap-${i}`} aria-hidden="true" className="px-1 max-sm:hidden">…</span>
              : (
                <button
                  key={item}
                  type="button"
                  aria-label={`Page ${item + 1}`}
                  aria-current={item === current ? 'page' : undefined}
                  className={`h-7 min-w-7 rounded-lg px-2 font-bold tabular-nums max-sm:hidden pointer-coarse:h-11 pointer-coarse:min-w-11 ${item === current ? 'bg-primary text-primary-foreground' : 'text-ink hover:bg-surface'}`}
                  onClick={() => goToPage(item)}
                >
                  {item + 1}
                </button>
              ))}
            <button type="button" data-next-page disabled={current >= pageCount - 1} className={PAGE_BTN} onClick={() => goToPage(current + 1)}>Next</button>
          </div>
        </nav>
      )}
    </div>
  );
}
