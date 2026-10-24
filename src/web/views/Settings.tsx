import type { ReactNode } from 'react';
import { Clock3, Info, Moon, MessageSquareText, ShieldCheck, Timer } from 'lucide-react';
import { PacingBar } from '@/components/PacingBar';
import { Card, CardContent } from '@/components/ui/card';
import type { SettingsPayload } from '../../shared/api-contract';
import { formatHour } from '@/lib/format';

export interface SettingsProps {
  payload: SettingsPayload;
}

/**
 * The pacing caps and character limits the MCP tools enforce. Read-only by
 * design — this dashboard never writes state.json, so changing a cap goes
 * through update_settings from the AI client, the same place that reads it.
 */
export default function Settings({ payload }: SettingsProps) {
  const { settings, pacing } = payload;

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900 dark:border-sky-400/20 dark:bg-sky-400/10 dark:text-sky-200">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p>
          This view is read-only. Change a cap or limit by calling <code className="rounded bg-sky-100 px-1 py-0.5 font-mono dark:bg-sky-400/20">update_settings</code>{' '}
          from your AI client — the dashboard never writes to state.json.
        </p>
      </div>

      <Card className="shadow-sm">
        <CardContent className="p-3.5">
          <h2 className="mb-2.5 flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Pacing caps
          </h2>
          <PacingBar rows={pacing.rows} />
        </CardContent>
      </Card>

      <Card className="shadow-sm">
        <CardContent className="p-3.5">
          <h2 className="mb-2.5 flex items-center gap-2 text-sm font-semibold">
            <Timer className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Send delay
          </h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <SettingTile icon={<Clock3 className="h-3.5 w-3.5" />} label="min delay" value={`${Math.round(settings.minDelayMs / 1000)}s`} />
            <SettingTile icon={<Clock3 className="h-3.5 w-3.5" />} label="max delay" value={`${Math.round(settings.maxDelayMs / 1000)}s`} />
            <SettingTile icon={<MessageSquareText className="h-3.5 w-3.5" />} label="note limit" value={`${settings.noteMaxChars} chars`} />
            <SettingTile icon={<MessageSquareText className="h-3.5 w-3.5" />} label="message limit" value={`${settings.messageMaxChars} chars`} />
          </div>
        </CardContent>
      </Card>

      <Card className="shadow-sm">
        <CardContent className="p-3.5">
          <h2 className="mb-2.5 flex items-center gap-2 text-sm font-semibold">
            <Moon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Quiet hours
          </h2>
          {settings.quietHoursEnabled ? (
            <p className="text-sm">
              No sends from <span className="font-medium tabular-nums">{formatHour(settings.quietHoursStartHour)}</span> to{' '}
              <span className="font-medium tabular-nums">{formatHour(settings.quietHoursEndHour)}</span>, local time.
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              Disabled — sends are only limited by the pacing caps above, any hour.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function SettingTile({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div className="rounded-lg border bg-muted/40 p-2.5">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-muted-foreground">
        {icon}
        {label}
      </div>
      <div className="mt-1 text-sm font-semibold tabular-nums">{value}</div>
    </div>
  );
}
