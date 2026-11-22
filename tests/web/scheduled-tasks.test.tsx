// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { TaskRow } from '@/components/TaskRow';
import { ScheduledTaskList, ScheduledTasksSection } from '@/views/ScheduledTasks';
import SettingsHub from '@/views/SettingsHub';
import YourData from '@/views/YourData';
import { describeSchedule, routineTitle, taskCounter, taskStep } from '@/lib/scheduled';
import { toneFor } from '@/lib/status-tone';
import type { EndpointResult } from '@/lib/api';
import type { MePayload, ScheduledPayload, ScheduledTaskRow } from '../../src/shared/api-contract';

const NOW = new Date('2026-11-21T12:00:00.000Z');
const task = (over: Partial<ScheduledTaskRow> = {}): ScheduledTaskRow => ({
  id: 'tsk_1', routine: 'daily_briefing', schedule: { kind: 'daily', hour: 9, minute: 0 }, enabled: true, createdBy: 'claude', lastRunAt: null,
  nextRunAt: '2026-11-22T09:00:00.000Z', state: 'waiting', latest: null, recent: { ok: 0, total: 0, window: 15 }, ...over,
});
const run = (over: Partial<NonNullable<ScheduledTaskRow['latest']>> = {}): NonNullable<ScheduledTaskRow['latest']> => ({
  status: 'ok', startedAt: '2026-11-21T09:00:00.000Z', endedAt: '2026-11-21T09:01:00.000Z', summary: null, error: null, attempt: 1, retryAt: null, ...over,
});

afterEach(cleanup);

describe('scheduled helpers', () => {
  it('names the routine and writes the schedule', () => {
    expect(routineTitle('daily_briefing')).toBe('Daily briefing');
    expect(routineTitle('some_new_routine')).toBe('Some new routine');
    expect(describeSchedule({ kind: 'daily', hour: 9, minute: 0 })).toBe('Daily at 9:00 am');
    expect(describeSchedule({ kind: 'daily', hour: 17, minute: 30, weekdaysOnly: true })).toBe('Weekdays at 5:30 pm');
    expect(describeSchedule({ kind: 'daily', hour: 0, minute: 5 })).toBe('Daily at 12:05 am');
    expect(describeSchedule({ kind: 'daily', hour: 12, minute: 0 })).toBe('Daily at 12:00 pm');
  });

  it('writes the step line for each state', () => {
    expect(taskStep(task({ state: 'running', latest: run({ status: 'running', endedAt: null, attempt: 2 }) }), NOW)).toBe('Started 3 hours ago, attempt 2');
    expect(taskStep(task({ state: 'done', latest: run({ summary: 'Drafted 3 messages' }) }), NOW)).toBe('Drafted 3 messages · 3 hours ago');
    expect(taskStep(task({ state: 'failed', latest: run({ status: 'failed', error: 'Browser was busy' }) }), NOW)).toBe('Browser was busy · 3 hours ago');
    expect(taskStep(task(), NOW)).toBe('Has not run yet, first run in 21 hours');
    expect(taskStep(task({ latest: run({ status: 'delayed', retryAt: '2026-11-21T12:30:00.000Z' }) }), NOW)).toBe('Waiting to retry in 30 minutes');
    expect(taskStep(task({ latest: run() }), NOW)).toBe('Next run in 21 hours');
  });

  it('builds the 12/15 counter from real runs, or null with none', () => {
    expect(taskCounter(task())).toBeNull();
    expect(taskCounter(task({ recent: { ok: 12, total: 15, window: 15 } }))).toEqual({ done: 12, total: 15, label: '12 of the last 15 finished runs succeeded' });
    expect(taskCounter(task({ recent: { ok: 1, total: 1, window: 15 } }))!.label).toBe('1 of the last 1 finished run succeeded');
  });

  it('has a tone for each state', () => {
    expect(toneFor('status-running')).toBe('bg-violet-soft text-violet-ink');
    expect(toneFor('status-done')).toBe('bg-mint-soft text-mint-ink');
    expect(toneFor('status-failed')).toBe('bg-coral-soft text-coral-ink');
    expect(toneFor('status-waiting')).toBe('bg-sun-soft text-sun-ink');
  });
});

