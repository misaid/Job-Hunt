// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import Settings from '@/views/Settings';
import { settingsRequest, type SettingsForm } from '@/lib/settings-form';
import type { SettingsPayload } from '../../src/shared/api-contract';

const SETTINGS = {
  invitesPerDay: 10, invitesPerWeek: 40, messagesPerDay: 25, minDelayMs: 3000, maxDelayMs: 9000, noteMaxChars: 300, messageMaxChars: 1900,
  quietHoursEnabled: false, quietHoursStartHour: 22, quietHoursEndHour: 7, timezone: 'America/Vancouver', followUpAfterDays: 7,
  maxInvitesPerCampaignPerDay: 0, maxMessagesPerCampaignPerDay: 0, dailyGoalApplied: 5, dailyGoalInvites: 15, dailyGoalMessages: 5,
};
const rows = (today: number, cap: number) => [{ kind: 'invite' as const, label: 'connection requests', today, week: today, dailyCap: cap, weeklyCap: 40 }];
const payload: SettingsPayload = { settings: SETTINGS, pacing: { rows: rows(3, 10) } };

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('settingsRequest', () => {
  it('lists the empty number fields and treats an empty timezone as valid', () => {
    const form: SettingsForm = { ...SETTINGS, invitesPerDay: '', dailyGoalMessages: '', timezone: '' };
    expect(settingsRequest(form)).toEqual({ ok: false, missing: ['Invites per day', 'Messages per day goal'] });
    expect(settingsRequest({ ...SETTINGS, timezone: '' })).toMatchObject({ ok: true });
  });
});

describe('Settings form', () => {
  const invites = () => screen.getByLabelText('Invites per day') as HTMLInputElement;

  it('does not snap a cleared number field to 0', () => {
    render(<Settings payload={payload} />);
    fireEvent.change(invites(), { target: { value: '' } });
    expect(invites().value).toBe('');
    expect(invites().getAttribute('aria-invalid')).toBe('true');
  });

  it('refuses to save an empty number and says which one, as an alert', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<Settings payload={payload} />);
    fireEvent.change(invites(), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Invites per day');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows a server error as an alert, not as the green success text', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'invitesPerDay must be a non-negative number' }), { status: 400 })));
    render(<Settings payload={payload} />);
    fireEvent.change(invites(), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('non-negative');
    expect(alert.className).toContain('text-coral-ink');
    expect(alert.className).not.toContain('emerald');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('applies the pacing the server returns, so the bars show the new caps', async () => {
    const saved = { ...SETTINGS, invitesPerDay: 2 };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ settings: saved, pacing: { rows: rows(3, 2) } }), { status: 200 })));
    render(<Settings payload={payload} />);
    expect(screen.getByText(/3\/10 today/)).toBeTruthy();
    fireEvent.change(invites(), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Saved.'));
    expect(screen.getByText(/3\/2 today/)).toBeTruthy();
    expect(screen.queryByText(/3\/10 today/)).toBeNull();
  });

  it('lays the goals out one per row on a narrow screen', () => {
    const { container } = render(<Settings payload={payload} />);
    const goals = screen.getByLabelText('Applications per day').closest('div.grid') as HTMLElement;
    expect(goals.className).toContain('grid-cols-1');
    expect(goals.className).toContain('sm:grid-cols-3');
    void container;
  });

  it('centers number values in the tall phone fields instead of pinning them to the top', () => {
    render(<Settings payload={payload} />);
    for (const label of ['Invites per day', 'Invites per week', 'Messages per day']) {
      const field = screen.getByLabelText(label) as HTMLInputElement;
      expect(field.type).toBe('number');
      expect(field.className).toContain('leading-9');
      expect(field.className).toContain('pointer-coarse:leading-11');
    }
  });
});

describe('Settings save bar', () => {
  const bar = () => document.querySelector('.settings-bar') as HTMLElement;

  it('is not there until something changes, then says so', () => {
    render(<Settings payload={payload} />);
    expect(bar()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save settings' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Invites per day'), { target: { value: '12' } });
    expect(bar().dataset.dirty).toBe('true');
    expect(bar().textContent).toContain('Unsaved changes');
  });

  it('is quiet again once the server has stored the change', async () => {
    const saved = { ...SETTINGS, invitesPerDay: 12 };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ settings: saved, pacing: { rows: rows(3, 12) } }), { status: 200 })));
    render(<Settings payload={payload} />);
    fireEvent.change(screen.getByLabelText('Invites per day'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(bar().dataset.dirty).toBe('false'));
    expect(screen.getByRole('status').textContent).toContain('Saved.');
  });

  it('shows the unit inside the box and keeps the label exactly the field name', () => {
    render(<Settings payload={payload} />);
    const pause = screen.getByLabelText('Shortest pause between actions') as HTMLInputElement;
    expect(pause.value).toBe('3');
    expect(pause.parentElement?.textContent).toContain('seconds');
  });
});
