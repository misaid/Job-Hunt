// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Shell from '@/components/Shell';
import { FilterBar, type FilterGroup } from '@/components/FilterBar';
import { JobCard } from '@/components/JobCard';
import Board from '@/views/Board';
import People from '@/views/People';
import CampaignDetail from '@/views/CampaignDetail';
import type { CampaignDetailPayload, JobPayload, JobsPayload, PeoplePayload } from '../../src/shared/api-contract';

/** Everything below is the phone layout: a window under 768px. The desktop markup is covered by the other view tests. */
function stubPhone(on: boolean): void {
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({ matches: on && query.includes('767'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn() })));
}
beforeEach(() => { stubPhone(true); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const goals = { applied: { value: 3, goal: 5 }, invites: { value: 12, goal: 15 }, messages: { value: 0, goal: 0 } };
const interview = { jobId: 'j1', title: 'Data Engineer', company: 'Acme', at: '2026-10-29T20:00:00.000Z' };
const shell = (tab: 'board' | 'outreach') => render(
  <Shell tab={tab} onTab={() => {}} needCount={0} generatedAt={null} onRefresh={() => {}} theme="light" onTheme={() => {}} goals={goals} nextInterview={interview}><p>body</p></Shell>,
);

const job = (id: string, over: Partial<JobPayload> = {}): JobPayload => ({
  id, title: `Role ${id}`, company: 'Acme', location: 'Edmonton', workplaceType: 'hybrid', url: '', postedText: '2 days ago',
  postedAt: '2026-10-10T00:00:00.000Z', status: 'applied', previousStatus: null, interviewAt: null, appliedAt: null, mediaKey: null,
  campaignId: null, fit: 72, contacted: 0, accepted: 0, replied: 0, ...over,
});

describe('Phone header', () => {
  it('shows today\'s goals as one line, not three ring tiles, and skips a goal of zero', () => {
    shell('board');
    const line = document.querySelector('[data-phone-goals]') as HTMLElement;
    expect(line).toBeTruthy();
    expect(within(line).getByText('Applied')).toBeTruthy();
    expect(within(line).getByText('3/5')).toBeTruthy();
    expect(within(line).getByText('Invites')).toBeTruthy();
    expect(within(line).queryByText('Messages')).toBeNull();
  });

  it('shows the next interview on Board and leaves it off the other pages', () => {
    shell('board');
    expect(screen.queryByText('Next interview')).toBeTruthy();
    cleanup();
    shell('outreach');
    expect(screen.queryByText('Next interview')).toBeNull();
  });
});

describe('Phone filters', () => {
  const group = (active: string[]): FilterGroup => ({
    key: 'status', label: 'Status', active: new Set(active), onToggle: () => {},
    options: [{ value: 'new', label: 'New', count: 2 }, { value: 'replied', label: 'Replied', count: 1 }],
  });
  const bar = (groups: FilterGroup[], onToggle = vi.fn()) => render(
    <FilterBar search="" onSearchChange={() => {}} searchPlaceholder="Search name, headline, or company…" groups={groups.map((g) => ({ ...g, onToggle }))} matched={3} total={3} noun="people" onClear={() => {}} actions={<button type="button">Export CSV</button>} />,
  );

  it('keeps the chips and the page actions out of the page until Filter is opened', async () => {
    const user = userEvent.setup();
    bar([group([])]);
    expect(screen.getByRole('searchbox', { name: 'Search people' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^New/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Filter/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Filter' });
    expect(within(sheet).getByRole('button', { name: /^New/ })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: 'Export CSV' })).toBeTruthy();
  });

  it('counts the chosen chips on the Filter button and toggles from the sheet', async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    bar([group(['new'])], onToggle);
    expect(screen.getByRole('button', { name: /^Filter/ }).textContent).toContain('1');
    await user.click(screen.getByRole('button', { name: /^Filter/ }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Filter' })).getByRole('button', { name: /^Replied/ }));
    expect(onToggle).toHaveBeenCalledWith('replied');
  });

  it('calls the button Options when the page has no chips to choose', () => {
    bar([]);
    expect(screen.getByRole('button', { name: /^Options/ })).toBeTruthy();
  });
});

describe('Phone board', () => {
  const card = (over: Partial<Parameters<typeof JobCard>[0]> = {}) => render(
    <JobCard job={job('j1')} onOpenJob={() => {}} onClear={() => {}} onAdvance={() => {}} onDrop={() => {}} onHover={() => {}} onReject={() => {}} {...over} />,
  );

  it('moves the destructive actions behind one menu, away from Details', async () => {
    const user = userEvent.setup();
    const onClear = vi.fn();
    const onReject = vi.fn();
    card({ onClear, onReject });
    expect(screen.queryByRole('button', { name: 'Archive Role j1' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mark Role j1 rejected' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Actions for Role j1' }));
    const sheet = await screen.findByRole('dialog', { name: 'Actions for Role j1' });
    await user.click(within(sheet).getByRole('button', { name: /^Mark rejected/ }));
    expect(onReject).toHaveBeenCalledWith('j1');
    await user.click(screen.getByRole('button', { name: 'Actions for Role j1' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Actions for Role j1' })).getByRole('button', { name: /^Archive/ }));
    expect(onClear).toHaveBeenCalledWith('j1');
  });

  it('opens the job from its title and moves it on from a quiet link', async () => {
    const user = userEvent.setup();
    const onOpenJob = vi.fn();
    const onAdvance = vi.fn();
    card({ onOpenJob, onAdvance });
    await user.click(screen.getByRole('button', { name: 'Details for Role j1' }));
    // A fresh card keeps the move in its actions sheet; only a quiet one asks for it on the face.
    await user.click(screen.getByRole('button', { name: 'Actions for Role j1' }));
    expect(onOpenJob).toHaveBeenCalledWith('j1');
    await user.click(screen.getByRole('button', { name: /^Move to Phone screen/ }));
    expect(onAdvance).toHaveBeenCalledWith('j1');
  });

  it('leaves out the Fit pill when a job has no fit', () => {
    card({ job: job('j2', { fit: null }) });
    expect(document.querySelector('[data-fit]')).toBeNull();
  });

  it('adds an application from a sheet behind a single + button', async () => {
    const user = userEvent.setup();
    render(<Board payload={{ jobs: [job('j1')] } as JobsPayload} onOpenJob={() => {}} />);
    expect(screen.queryByRole('textbox', { name: 'Job title' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add application' }));
    const sheet = await screen.findByRole('dialog', { name: 'Add application' });
    expect(within(sheet).getByRole('textbox', { name: 'Job title' })).toBeTruthy();
    expect(within(sheet).getByRole('textbox', { name: 'Company' })).toBeTruthy();
  });

  it('opens search from an icon and shows a stage tab for every stage with its count', async () => {
    const user = userEvent.setup();
    render(<Board payload={{ jobs: [job('j1'), job('j2', { status: 'phone_screen' })] } as JobsPayload} onOpenJob={() => {}} />);
    expect(screen.queryByRole('searchbox', { name: 'Search jobs' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Search jobs' }));
    expect(screen.getByRole('searchbox', { name: 'Search jobs' })).toBeTruthy();
    const stages = within(screen.getByRole('group', { name: 'Stage' }));
    expect(stages.getByRole('button', { name: /Phone screen\s*1/ })).toBeTruthy();
    expect(stages.getAllByRole('button')).toHaveLength(5);
  });
});

describe('Phone people', () => {
  const people = {
    people: [{
      id: 'p1', name: 'Dana Reed', headline: 'Staff Engineer, Payments @ Shopify', company: 'Shopify', profileSlug: 'dana-reed', profileUrl: 'https://www.linkedin.com/in/dana-reed',
      degree: 2, relationship: 'none', location: null, score: 61, status: 'new', campaignId: null, campaignRole: null, campaignCompany: null, mediaKey: null, discoveredAt: '2026-10-14T00:00:00.000Z',
    }],
  } as unknown as PeoplePayload;

  it('puts the headline under the name and drops the LinkedIn icon and chevron from the row', () => {
    render(<People payload={people} onOpen={() => {}} />);
    const row = document.querySelector('[data-person="p1"]') as HTMLElement;
    expect(within(row).getAllByText('Staff Engineer, Payments @ Shopify').length).toBeGreaterThan(0);
    expect(within(row).queryByRole('link', { name: 'Open LinkedIn profile' })).toBeNull();
  });

  it('does not add the company when the headline already says it', () => {
    render(<People payload={people} onOpen={() => {}} />);
    const row = document.querySelector('[data-person="p1"]') as HTMLElement;
    expect(row.textContent).not.toContain('Shopify · Shopify');
    expect(row.textContent).not.toContain('@ Shopify · Shopify');
  });
});

describe('Phone campaign detail', () => {
  const campaign: CampaignDetailPayload = {
    campaign: { id: 'cmp_1', company: 'Acme', roleTitle: 'Data Engineer', status: 'active', archivedAt: null, companyMediaKey: null, targets: 1, contacted: 1, accepted: 1, replied: 0, topScore: 61, jobDescription: '', jobUrl: null, companyUrl: null, companyId: null },
    jobs: [],
    targets: [{
      id: 'p1', personId: 'p1', name: 'Dana Reed', headline: 'Staff Engineer, Payments @ Acme', company: 'Acme', profileSlug: 'dana-reed', profileUrl: 'https://www.linkedin.com/in/dana-reed',
      degree: 2, relationship: 'none', location: null, score: 61, status: 'new', campaignId: 'cmp_1', campaignRole: 'x', campaignCompany: 'Acme', mediaKey: null,
      discoveredAt: '2026-10-14T00:00:00.000Z', targetUpdatedAt: '2026-10-15T00:00:00.000Z', bestJobId: null,
    }],
  };

  it('says the numbers as one line instead of six chips', () => {
    render(<CampaignDetail payload={campaign} onBack={() => {}} onOpenPerson={() => {}} />);
    expect(screen.getByText('1 target · 1 contacted · 1 accepted · 0 replied · top score 61')).toBeTruthy();
    expect(screen.queryByText('1 contacted')).toBeNull();
  });

  it('puts the status and headline under the target name and drops the row LinkedIn icon', () => {
    render(<CampaignDetail payload={campaign} onBack={() => {}} onOpenPerson={() => {}} />);
    const row = document.querySelector('[data-person="p1"]') as HTMLElement;
    expect(within(row).getAllByText('Staff Engineer, Payments @ Acme').length).toBeGreaterThan(0);
    expect(within(row).queryByRole('link', { name: 'Open LinkedIn profile' })).toBeNull();
  });
});
