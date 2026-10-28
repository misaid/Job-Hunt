import { useState } from 'react';
import { Clock3, Info, Moon, MessageSquareText, ShieldCheck, Target, Timer } from 'lucide-react';
import { PacingBar } from '@/components/PacingBar';
import { Card, CardContent } from '@/components/ui/card';
import { postJson } from '../lib/api';
import type { SettingsPayload } from '../../shared/api-contract';
import { formatHour } from '@/lib/format';

export interface SettingsProps {
  payload: SettingsPayload;
}

export default function Settings({ payload }: SettingsProps) {
  const { settings, pacing } = payload;
  const [form, setForm] = useState({ ...settings });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const handleInput = (key: string, value: string | number | boolean) => {
    setForm((prev) => {
      const next: typeof prev = { ...prev, [key]: value };
      if (key === 'minDelayMs' && typeof value === 'number') {
        next.minDelayMs = value;
      }
      return next;
    });
  };

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const result = await postJson<{ settings: typeof settings; pacing: typeof pacing }>('/api/settings', form);
      setForm({ ...result.settings });
      setMessage('Saved.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Failed to save.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900 dark:border-sky-400/20 dark:bg-sky-400/10 dark:text-sky-200">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p>
          Change any cap or limit, then click Save. Writes go through the dashboard server and are validated the same way as the <code className="rounded bg-sky-100 px-1 py-0.5 font-mono dark:bg-sky-400/20">update_settings</code> tool.
        </p>
      </div>

      <form onSubmit={(e) => { e.preventDefault(); save(); }} className="space-y-3">
        <Card className="shadow-sm">
          <CardContent className="p-3.5">
            <h2 className="mb-2.5 flex items-center gap-2 text-sm font-semibold">
              <ShieldCheck className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              Pacing caps
            </h2>
            <PacingBar rows={pacing.rows} />
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">Invites per day</span>
                <input type="number" min={1} className="rounded border px-2 py-1 text-sm tabular-nums" value={form.invitesPerDay} onChange={(e) => handleInput('invitesPerDay', Number(e.target.value || 0))} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">Invites per week</span>
                <input type="number" min={1} className="rounded border px-2 py-1 text-sm tabular-nums" value={form.invitesPerWeek} onChange={(e) => handleInput('invitesPerWeek', Number(e.target.value || 0))} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">Messages per day</span>
                <input type="number" min={1} className="rounded border px-2 py-1 text-sm tabular-nums" value={form.messagesPerDay} onChange={(e) => handleInput('messagesPerDay', Number(e.target.value || 0))} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">Max per-campaign per day (invites)</span>
                <input type="number" min={0} className="rounded border px-2 py-1 text-sm tabular-nums" value={form.maxInvitesPerCampaignPerDay} onChange={(e) => handleInput('maxInvitesPerCampaignPerDay', Number(e.target.value || 0))} />
              </label>
              <label className="flex flex-col gap-1 text-xs sm:col-span-2">
                <span className="text-muted-foreground">Max per-campaign per day (messages)</span>
                <input type="number" min={0} className="rounded border px-2 py-1 text-sm tabular-nums" value={form.maxMessagesPerCampaignPerDay} onChange={(e) => handleInput('maxMessagesPerCampaignPerDay', Number(e.target.value || 0))} />
              </label>
            </div>
          </CardContent>
        </Card>

        <Card className="shadow-sm">
          <CardContent className="p-3.5">
            <h2 className="mb-2.5 flex items-center gap-2 text-sm font-semibold">
              <Target className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              Daily goals
            </h2>
            <p className="mb-2 text-xs text-muted-foreground">Targets for the rings in the header. A goal of 0 hides the ring.</p>
            <div className="grid grid-cols-3 gap-3">
              {([['dailyGoalApplied', 'Applications per day'], ['dailyGoalInvites', 'Invites per day goal'], ['dailyGoalMessages', 'Messages per day goal']] as const).map(([key, label]) => (
                <label key={key} className="flex flex-col gap-1 text-xs">
                  <span className="text-muted-foreground">{label}</span>
                  <input type="number" min={0} step={1} className="rounded border px-2 py-1 text-sm tabular-nums" value={form[key]} onChange={(e) => handleInput(key, Number(e.target.value || 0))} />
                </label>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card className="shadow-sm">
          <CardContent className="p-3.5">
            <h2 className="mb-2.5 flex items-center gap-2 text-sm font-semibold">
              <Timer className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              Send delay & limits
            </h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">Min delay (ms)</span>
                <input type="number" min={0} className="rounded border px-2 py-1 text-sm tabular-nums" value={form.minDelayMs} onChange={(e) => handleInput('minDelayMs', Number(e.target.value || 0))} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">Max delay (ms)</span>
                <input type="number" min={0} className="rounded border px-2 py-1 text-sm tabular-nums" value={form.maxDelayMs} onChange={(e) => handleInput('maxDelayMs', Number(e.target.value || 0))} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">Note limit (chars)</span>
                <input type="number" min={1} className="rounded border px-2 py-1 text-sm tabular-nums" value={form.noteMaxChars} onChange={(e) => handleInput('noteMaxChars', Number(e.target.value || 0))} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">Message limit (chars)</span>
                <input type="number" min={1} className="rounded border px-2 py-1 text-sm tabular-nums" value={form.messageMaxChars} onChange={(e) => handleInput('messageMaxChars', Number(e.target.value || 0))} />
              </label>
            </div>
          </CardContent>
        </Card>

        <Card className="shadow-sm">
          <CardContent className="p-3.5">
            <h2 className="mb-2.5 flex items-center gap-2 text-sm font-semibold">
              <Moon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              Quiet hours & follow-up
            </h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" className="h-4 w-4" checked={form.quietHoursEnabled} onChange={(e) => handleInput('quietHoursEnabled', e.target.checked)} />
                <span>Enable quiet hours</span>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">Start hour</span>
                <input type="number" min={0} max={23} className="rounded border px-2 py-1 text-sm tabular-nums" value={form.quietHoursStartHour} onChange={(e) => handleInput('quietHoursStartHour', Number(e.target.value || 0))} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">End hour</span>
                <input type="number" min={0} max={23} className="rounded border px-2 py-1 text-sm tabular-nums" value={form.quietHoursEndHour} onChange={(e) => handleInput('quietHoursEndHour', Number(e.target.value || 0))} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">Timezone</span>
                <input type="text" className="rounded border px-2 py-1 text-sm" value={form.timezone || ''} onChange={(e) => handleInput('timezone', e.target.value)} placeholder="host zone" />
              </label>
              <label className="flex flex-col gap-1 text-xs sm:col-span-4">
                <span className="text-muted-foreground">Follow-up after (days)</span>
                <input type="number" min={0} className="rounded border px-2 py-1 text-sm tabular-nums" value={form.followUpAfterDays} onChange={(e) => handleInput('followUpAfterDays', Number(e.target.value || 0))} />
              </label>
            </div>
          </CardContent>
        </Card>

        <div className="flex items-center justify-between gap-3">
          <div>
            {message ? <p className="text-xs text-emerald-600 dark:text-emerald-400">{message}</p> : null}
          </div>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background hover:opacity-90 disabled:opacity-40"
          >
            {saving ? 'Saving…' : 'Save settings'}
          </button>
        </div>
      </form>
    </div>
  );
}
