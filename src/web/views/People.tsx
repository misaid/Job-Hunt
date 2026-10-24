import { useMemo, useState } from 'react';
import { ChevronRight, Users2 } from 'lucide-react';
import { Chip } from '@/components/Chip';
import { EmptyState } from '@/components/EmptyState';
import { ExportCsvButton } from '@/components/ExportCsvButton';
import { FilterBar, type FilterGroup } from '@/components/FilterBar';
import { MediaCell } from '@/components/MediaCell';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatCount } from '@/lib/format';
import type { PeoplePayload } from '../../shared/api-contract';

export interface PeopleProps {
  payload: PeoplePayload;
  /** Opens the detail panel for one person. Optional so the view still renders standalone. */
  onOpen?: (personId: string) => void;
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

/** Everyone the searches found, best score first — filterable by status and relationship. */
export default function People({ payload, onOpen }: PeopleProps) {
  const [search, setSearch] = useState('');
  const [statusActive, toggleStatus, clearStatus] = useToggle();
  const [relationshipActive, toggleRelationship, clearRelationship] = useToggle();

  const ranked = useMemo(
    () => payload.people.slice().sort((a, b) => (b.score ?? -1) - (a.score ?? -1)),
    [payload.people]
  );

  const statusCounts = useMemo(() => countBy(ranked, (p) => p.status), [ranked]);
  const relationshipCounts = useMemo(() => countBy(ranked, (p) => p.relationship), [ranked]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return ranked.filter((person) => {
      if (statusActive.size > 0 && (person.status === null || !statusActive.has(person.status))) return false;
      if (relationshipActive.size > 0 && !relationshipActive.has(person.relationship)) return false;
      if (needle === '') return true;
      return [person.name, person.headline, person.company].some((field) => field.toLowerCase().includes(needle));
    });
  }, [ranked, search, statusActive, relationshipActive]);

  if (payload.people.length === 0) {
    return (
      <EmptyState
        icon={<Users2 aria-hidden="true" />}
        title="No people yet"
        description="Search for people in a campaign from your AI client to start building a roster."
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
      key: 'relationship',
      label: 'relationship',
      active: relationshipActive,
      onToggle: toggleRelationship,
      options: [...relationshipCounts.entries()].map(([value, count]) => ({ value, label: value, count })),
    },
  ];

  return (
    <div className="space-y-2.5">
      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search name, headline, or company…"
        groups={groups}
        matched={filtered.length}
        total={ranked.length}
        noun="people"
        onClear={() => {
          setSearch('');
          clearStatus();
          clearRelationship();
        }}
        actions={
          <ExportCsvButton
            filename="people.csv"
            headers={['name', 'headline', 'company', 'degree', 'relationship', 'status', 'score', 'profileUrl']}
            rows={filtered.map((person) => [person.name, person.headline, person.company, person.degree, person.relationship, person.status, person.score, person.profileUrl])}
          />
        }
      />
      {filtered.length === 0 ? (
        <p className="empty text-sm text-muted-foreground">No one matches these filters.</p>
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
            {filtered.map((person) => (
              <TableRow
                key={person.id}
                data-person={person.id}
                className={onOpen ? 'cursor-pointer' : undefined}
                onClick={onOpen ? () => onOpen(person.id) : undefined}
              >
                <TableCell className="px-2 py-1.5">
                  <MediaCell kind="person" mediaKey={person.mediaKey} label={person.name} />
                </TableCell>
                <TableCell className="max-w-80 truncate px-2 py-1.5">{person.headline}</TableCell>
                <TableCell className="max-w-56 truncate px-2 py-1.5">{person.company}</TableCell>
                <TableCell className="px-2 py-1.5">{person.degree === null ? '—' : String(person.degree)}</TableCell>
                <TableCell className="px-2 py-1.5">{person.relationship}</TableCell>
                <TableCell className="px-2 py-1.5">
                  {person.status === null ? '—' : <Chip label={person.status} kind={`status-${person.status}`} />}
                </TableCell>
                <TableCell className="px-2 py-1.5 text-right font-medium tabular-nums">
                  {person.score === null ? '—' : formatCount(person.score)}
                </TableCell>
                <TableCell className="px-2 py-1.5">
                  <div className="flex items-center gap-2">
                    <a
                      href={person.profileUrl}
                      rel="noreferrer noopener"
                      target="_blank"
                      onClick={(event) => event.stopPropagation()}
                      className="text-primary underline underline-offset-2"
                    >
                      profile
                    </a>
                    {onOpen ? <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" /> : null}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
