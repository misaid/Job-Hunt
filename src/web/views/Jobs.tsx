import { Chip } from '@/components/Chip';
import { MediaCell } from '@/components/MediaCell';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { JobsPayload } from '../../shared/api-contract';

export interface JobsProps {
  payload: JobsPayload;
}

/** Every job the search found, in a dense table. Nothing is filtered away. */
export default function Jobs({ payload }: JobsProps) {
  if (payload.jobs.length === 0) {
    return <p className="empty text-sm text-muted-foreground">No jobs yet. Run search_jobs from your AI client.</p>;
  }
  return (
    <Table className="dense text-xs">
      <TableHeader>
        <TableRow>
          <TableHead className="h-7 px-2 text-xs">company</TableHead>
          <TableHead className="h-7 px-2 text-xs">title</TableHead>
          <TableHead className="h-7 px-2 text-xs">location</TableHead>
          <TableHead className="h-7 px-2 text-xs">workplace</TableHead>
          <TableHead className="h-7 px-2 text-xs">posted</TableHead>
          <TableHead className="h-7 px-2 text-xs">status</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {payload.jobs.map((job) => (
          <TableRow key={job.id}>
            <TableCell className="px-2 py-1">
              <MediaCell kind="company" mediaKey={job.mediaKey} label={job.company} />
            </TableCell>
            <TableCell className="px-2 py-1">
              <a href={job.url} rel="noreferrer noopener" target="_blank" className="underline underline-offset-2">
                {job.title}
              </a>
            </TableCell>
            <TableCell className="px-2 py-1">{job.location}</TableCell>
            <TableCell className="px-2 py-1">{job.workplaceType.replace(/_/g, ' ')}</TableCell>
            <TableCell className="px-2 py-1">{job.postedText}</TableCell>
            <TableCell className="px-2 py-1">
              <Chip label={job.status} kind={`status-${job.status}`} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
