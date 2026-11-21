import { useState, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { Field } from '@/components/Field';
import { PacingBar } from '@/components/PacingBar';
import { postJson } from '../lib/api';
import type { SettingsPayload } from '../../shared/api-contract';
import { settingsRequest, type SettingsForm } from '@/lib/settings-form';

export interface SettingsProps {
  payload: SettingsPayload;
}

/** A number box that can be empty while typing: clearing it must not snap to 0 under the cursor. */
/** `scale` shows a stored value in a bigger unit (1000 turns milliseconds into seconds). */
function NumField({ value, onChange, min, max, scale = 1, ...rest }: { value: number | ''; onChange: (value: number | '') => void; min: number; max?: number; scale?: number; id?: string; className?: string; 'aria-describedby'?: string }) {
  return (
    <input
      {...rest}
      type="number"
      min={min}
      {...(max === undefined ? {} : { max })}
      aria-invalid={value === '' ? true : undefined}
      {...(scale === 1 ? {} : { step: 0.5 })}
      value={value === '' ? '' : value / scale}
      onChange={(e) => onChange(e.target.value === '' ? '' : Math.round(Number(e.target.value) * scale))}
    />
  );
}

/** One group of settings: what it is on the left, its fields on the right. Groups are divided by a rule, not boxed. */
function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="grid gap-4 py-6 first:pt-0 md:grid-cols-[13rem_minmax(0,1fr)] md:gap-8">
      <div>
        <h2 className="text-base font-extrabold text-ink">{title}</h2>
        {note === undefined ? null : <p className="mt-1 text-[13px] leading-snug text-ink-muted">{note}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

export default function Settings({ payload }: SettingsProps) {
  const { settings, pacing } = payload;
  const [form, setForm] = useState<SettingsForm>({ ...settings });
  // What is stored on the server, so "unsaved" means the form differs from it.
  const [stored, setStored] = useState<SettingsForm>({ ...settings });
  const dirty = JSON.stringify(form) !== JSON.stringify(stored);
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
      setStored({ ...result.settings });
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
    <form onSubmit={(e) => { e.preventDefault(); save(); }} className="surface-card rounded-2xl bg-surface p-5 sm:p-6">
      <div className="divide-y divide-line">
        <Section title="Pacing caps" note="How many invites and messages can go out in a day and in a week.">
          <PacingBar rows={pacingNow.rows} className="mb-5" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Invites per day"><NumField min={1} value={form.invitesPerDay} onChange={(v) => handleInput('invitesPerDay', v)} /></Field>
            <Field label="Invites per week"><NumField min={1} value={form.invitesPerWeek} onChange={(v) => handleInput('invitesPerWeek', v)} /></Field>
            <Field label="Messages per day"><NumField min={1} value={form.messagesPerDay} onChange={(v) => handleInput('messagesPerDay', v)} /></Field>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Max per-campaign per day (invites)" hint="0 means no limit."><NumField min={0} value={form.maxInvitesPerCampaignPerDay} onChange={(v) => handleInput('maxInvitesPerCampaignPerDay', v)} /></Field>
            <Field label="Max per-campaign per day (messages)" hint="0 means no limit."><NumField min={0} value={form.maxMessagesPerCampaignPerDay} onChange={(v) => handleInput('maxMessagesPerCampaignPerDay', v)} /></Field>
          </div>
        </Section>

        <Section title="Daily goals" note="Targets for the rings in the header. A goal of 0 hides the ring.">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {([['dailyGoalApplied', 'Applications per day'], ['dailyGoalInvites', 'Invites per day goal'], ['dailyGoalMessages', 'Messages per day goal']] as const).map(([key, label]) => (
              <Field key={key} label={label}><NumField min={0} value={form[key]} onChange={(v) => handleInput(key, v)} /></Field>
            ))}
          </div>
        </Section>

        <Section title="Send delay & limits" note="A random pause between browser actions, and the longest note or message allowed.">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Shortest pause between actions" unit="seconds"><NumField min={0} scale={1000} value={form.minDelayMs} onChange={(v) => handleInput('minDelayMs', v)} /></Field>
            <Field label="Longest pause between actions" unit="seconds"><NumField min={0} scale={1000} value={form.maxDelayMs} onChange={(v) => handleInput('maxDelayMs', v)} /></Field>
            <Field label="Note limit" unit="characters"><NumField min={1} value={form.noteMaxChars} onChange={(v) => handleInput('noteMaxChars', v)} /></Field>
            <Field label="Message limit" unit="characters"><NumField min={1} value={form.messageMaxChars} onChange={(v) => handleInput('messageMaxChars', v)} /></Field>
          </div>
        </Section>

        <Section title="Quiet hours & follow-up" note="No sends during quiet hours. The timezone also decides where a day starts for the goals and usage.">
          <label className="mb-4 flex w-fit cursor-pointer select-none items-center gap-2.5 rounded-lg text-sm font-semibold text-ink pointer-coarse:min-h-11">
            <input type="checkbox" className="h-4 w-4 cursor-pointer accent-[var(--jh-violet)] pointer-coarse:h-5 pointer-coarse:w-5" checked={form.quietHoursEnabled} onChange={(e) => handleInput('quietHoursEnabled', e.target.checked)} />
            <span>Enable quiet hours</span>
          </label>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Start hour" unit="0-23"><NumField min={0} max={23} value={form.quietHoursStartHour} onChange={(v) => handleInput('quietHoursStartHour', v)} /></Field>
            <Field label="End hour" unit="0-23"><NumField min={0} max={23} value={form.quietHoursEndHour} onChange={(v) => handleInput('quietHoursEndHour', v)} /></Field>
            <Field label="Timezone" hint="Leave empty to use this computer's zone."><input type="text" value={form.timezone || ''} onChange={(e) => handleInput('timezone', e.target.value)} placeholder="host zone" /></Field>
            <Field label="Follow-up after" unit="days"><NumField min={0} value={form.followUpAfterDays} onChange={(v) => handleInput('followUpAfterDays', v)} /></Field>
          </div>
        </Section>
      </div>

      {/* Stays at the bottom of the viewport while you scroll the form. It is always there; what changes is how loud it is. */}
      <div
        data-dirty={dirty ? 'true' : 'false'}
        className="settings-bar sticky bottom-[calc(var(--jh-nav-clear)+0.75rem)] z-10 mt-6 flex items-center justify-between gap-3 rounded-xl border border-line bg-surface-2 px-4 py-2.5"
      >
        <div className="min-w-0 text-[13px]">
          {message === null
            ? (
              <p key={dirty ? 'dirty' : 'clean'} className={`swap-in inline-flex items-center gap-2 ${dirty ? 'font-semibold text-sun-ink' : 'text-ink-muted'}`}>
                {dirty ? <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" /> : null}
                {dirty ? 'You have unsaved changes.' : 'No unsaved changes.'}
              </p>
            )
            : message.kind === 'ok'
              ? <p key="ok" role="status" className="swap-in inline-flex items-center gap-1.5 font-semibold text-mint-ink"><Check className="h-3.5 w-3.5" aria-hidden="true" />{message.text}</p>
              : <p key="err" role="alert" className="swap-in rounded-lg bg-coral-soft px-3 py-1.5 font-semibold text-coral-ink">{message.text}</p>}
        </div>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-violet px-4 py-2 text-sm font-bold text-on-violet hover:bg-violet-ink disabled:opacity-40"
        >
          {saving ? 'Saving…' : 'Save settings'}
        </button>
      </div>
    </form>
  );
}
