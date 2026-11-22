// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import Board from '@/views/Board';
import People from '@/views/People';
import Shell from '@/components/Shell';
import { boardSummary } from '@/lib/board';
import { goalFraction, goalState } from '@/lib/goals';
import { ringColorFor } from '@/lib/status-tone';
import type { JobPayload, JobsPayload, PeoplePayload, PersonPayload } from '../../src/shared/api-contract';

afterEach(cleanup);

const NOW = new Date('2026-11-21T12:00:00.000Z');
const daysAgo = (n: number): string => new Date(NOW.getTime() - n * 86_400_000).toISOString();

const job = (id: string, status: string, over: Partial<JobPayload> = {}): JobPayload => ({
  id, title: `Role ${id}`, company: 'Acme', location: 'Edmonton', workplaceType: 'hybrid', url: '', postedText: '2 days ago',
  postedAt: daysAgo(30), status, previousStatus: null, interviewAt: null, appliedAt: null, mediaKey: null,
  campaignId: null, fit: 72, contacted: 0, accepted: 0, replied: 0, ...over,
} as JobPayload);

const jobs: JobPayload[] = [
  job('c1', 'campaign_started'),
  job('c2', 'campaign_started'),
  job('a-stale', 'applied', { appliedAt: daysAgo(12), stageAt: daysAgo(12) }),
  job('a-fresh', 'applied', { appliedAt: daysAgo(2), stageAt: daysAgo(2) }),
  job('a-replied', 'applied', { appliedAt: daysAgo(40), stageAt: daysAgo(40), replied: 1 }),
  job('p1', 'phone_screen', { stageAt: daysAgo(30) }),
  job('o1', 'offer'),
  job('new', 'new'),
  job('gone', 'rejected'),
  job('old', 'skipped', { previousStatus: 'applied' }),
];

describe('boardSummary', () => {
  it('counts only what the columns show, splits the first stage from the rest, and uses the card staleness rule', () => {
    expect(boardSummary(jobs, NOW)).toEqual({ open: 7, first: 2, later: 5, stale: 1 });
  });

  it('is all zeros for an empty board', () => {
    expect(boardSummary([], NOW)).toEqual({ open: 0, first: 0, later: 0, stale: 0 });
  });

  it('the strip on the Board shows the same numbers as the columns', () => {
    const html = renderToStaticMarkup(<Board payload={{ jobs } as JobsPayload} onOpenJob={() => {}} now={NOW} />);
    const stat = (label: string): string => new RegExp(`data-board-stat="${label}"[^>]*>(?:<[^>]+>)*?<b[^>]*>(\\d+)</b>`).exec(html)?.[1] ?? 'missing';
    expect(stat('open application' + 's')).toBe('7');
    expect(stat('campaign started')).toBe('2');
    // The strip does not repeat what the first two numbers already say.
    expect(html).not.toContain('applied or later');
    expect(stat('stale')).toBe('1');
    // The column headings agree with the strip.
    const columns = [...html.matchAll(/<h2[^>]*data-stage-heading="[a-z_]+"[^>]*>[^<]*<span[^>]*>(\d+)<\/span>/g)].map((m) => Number(m[1]));
    expect(columns).toEqual([2, 3, 1, 0, 1]);
    expect(columns.reduce((a, b) => a + b, 0)).toBe(7);
  });

  it('the strip follows the board search, like the columns do', () => {
    const html = renderToStaticMarkup(<Board payload={{ jobs: [job('a', 'applied'), job('b', 'onsite', { company: 'Globex' })] } as JobsPayload} onOpenJob={() => {}} now={NOW} />);
    expect(html).toContain('data-board-summary');
    expect(html).toMatch(/data-board-stat="open applications"[^>]*>(?:<[^>]+>)*?<b[^>]*>2</);
  });
});

describe('goal state', () => {
  it('is idle at zero, under way below the goal, done at or above it', () => {
    expect(goalState(0, 5)).toBe('idle');
    expect(goalState(4, 5)).toBe('progress');
    expect(goalState(5, 5)).toBe('done');
    expect(goalState(7, 5)).toBe('done');
    expect(goalFraction(7, 5)).toBe(1);
    expect(goalFraction(2, 4)).toBe(0.5);
  });

  it('the header marks a met goal with a check and a spoken note, and the others without', () => {
    const html = renderToStaticMarkup(
      <Shell tab="board" onTab={() => {}} needCount={0} generatedAt={null} onRefresh={() => {}} theme="system" onTheme={() => {}}
        goals={{ applied: { value: 5, goal: 5 }, invites: { value: 3, goal: 15 }, messages: { value: 0, goal: 5 } }} nextInterview={null}>
        <p>body</p>
      </Shell>,
    );
    expect(html).toMatch(/data-ring="applied" data-goal="done"/);
    expect(html).toMatch(/data-ring="invites" data-goal="progress"/);
    expect(html).toMatch(/data-ring="messages" data-goal="idle"/);
    expect(html.match(/goal-check/g)).toHaveLength(1);
    expect(html.match(/goal met/g)).toHaveLength(1);
    expect(html).toContain('5 / 5');
  });
});

describe('avatar status ring', () => {
  it('uses the status pill hue, a quiet neutral for not reached out, and nothing for new or unknown', () => {
    expect(ringColorFor('messaged')).toBe('var(--jh-violet)');
    expect(ringColorFor('requested')).toBe('var(--jh-sky)');
    expect(ringColorFor('connected')).toBe('var(--jh-mint)');
    expect(ringColorFor('not_reached_out')).toContain('--jh-ink-muted');
    expect(ringColorFor('new')).toBeNull();
    expect(ringColorFor(null)).toBeNull();
    expect(ringColorFor('something_else')).toBeNull();
  });
});

const person = (id: string, status: string | null, name = id): PersonPayload => ({
  id, name, headline: 'Engineer', company: 'Acme', profileUrl: `https://example.test/${id}`, degree: 2, relationship: 'none',
  discoveredAt: '2026-01-02T00:00:00.000Z', status, score: 50, mediaKey: null, campaignId: null, campaignCompany: null, campaignRole: null,
} as unknown as PersonPayload);

describe('People polish', () => {
  const payload: PeoplePayload = { people: [person('p1', 'messaged', 'Ada'), person('p2', 'new', 'Bo'), person('p3', 'requested', 'Cy')] };

  it('rings the avatars of people who have been reached and leaves new people bare', () => {
    render(<People payload={payload} onOpen={() => {}} />);
    const ringOf = (id: string): string | null => document.querySelector(`tr[data-person="${id}"] [data-media="person"]`)?.getAttribute('style') ?? null;
    expect(ringOf('p1')).toContain('--jh-violet');
    expect(ringOf('p3')).toContain('--jh-sky');
    expect(ringOf('p2')).toBeNull();
  });

  it('shows an empty state with a Clear filters button that brings the list back', () => {
    render(<People payload={payload} onOpen={() => {}} />);
    fireEvent.change(document.querySelector('[data-filter-search]') as HTMLInputElement, { target: { value: 'zzz-nobody' } });
    expect(document.querySelectorAll('tr[data-person]')).toHaveLength(0);
    expect(screen.getByText('No one matches these filters.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(document.querySelectorAll('tr[data-person]')).toHaveLength(3);
    expect(screen.queryByText('No one matches these filters.')).toBeNull();
  });
});
