import { useState } from 'react';
import { Clock3, Info, Moon, MessageSquareText, ShieldCheck, Target, Timer } from 'lucide-react';
import { PacingBar } from '@/components/PacingBar';
import { Card, CardContent } from '@/components/ui/card';
import { postJson } from '../lib/api';
import type { SettingsPayload } from '../../shared/api-contract';
import { settingsRequest, type SettingsForm } from '@/lib/settings-form';

export interface SettingsProps {
  payload: SettingsPayload;
}

/** A number box that can be empty while typing: clearing it must not snap to 0 under the cursor. */
/** `scale` shows a stored value in a bigger unit (1000 turns milliseconds into seconds). */
function NumField({ value, onChange, min, max, scale = 1 }: { value: number | ''; onChange: (value: number | '') => void; min: number; max?: number; scale?: number }) {
  return (
    <input
      type="number"
      min={min}
      {...(max === undefined ? {} : { max })}
      aria-invalid={value === '' ? true : undefined}
      className="rounded border px-2 py-1 text-sm tabular-nums aria-[invalid=true]:border-coral-ink"
      {...(scale === 1 ? {} : { step: 0.5 })}
      value={value === '' ? '' : value / scale}
      onChange={(e) => onChange(e.target.value === '' ? '' : Math.round(Number(e.target.value) * scale))}
    />
  );
}

export default function Settings({ payload }: SettingsProps) {
  const { settings, pacing } = payload;
  const [form, setForm] = useState<SettingsForm>({ ...settings });
  const [pacingNow, setPacingNow] = useState(pacing);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const handleInput = (key: string, value: string | number | boolean) => {
    setMessage(null);
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const save = async () => {
    setMessage(null);
    const body = settingsRequest(form);
    if (!body.ok) {
      setMessage({ kind: 'error', text: `Enter a number for: ${body.missing.join(', ')}.` });
      return;
    }
    setSaving(true);
    try {
      const result = await postJson<{ settings: typeof settings; pacing: typeof pacing }>('/api/settings', body.settings);
      setForm({ ...result.settings });
      // The caps just changed: the bars above must show them, not the values from page load.
      setPacingNow(result.pacing);
      setMessage({ kind: 'ok', text: 'Saved.' });
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to save.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900 dark:border-sky-400/20 dark:bg-sky-400/10 dark:text-sky-200">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p>
          Change any cap or limit, then click Save. Values are checked before they are stored, the same way as when your assistant changes them.
        </p>
      </div>

      <form onSubmit={(e) => { e.preventDefault(); save(); }} className="space-y-3">
        <Card className="shadow-sm">
          <CardContent className="p-3.5">
            <h2 className="mb-2.5 flex items-center gap-2 text-sm font-semibold">
              <ShieldCheck className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              Pacing caps
            </h2>
            <PacingBar rows={pacingNow.rows} />
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">Invites per day</span>
                <NumField min={1} value={form.invitesPerDay} onChange={(v) => handleInput('invitesPerDay', v)} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">Invites per week</span>
                <NumField min={1} value={form.invitesPerWeek} onChange={(v) => handleInput('invitesPerWeek', v)} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">Messages per day</span>
                <NumField min={1} value={form.messagesPerDay} onChange={(v) => handleInput('messagesPerDay', v)} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">Max per-campaign per day (invites, 0 = no limit)</span>
                <NumField min={0} value={form.maxInvitesPerCampaignPerDay} onChange={(v) => handleInput('maxInvitesPerCampaignPerDay', v)} />
              </label>
              <label className="flex flex-col gap-1 text-xs sm:col-span-2">
                <span className="text-muted-foreground">Max per-campaign per day (messages, 0 = no limit)</span>
                <NumField min={0} value={form.maxMessagesPerCampaignPerDay} onChange={(v) => handleInput('maxMessagesPerCampaignPerDay', v)} />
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
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {([['dailyGoalApplied', 'Applications per day'], ['dailyGoalInvites', 'Invites per day goal'], ['dailyGoalMessages', 'Messages per day goal']] as const).map(([key, label]) => (
                <label key={key} className="flex flex-col gap-1 text-xs">
                  <span className="text-muted-foreground">{label}</span>
                  <NumField min={0} value={form[key]} onChange={(v) => handleInput(key, v)} />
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
                <span className="text-muted-foreground">Shortest pause between actions (seconds)</span>
                <NumField min={0} scale={1000} value={form.minDelayMs} onChange={(v) => handleInput('minDelayMs', v)} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">Longest pause between actions (seconds)</span>
                <NumField min={0} scale={1000} value={form.maxDelayMs} onChange={(v) => handleInput('maxDelayMs', v)} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">Note limit (characters)</span>
                <NumField min={1} value={form.noteMaxChars} onChange={(v) => handleInput('noteMaxChars', v)} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">Message limit (characters)</span>
                <NumField min={1} value={form.messageMaxChars} onChange={(v) => handleInput('messageMaxChars', v)} />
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
                <NumField min={0} max={23} value={form.quietHoursStartHour} onChange={(v) => handleInput('quietHoursStartHour', v)} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">End hour</span>
                <NumField min={0} max={23} value={form.quietHoursEndHour} onChange={(v) => handleInput('quietHoursEndHour', v)} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">Timezone</span>
                <input type="text" className="rounded border px-2 py-1 text-sm" value={form.timezone || ''} onChange={(e) => handleInput('timezone', e.target.value)} placeholder="host zone" />
              </label>
              <label className="flex flex-col gap-1 text-xs sm:col-span-4">
                <span className="text-muted-foreground">Follow-up after (days)</span>
                <NumField min={0} value={form.followUpAfterDays} onChange={(v) => handleInput('followUpAfterDays', v)} />
              </label>
            </div>
          </CardContent>
        </Card>

        <div className="flex items-center justify-between gap-3">
          <div>
            {message === null ? null : message.kind === 'ok'
              ? <p role="status" className="text-xs text-emerald-600 dark:text-emerald-400">{message.text}</p>
              : <p role="alert" className="rounded-lg bg-coral-soft px-3 py-2 text-xs font-semibold text-coral-ink">{message.text}</p>}
          </div>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-xl bg-violet px-3.5 py-2 text-sm font-bold text-on-violet hover:opacity-90 disabled:opacity-40"
          >
            {saving ? 'Saving…' : 'Save settings'}
          </button>
        </div>
      </form>
    </div>
  );
}