describe('TaskRow', () => {
  it.each([['running', 'Running'], ['done', 'Done'], ['failed', 'Failed'], ['waiting', 'Waiting']] as const)('renders the %s state with a glyph, title, step and counter', (state, word) => {
    const { container } = render(<ul><TaskRow state={state} title="Daily briefing" step="A step line" done={12} total={15} counterLabel="12 of 15" /></ul>);
    const row = container.querySelector('li')!;
    expect(row.getAttribute('data-task-state')).toBe(state);
    expect(row.querySelector(`[data-glyph="${state}"]`)).not.toBeNull();
    expect(row.querySelector('[data-glyph]')!.getAttribute('aria-hidden')).toBe('true');
    expect(within(row).getByText('Daily briefing')).toBeTruthy();
    expect(within(row).getByText('A step line')).toBeTruthy();
    expect(row.querySelector('.sr-only')!.textContent).toBe(word);
    expect(row.querySelector('[data-task-count]')!.textContent).toContain('/15');
    // Read-only: nothing to press.
    expect(row.querySelector('button, a, input')).toBeNull();
  });

  it('only the running state carries the pixel loader', () => {
    const running = render(<ul><TaskRow state="running" title="T" step="s" /></ul>);
    expect(running.container.querySelector('[data-pixel-loader]')).not.toBeNull();
    cleanup();
    const done = render(<ul><TaskRow state="done" title="T" step="s" /></ul>);
    expect(done.container.querySelector('[data-pixel-loader]')).toBeNull();
  });

  it('reads n/a with no counter, and compact drops the pill', () => {
    const full = render(<ul><TaskRow state="done" title="T" step="s" /></ul>);
    expect(full.container.querySelector('[data-task-count]')!.textContent).toBe('n/a');
    expect(full.container.querySelectorAll('[aria-hidden="true"]').length).toBeGreaterThan(1);
    const fullPill = full.container.querySelectorAll('li > span[aria-hidden="true"]').length;
    cleanup();
    const compact = render(<ul><TaskRow state="done" title="T" step="s" compact /></ul>);
    expect(compact.container.querySelectorAll('li > span[aria-hidden="true"]').length).toBe(fullPill - 1);
  });
});

