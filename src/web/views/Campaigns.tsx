import { Chip } from '@/components/Chip';
import { MediaCell } from '@/components/MediaCell';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatCount } from '@/lib/format';
import type { CampaignsPayload } from '../../shared/api-contract';

export interface CampaignsProps {
  payload: CampaignsPayload;
  /** Opens the drill-down for one campaign. */
  onOpen: (campaignId: string) => void;
}

/** One row per campaign, with the rollup the old table carried. */
export default function Campaigns({ payload, onOpen }: CampaignsProps) {
  if (payload.campaigns.length === 0) {
    return <p className="empty text-sm text-muted-foreground">No campaigns yet. Create one from your AI client.</p>;
  }
  return (
    <Table className="dense text-xs">
      <TableHeader>
        <TableRow>
          <TableHead className="h-7 px-2 text-xs">company</TableHead>
          <TableHead className="h-7 px-2 text-xs">role</TableHead>
          <TableHead className="h-7 px-2 text-xs">status</TableHead>
          <TableHead className="h-7 px-2 text-right text-xs">targets</TableHead>
          <TableHead className="h-7 px-2 text-right text-xs">contacted</TableHead>
          <TableHead className="h-7 px-2 text-right text-xs">accepted</TableHead>
          <TableHead className="h-7 px-2 text-right text-xs">replied</TableHead>
          <TableHead className="h-7 px-2 text-right text-xs">top score</TableHead>
          <TableHead className="h-7 px-2 text-xs" />
        </TableRow>
      </TableHeader>
      <TableBody>
        {payload.campaigns.map((campaign) => (
          <TableRow key={campaign.campaignId} data-campaign={campaign.campaignId}>
            <TableCell className="px-2 py-1">
              <MediaCell kind="company" mediaKey={campaign.companyMediaKey} label={campaign.company} />
            </TableCell>
            <TableCell className="px-2 py-1">{campaign.roleTitle}</TableCell>
            <TableCell className="px-2 py-1">
              <Chip label={campaign.status} kind={`status-${campaign.status}`} />
            </TableCell>
            <TableCell className="px-2 py-1 text-right tabular-nums">{formatCount(campaign.targets)}</TableCell>
            <TableCell className="px-2 py-1 text-right tabular-nums">{formatCount(campaign.contacted)}</TableCell>
            <TableCell className="px-2 py-1 text-right tabular-nums">{formatCount(campaign.accepted)}</TableCell>
            <TableCell className="px-2 py-1 text-right tabular-nums">{formatCount(campaign.replied)}</TableCell>
            <TableCell className="px-2 py-1 text-right tabular-nums">
              {campaign.topScore === null ? '—' : formatCount(campaign.topScore)}
            </TableCell>
            <TableCell className="px-2 py-1">
              <Button
                type="button"
                variant="link"
                size="sm"
                className="link h-auto p-0 text-xs"
                data-open-campaign={campaign.campaignId}
                onClick={() => onOpen(campaign.campaignId)}
              >
                detail
              </Button>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
