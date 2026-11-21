// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import YourData from '@/views/YourData';
import SettingsHub from '@/views/SettingsHub';
import type { MePayload } from '../../src/shared/api-contract';

const ME: MePayload = {
  profile: { headline: 'Junior developer', summary: 'CS grad who likes Rust.', skills: ['Rust', 'TypeScript'], targetRoles: ['Backend developer'], proofPoints: ['Lighthouse 69 to 99'], location: 'Edmonton', links: ['https://example.com/me'], updatedAt: '2026-11-01T00:00:00.000Z' },
  files: [
    { name: 'application-data.md', purpose: 'Facts reused to fill job applications', bytes: 120, modifiedAt: '2026-11-02T00:00:00.000Z', text: 'Work authorization: Canadian citizen' },
    { name: 'job-history.md', purpose: 'Log of jobs seen and applied to', bytes: 148277, modifiedAt: '2026-11-19T00:00:00.000Z', text: null },
  ],
  resumeFiles: ['cv.pdf', 'cv.tex'],
  stored: { people: 120, campaigns: 6, jobs: 522, messagesSent: 53, interactions: 900, approvals: 70, variants: 3, scheduledTasks: 0, firstActivityAt: '2026-10-20T00:00:00.000Z', lastActivityAt: '2026-11-20T00:00:00.000Z' },
  customPrompts: ['first_message'],
  connections: { mcpClients: ['claude', 'codex'], dashboardToken: true, linkedinBrowserProfile: true },
  logs: [{ name: 'usage.log', bytes: 2048 }],
  backups: { count: 40, bytes: 5_000_000 },
  locations: { data: '/home/me/.local/share/linkedin-mcp', jobhunt: '/home/me/.jobhunt' },
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('YourData', () => {
  it('shows the saved profile', () => {
    render(<YourData payload={ME} />);
    expect(screen.getByText('Junior developer')).toBeTruthy();
    expect(screen.getByText('CS grad who likes Rust.')).toBeTruthy();
    expect(screen.getByText('Rust')).toBeTruthy();
    expect(screen.getByText('Edmonton')).toBeTruthy();
  });

  it('says so when there is no saved profile', () => {
    render(<YourData payload={{ ...ME, profile: null }} />);
    expect(screen.getByText(/No profile saved yet/)).toBeTruthy();
  });

  it('lists the files, with contents behind a toggle for the short ones and only a size for the long ones', () => {
    render(<YourData payload={ME} />);
    const short = screen.getByText('application-data.md').closest('details')!;
    expect(within(short).getByText(/Canadian citizen/)).toBeTruthy();
    const long = screen.getByText('job-history.md').closest('li')!;
    expect(long.querySelector('details')).toBeNull();
    expect(long.textContent).toContain('145 KB');
    expect(screen.getByText('cv.tex')).toBeTruthy();
  });

  it('shows what is stored, who is connected, and says secrets are never shown', () => {
    render(<YourData payload={ME} />);
    expect(screen.getByText('522')).toBeTruthy();
    expect(screen.getByText('claude')).toBeTruthy();
    expect(screen.getByText('codex')).toBeTruthy();
    expect(screen.getByText(/keys and cookies are never shown/i)).toBeTruthy();
    expect(screen.getByText('/home/me/.jobhunt')).toBeTruthy();
    expect(screen.getByText(/first_message/)).toBeTruthy();
  });
});

describe('Settings > Your data', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      const url = String(input);
      if (url.startsWith('/api/me')) return new Response(JSON.stringify(ME), { status: 200 });
      if (url.startsWith('/api/settings')) return new Response(JSON.stringify({ settings: {}, pacing: { rows: [] } }), { status: 200 });
      return new Response('{}', { status: 404 });
    }));
  });

  it('adds a Your data section that loads only when opened', async () => {
    render(<SettingsHub reloadKey={0} />);
    expect((fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.some((c) => String(c[0]).startsWith('/api/me'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Your data' }));
    await screen.findByText('Junior developer');
  });
});