describe('ScheduledTaskList', () => {
  it('shows the empty state with no create button', () => {
    render(<ScheduledTaskList tasks={[]} now={NOW} />);
    expect(screen.getByText('Nothing is scheduled')).toBeTruthy();
    expect(screen.getByText(/Ask Claude to schedule/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows one row per task with the schedule and the counter', () => {
    render(<ScheduledTaskList tasks={[task({ state: 'done', latest: run({ summary: 'Checked 4 people' }), recent: { ok: 12, total: 15, window: 15 } }), task({ id: 'tsk_2', routine: 'reply_review', state: 'failed', latest: run({ status: 'failed', error: 'Not signed in' }) })]} now={NOW} />);
    const list = screen.getByRole('list', { name: 'Scheduled tasks' });
    const rows = list.querySelectorAll('li');
    expect(rows).toHaveLength(2);
    expect(within(rows[0] as HTMLElement).getByText('Daily briefing')).toBeTruthy();
    expect(within(rows[0] as HTMLElement).getByText('Daily at 9:00 am')).toBeTruthy();
    expect(rows[0]!.querySelector('[data-task-count]')!.textContent).toContain('/15');
    expect(rows[1]!.getAttribute('data-task-state')).toBe('failed');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('hides paused tasks', () => {
    render(<ScheduledTaskList tasks={[task({ id: 'tsk_paused', enabled: false }), task({ id: 'tsk_live' })]} now={NOW} />);
    expect(screen.getByRole('list', { name: 'Scheduled tasks' }).querySelectorAll('li')).toHaveLength(1);
  });
});

describe('ScheduledTasksSection', () => {
  const result = (over: Partial<EndpointResult<ScheduledPayload>>): EndpointResult<ScheduledPayload> => ({ data: null, error: null, loading: false, reload: () => {}, ...over }) as EndpointResult<ScheduledPayload>;

  it('is a labelled section that says it is read-only', () => {
    render(<ScheduledTasksSection now={NOW} result={result({ data: { generatedAt: NOW.toISOString(), tasks: [] } })} />);
    const section = screen.getByRole('region', { name: 'Scheduled tasks' });
    expect(within(section).getByRole('heading', { name: 'Scheduled tasks' })).toBeTruthy();
    expect(section.textContent).toContain('Read-only');
    expect(within(section).getByText('Nothing is scheduled')).toBeTruthy();
  });

  it('shows a skeleton while loading and a reload button on error', () => {
    const loading = render(<ScheduledTasksSection now={NOW} result={result({ loading: true })} />);
    expect(loading.container.querySelector('[aria-busy="true"]')).not.toBeNull();
    cleanup();
    const reload = vi.fn();
    render(<ScheduledTasksSection now={NOW} result={result({ error: 'HTTP 500', reload })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reload tasks' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('Settings and Your data show the tasks', () => {
  const SETTINGS = {
    invitesPerDay: 10, invitesPerWeek: 40, messagesPerDay: 25, minDelayMs: 3000, maxDelayMs: 9000, noteMaxChars: 300, messageMaxChars: 1900,
    quietHoursEnabled: false, quietHoursStartHour: 22, quietHoursEndHour: 7, timezone: 'UTC', followUpAfterDays: 7,
    maxInvitesPerCampaignPerDay: 0, maxMessagesPerCampaignPerDay: 0, dailyGoalApplied: 5, dailyGoalInvites: 15, dailyGoalMessages: 5,
  };
  const ME: MePayload = {
    profile: null, files: [], resumeFiles: [],
    stored: { people: 1, campaigns: 1, jobs: 1, messagesSent: 0, interactions: 1, approvals: 0, variants: 0, scheduledTasks: 1, firstActivityAt: null, lastActivityAt: null },
    customPrompts: [], connections: { mcpClients: [], dashboardToken: false, linkedinBrowserProfile: false }, logs: [], backups: { count: 0, bytes: 0 },
    locations: { data: '/d', jobhunt: '/j' },
  };
  let methods: string[];
  beforeEach(() => {
    methods = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      methods.push(`${init?.method ?? 'GET'} ${String(input)}`);
      const url = String(input);
      if (url.startsWith('/api/settings')) return new Response(JSON.stringify({ settings: SETTINGS, pacing: { rows: [] } }), { status: 200 });
      if (url.startsWith('/api/scheduled')) return new Response(JSON.stringify({ generatedAt: NOW.toISOString(), tasks: [task({ state: 'done', latest: run({ summary: 'Checked 4 people' }), recent: { ok: 12, total: 15, window: 15 } })] }), { status: 200 });
      if (url.startsWith('/api/me')) return new Response(JSON.stringify(ME), { status: 200 });
      return new Response('{}', { status: 404 });
    }));
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('Settings > Limits lists the scheduled tasks under the form with one GET and nothing else', async () => {
    render(<SettingsHub reloadKey={0} />);
    await screen.findByLabelText('Invites per day');
    const section = await screen.findByRole('region', { name: 'Scheduled tasks' });
    expect(await within(section).findByText('Daily briefing')).toBeTruthy();
    expect(methods.filter((m) => m.includes('/api/scheduled'))).toEqual(['GET /api/scheduled']);
    expect(within(section).queryByRole('button')).toBeNull();
    // The form is still all there.
    expect(screen.getByRole('button', { name: 'Save settings' })).toBeTruthy();
  });

  it('Your data shows compact rows under the stored count and keeps the existing row', async () => {
    render(<SettingsHub reloadKey={0} />);
    await screen.findByLabelText('Invites per day');
    await screen.findByText('Daily briefing');
    fireEvent.click(screen.getByRole('button', { name: 'Your data' }));
    // The Limits pane is hidden now, so only the Your data list is in the accessible tree.
    const compact = await screen.findByRole('list', { name: 'Scheduled tasks' });
    expect(within(compact).getByText('Daily briefing')).toBeTruthy();
    expect(screen.getAllByRole('list', { name: 'Scheduled tasks', hidden: true })).toHaveLength(2);
    expect(methods.filter((m) => m.includes('/api/scheduled'))).toHaveLength(1);
  });

  it('YourData with no tasks loaded shows no list and keeps its count', () => {
    render(<YourData payload={ME} />);
    expect(screen.queryByRole('list', { name: 'Scheduled tasks' })).toBeNull();
    expect(screen.getByText(/Scheduled tasks/)).toBeTruthy();
  });
});
