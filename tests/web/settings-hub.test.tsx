// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import SettingsHub from '@/views/SettingsHub';

const SETTINGS = {
  invitesPerDay: 10, invitesPerWeek: 40, messagesPerDay: 25, minDelayMs: 3000, maxDelayMs: 9000, noteMaxChars: 300, messageMaxChars: 1900,
  quietHoursEnabled: false, quietHoursStartHour: 22, quietHoursEndHour: 7, timezone: 'UTC', followUpAfterDays: 7,
  maxInvitesPerCampaignPerDay: 0, maxMessagesPerCampaignPerDay: 0, dailyGoalApplied: 5, dailyGoalInvites: 15, dailyGoalMessages: 5,
};
const USAGE = {
  range: 'today',
  claude: { calls: 2, noUsage: 0, inputTokens: 1000, outputTokens: 200, cacheTokens: 5000, costUsd: 0.08, byPurpose: [] },
  mcp: { calls: 10, sentTokensEst: 400, returnedTokensEst: 9000, topTools: [], definitionsTokensEst: null },
  browser: { heldMs: 5000, waitedMs: 0, slowest: [] },
  dashboard: [],
};

let fetched: string[];
beforeEach(() => {
  fetched = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = String(input);
    fetched.push(url);
    if (url.startsWith('/api/settings')) return new Response(JSON.stringify({ settings: SETTINGS, pacing: { rows: [] } }), { status: 200 });
    if (url.startsWith('/api/usage')) return new Response(JSON.stringify(USAGE), { status: 200 });
    if (url.startsWith('/api/variants')) return new Response(JSON.stringify({ variants: [] }), { status: 200 });
    return new Response('{}', { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('SettingsHub', () => {
  it('opens on Limits and does not load usage or variants until they are opened', async () => {
    render(<SettingsHub reloadKey={0} />);
    await screen.findByLabelText('Invites per day');
    expect(fetched.some((url) => url.startsWith('/api/usage') || url.startsWith('/api/variants'))).toBe(false);
  });

  it('shows the tokens under Usage & tokens, in blocks', async () => {
    render(<SettingsHub reloadKey={0} />);
    await screen.findByLabelText('Invites per day');
    fireEvent.click(screen.getByRole('button', { name: 'Usage & tokens' }));
    await screen.findByText('Claude drafting');
    expect(fetched).toContain('/api/usage?range=today');
    expect(document.querySelector('[data-block="mcp"]')?.textContent).toContain('~9.0k tokens');
  });

  it('keeps a half-edited form when you look at Usage and come back', async () => {
    render(<SettingsHub reloadKey={0} />);
    const invites = (await screen.findByLabelText('Invites per day')) as HTMLInputElement;
    fireEvent.change(invites, { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Usage & tokens' }));
    await screen.findByText('Claude drafting');
    fireEvent.click(screen.getByRole('button', { name: 'Limits' }));
    await waitFor(() => expect((screen.getByLabelText('Invites per day') as HTMLInputElement).value).toBe('7'));
  });

  it('marks the pressed section', async () => {
    render(<SettingsHub reloadKey={0} />);
    await screen.findByLabelText('Invites per day');
    expect(screen.getByRole('button', { name: 'Limits' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Variants' }));
    expect(screen.getByRole('button', { name: 'Variants' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Limits' }).getAttribute('aria-pressed')).toBe('false');
  });
});

describe('SettingsHub prompts section', () => {
  it('has a Prompts section that loads only when opened', async () => {
    const original = globalThis.fetch;
    const seen: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      seen.push(String(input));
      if (String(input).startsWith('/api/prompts')) return new Response(JSON.stringify({ maxChars: 4000, prompts: [{ id: 'style', title: 'Writing style', usedFor: 'Everything.', defaultText: 'Short.', text: 'Short.', customized: false, locked: 'Locked.' }] }), { status: 200 });
      return original(input, init);
    }));
    render(<SettingsHub reloadKey={0} />);
    await screen.findByLabelText('Invites per day');
    expect(seen.some((url) => url.startsWith('/api/prompts'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Prompts' }));
    expect(await screen.findByRole('textbox', { name: 'Writing style' })).toBeTruthy();
  });
});

describe('SettingsHub section order', () => {
  it('puts the things you tune before the read-only numbers: Limits, Prompts, Variants, Themes, Usage & tokens, then Your data', async () => {
    render(<SettingsHub reloadKey={0} />);
    await screen.findByLabelText('Invites per day');
    const names = [...screen.getByRole('group', { name: 'Settings section' }).querySelectorAll('button')].map((b) => b.textContent);
    expect(names).toEqual(['Limits', 'Prompts', 'Variants', 'Themes', 'Usage & tokens', 'Your data']);
  });

  it('wraps every section tab into visible phone rows instead of hiding labels behind a scroll cue', async () => {
    render(<SettingsHub reloadKey={0} />);
    await screen.findByLabelText('Invites per day');
    const group = screen.getByRole('group', { name: 'Settings section' });
    // The shared scrollable Segmented stays as it is on desktop; only this usage wraps on a phone.
    expect(group.className).toContain('max-md:!flex-wrap');
    expect(group.className).toContain('max-md:!overflow-visible');
    const buttons = [...group.querySelectorAll('button')];
    expect(buttons.map((button) => button.textContent)).toEqual(['Limits', 'Prompts', 'Variants', 'Themes', 'Usage & tokens', 'Your data']);
    // Compact phone padding keeps three labels per row; the coarse-pointer height never drops below 44px.
    for (const button of buttons) {
      expect(button.className).toContain('max-md:!px-2');
      expect(button.className).toContain('pointer-coarse:h-11');
    }
  });

  it('demotes Usage & tokens and Your data into a phone-only Advanced subsection', async () => {
    render(<SettingsHub reloadKey={0} />);
    await screen.findByLabelText('Invites per day');
    const group = screen.getByRole('group', { name: 'Settings section' });
    // Desktop markup/order unchanged: all six tabs stay in one group, in order.
    const buttons = [...group.querySelectorAll('button')].map((b) => b.textContent);
    expect(buttons).toEqual(['Limits', 'Prompts', 'Variants', 'Themes', 'Usage & tokens', 'Your data']);
    // Phone-only subtle label separating the read-only tabs: hidden on desktop, shown on phones.
    const advanced = screen.getByText('Advanced');
    expect(advanced.className).toContain('max-md:block');
    expect(advanced.className).toContain('hidden');
    // The read-only tabs are demoted on phones.
    const usage = screen.getByRole('button', { name: 'Usage & tokens' });
    const you = screen.getByRole('button', { name: 'Your data' });
    expect(usage.className).toContain('max-md:opacity-60');
    expect(you.className).toContain('max-md:opacity-60');
  });
});
