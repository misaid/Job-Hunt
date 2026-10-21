import { Chip } from '@/components/Chip';
import { MediaCell } from '@/components/MediaCell';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatCount } from '@/lib/format';
import type { PeoplePayload } from '../../shared/api-contract';

export interface PeopleProps {
  payload: PeoplePayload;
}

/** Everyone the searches found, best score first. */
export default function People({ payload }: PeopleProps) {
  if (payload.people.length === 0) {
    return <p className="empty text-sm text-muted-foreground">No people yet. Search for people in a campaign.</p>;
  }
  const ranked = payload.people.slice().sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  return (
    <Table className="text-xs">
      <TableHeader>
        <TableRow>
          <TableHead className="h-7 px-2 text-xs">name</TableHead>
          <TableHead className="h-7 px-2 text-xs">headline</TableHead>
          <TableHead className="h-7 px-2 text-xs">company</TableHead>
          <TableHead className="h-7 px-2 text-xs">degree</TableHead>
          <TableHead className="h-7 px-2 text-xs">relationship</TableHead>
          <TableHead className="h-7 px-2 text-xs">status</TableHead>
          <TableHead className="h-7 px-2 text-right text-xs">score</TableHead>
          <TableHead className="h-7 px-2 text-xs" />
        </TableRow>
      </TableHeader>
      <TableBody>
        {ranked.map((person) => (
          <TableRow key={person.id}>
            <TableCell className="px-2 py-1">
              <MediaCell kind="person" mediaKey={person.mediaKey} label={person.name} />
            </TableCell>
            <TableCell className="max-w-80 truncate px-2 py-1">{person.headline}</TableCell>
            <TableCell className="max-w-56 truncate px-2 py-1">{person.company}</TableCell>
            <TableCell className="px-2 py-1">{person.degree === null ? '—' : String(person.degree)}</TableCell>
            <TableCell className="px-2 py-1">{person.relationship}</TableCell>
            <TableCell className="px-2 py-1">
              {person.status === null ? '—' : <Chip label={person.status} kind={`status-${person.status}`} />}
            </TableCell>
            <TableCell className="px-2 py-1 text-right tabular-nums">
              {person.score === null ? '—' : formatCount(person.score)}
            </TableCell>
            <TableCell className="px-2 py-1">
              <a
                href={person.profileUrl}
                rel="noreferrer noopener"
                target="_blank"
                className="underline underline-offset-2"
              >
                profile
              </a>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
