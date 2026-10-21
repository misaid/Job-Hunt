import { Chip } from '@/components/Chip';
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

/** One campaign and the people it targets, with their scores. */
export default function CampaignDetail({ payload, onBack }: CampaignDetailProps) {
  const { campaign, targets } = payload;
  return (
    <div className="detail-head space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="link" size="sm" className="link h-auto p-0 text-xs" data-back onClick={onBack}>
          ← all campaigns
        </Button>
        <h2 className="text-sm font-semibold">
          {campaign.company} — {campaign.roleTitle}
        </h2>
        <div className="chips flex flex-wrap items-center gap-1">
          <Chip label={campaign.status} kind={`status-${campaign.status}`} />
          <Chip label={`${formatCount(campaign.targets)} targets`} />
          <Chip label={`${formatCount(campaign.accepted)} accepted`} />
        </div>
      </div>
      {campaign.jobUrl === null ? null : (
        <p className="note text-xs">
          <a href={campaign.jobUrl} rel="noreferrer noopener" target="_blank" className="underline underline-offset-2">
            job posting
          </a>
        </p>
      )}
      {targets.length === 0 ? (
        <p className="empty text-sm text-muted-foreground">No targets in this campaign yet.</p>
      ) : (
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
            {targets.map((target) => (
              <TableRow key={target.personId}>
                <TableCell className="px-2 py-1">
                  <MediaCell kind="person" mediaKey={target.mediaKey} label={target.name} />
                </TableCell>
                <TableCell className="max-w-80 truncate px-2 py-1">{target.headline}</TableCell>
                <TableCell className="max-w-56 truncate px-2 py-1">{target.company}</TableCell>
                <TableCell className="px-2 py-1">{target.degree === null ? '—' : String(target.degree)}</TableCell>
                <TableCell className="px-2 py-1">{target.relationship}</TableCell>
                <TableCell className="px-2 py-1">
                  {target.status === null ? '—' : <Chip label={target.status} kind={`status-${target.status}`} />}
                </TableCell>
                <TableCell className="px-2 py-1 text-right tabular-nums">{formatCount(target.score ?? 0)}</TableCell>
                <TableCell className="px-2 py-1">
                  <a
                    href={target.profileUrl}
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
      )}
    </div>
  );
}
