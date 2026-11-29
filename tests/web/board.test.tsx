// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render as renderView, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import Board, { JobsList } from '@/views/Board';
import type { JobPayload, JobsPayload } from '../../src/shared/api-contract';

const job = (id: string, status: string, over: Partial<JobPayload> = {}): JobPayload => ({
  id, title: `Role ${id}`, company: 'Acme', location: 'Edmonton', workplaceType: 'hybrid', url: '', postedText: '2 days ago',
  postedAt: '2026-10-10T00:00:00.000Z', status, previousStatus: null, interviewAt: null, appliedAt: null, mediaKey: null,
  campaignId: null, fit: 72, contacted: 0, accepted: 0, replied: 0, ...over,
});

const render = (jobs: JobPayload[]) => renderToStaticMarkup(
  <Board payload={{ jobs } as JobsPayload} onOpenJob={() => {}} />,
);

afterEach(() => { cleanup(); });

describe('Board', () => {
  it('offers a quiet two-mode switcher with Board active', () => {
    const html = render([]);
    expect(html).toContain('aria-label="View"');
    expect(html).toContain('data-view="board"');
    expect(html).toContain('data-view="list"');
    expect(html).toMatch(/data-view="board"[^>]*aria-pressed="true"/);
    expect(html).toMatch(/data-view="list"[^>]*aria-pressed="false"/);
    const pill = /<span[^>]*data-switch-pill[^>]*>/.exec(html)?.[0] ?? '';
    expect(html.match(/data-switch-pill/g)).toHaveLength(1);
    expect(html).toContain('data-switch-value="board"');
    expect(pill).not.toMatch(/shadow(?:-\[|:)/);
    expect(html).toMatch(/data-view="board"[^>]*pointer-coarse:h-11/);
  });

  it('settles one content panel as the view changes', () => {
    renderView(<Board payload={{ jobs: [job('a', 'applied')] } as JobsPayload} onOpenJob={() => {}} />);
    expect(document.querySelector('[data-view-transition]')).toBeTruthy();
    expect(document.querySelector('[data-view-panel="board"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    expect(document.querySelector('[data-view-panel="list"]')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'List' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('announces the top-bar open count as a polite live status', () => {
    const html = render([]);
    expect(html).toMatch(/data-board-open="0"[^>]*role="status"[^>]*aria-live="polite"/);
  });

  it('keeps the top-bar open count in step with board search', () => {
    renderView(<Board payload={{ jobs: [job('a', 'applied'), job('b', 'onsite', { company: 'Globex' })] } as JobsPayload} onOpenJob={() => {}} />);
    expect(screen.getByLabelText('2 open applications')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search jobs'), { target: { value: 'Globex' } });
    expect(screen.getByLabelText('1 open application')).toBeTruthy();
  });

  it('shows the five stage columns with counts, and no New column', () => {
    const html = render([job('a', 'applied'), job('b', 'applied'), job('c', 'onsite')]);
    for (const name of ['Campaign started', 'Applied', 'Phone screen', 'Onsite', 'Offer']) expect(html).toContain(`>${name}<`);
    expect(html).not.toContain('New jobs');
    expect(html.match(/data-stage="/g)).toHaveLength(5);
    expect(html).toMatch(/data-stage="applied"[^>]*>.*?<h2[^>]*>Applied<span[^>]*>2</s);
  });

  it('leaves new and rejected jobs off the board', () => {
    const html = render([job('a', 'applied'), job('n', 'new'), job('r', 'rejected')]);
    expect(html).toContain('Role a');
    expect(html).not.toContain('Role n');
    expect(html).not.toContain('Role r');
  });

  it('gives each card a details button and a clear button with the job title', () => {
    const html = render([job('a', 'applied')]);
    expect(html).toContain('aria-label="Details for Role a"');
    expect(html).toContain('aria-label="Archive Role a"');
  });

  it('makes the phone clear action a filled dark 44px X without changing desktop', () => {
    renderView(<Board payload={{ jobs: [job('a', 'applied')] } as JobsPayload} onOpenJob={() => {}} />);
    const clear = screen.getByRole('button', { name: 'Archive Role a' });
    const classes = clear.className;
    expect(clear.getAttribute('aria-label')).toBe('Archive Role a');
    expect(classes).toContain('rounded-full');
    expect(classes).toMatch(/(?:^|\s)max-md:!?bg-ink(?:\s|$)/);
    expect(classes).toMatch(/(?:^|\s)max-md:!?text-canvas(?:\s|$)/);
    expect(classes).toMatch(/(?:^|\s)max-md:!?h-11(?:\s|$)/);
    expect(classes).toMatch(/(?:^|\s)max-md:!?w-11(?:\s|$)/);
    // Desktop keeps the original quiet icon button; only phones get the filled treatment.
    expect(classes).toContain('h-6 w-6');
    expect(classes).toContain('text-ink-muted');
    expect(clear.querySelector('svg')?.getAttribute('class')).toMatch(/max-md:h-5/);
  });

  it('offers to move a card on, except from Offer', () => {
    const html = render([job('a', 'applied'), job('o', 'offer')]);
    // The arrow is its own aria-hidden icon (it nudges on hover), so the label reads "Move to Phone screen".
    expect(html).toMatch(/Move to Phone screen<svg[^>]*aria-hidden="true"/);
    expect(html.match(/Move to /g)).toHaveLength(1);
  });

  it('words every empty column the same way', () => {
    const html = render([job('a', 'applied')]);
    expect(html).not.toContain('Drag a job here.');
    expect(html.match(/Nothing here/g)).toHaveLength(4);
  });

  it('counts archived jobs in the Archive header', () => {
    const html = render([job('a', 'applied'), job('x', 'skipped', { previousStatus: 'onsite' })]);
    expect(html).toMatch(/Archive<\/b><span[^>]*>1</);
    expect(html).not.toContain('drag a card');
  });

  it('gives the Rejected and Archive disclosure rows a 44px touch target', () => {
    const html = render([job('x', 'skipped'), job('r', 'rejected')]);
    expect(html.match(/aria-expanded="false"[^>]*class="[^"]*min-h-11 w-full/g)).toHaveLength(2);
    expect(html).not.toContain('min-h-10 w-full');
  });

  it('wraps long titles inside the card rather than pushing the buttons out', () => {
    const html = render([job('a', 'applied', { title: 'Principal Staff Distinguished Platform Engineer, Data Infrastructure and Reliability' })]);
    expect(html).toContain('min-w-0');
    expect(html).toContain('shrink-0');
  });

  it('hides the empty Rejected drawer on phones', () => {
    const html = render([job('a', 'applied')]);
    const section = /<section aria-label="Rejected"[^>]*class="([^"]*)"/.exec(html)?.[1] ?? '';
    expect(section).toContain('max-md:hidden');
  });

  it('keeps the Rejected drawer visible on phones when it has rows', () => {
    const html = render([job('r', 'rejected')]);
    const section = /<section aria-label="Rejected"[^>]*class="([^"]*)"/.exec(html)?.[1] ?? '';
    expect(section).not.toContain('max-md:hidden');
  });

  it('mutes but keeps the Fit pill scannable on phones inside board cards', () => {
    const html = render([job('a', 'applied')]);
    expect(html).toMatch(/data-fit="true"[^>]*class="[^"]*max-md:!bg-transparent[^"]*max-md:!text-ink[^"]*max-md:!font-bold/);
  });

  it('shortens the phone stage tabs without losing their full accessible names', () => {
    const html = render([job('a', 'applied')]);
    expect(html).toMatch(/<button[^>]*aria-label="Campaign started 0"[^>]*><span[^>]*>Campaign 0<\/span><\/button>/);
    expect(html).toMatch(/<button[^>]*aria-label="Phone screen 0"[^>]*><span[^>]*>Phone 0<\/span><\/button>/);
  });

  it('fits all five full stage tabs on a phone without sideways scrolling', () => {
    const html = render([]);
    const group = /<div[^>]*role="group"[^>]*aria-label="Stage"[^>]*>/.exec(html)?.[0] ?? '';
    expect(group).toContain('max-md:gap-1');
    const tabs = [...html.matchAll(/<button[^>]*aria-label="(?:Campaign started|Applied|Phone screen|Onsite|Offer) \d+"[^>]*>/g)].map((match) => match[0]);
    expect(tabs).toHaveLength(5);
    for (const tab of tabs) {
      // Tighten the phone-only spacing and type, but keep the 44px touch height on coarse pointers.
      expect(tab).toMatch(/class="[^"]*\bmax-md:!px-2(?:\s|")/);
      expect(tab).not.toContain('max-md:!px-2.5');
      expect(tab).toContain('max-md:text-xs');
      expect(tab).toContain('pointer-coarse:h-11');
      expect(tab).toContain('shrink-0 whitespace-nowrap');
    }
    expect(html).toContain('>Campaign 0</span>');
    expect(html).toContain('>Applied 0</span>');
    expect(html).toContain('>Phone 0</span>');
    expect(html).toContain('>Onsite 0</span>');
    expect(html).toContain('>Offer 0</span>');
  });

  it('keeps the phone top controls to two rows with a short Add button and a full-width search', () => {
    const html = render([]);
    // The spacer would push Add onto its own row between the switch and the search field.
    expect(html).toContain('<span class="flex-1 max-md:hidden"></span>');
    expect(html).toMatch(/<button[^>]*aria-label="Add application"[^>]*><span[^>]*max-md:hidden[^>]*>\+ Add application<\/span><span[^>]*md:hidden[^>]*>\+ Add<\/span><\/button>/);
    expect(html).toMatch(/aria-label="Search jobs"[^>]*class="[^"]*order-last h-11 w-full/);
    renderView(<Board payload={{ jobs: [] } as JobsPayload} onOpenJob={() => {}} />);
    expect(screen.getByRole('button', { name: 'Add application' })).toBeTruthy();
  });

  it('gives phone disclosures a chevron instead of the Show label', () => {
    const html = render([job('x', 'skipped')]);
    expect(html).toContain('data-disclosure-chevron="phone"');
    expect(html).toMatch(/data-disclosure-label="phone"[^>]*class="[^"]*max-md:hidden/);
  });
});

describe('JobsList', () => {
  const list = (jobs: JobPayload[]) => renderToStaticMarkup(<JobsList jobs={jobs} onOpenJob={() => {}} onStage={() => {}} initialFilter="rejected" />);

  it('offers a Rejected filter that shows rejected jobs, with a disabled stage option', () => {
    const html = list([job('a', 'applied'), job('r', 'rejected')]);
    expect(html).toContain('>Rejected<');
    expect(html).toContain('Role r');
    expect(html).not.toContain('Role a');
    expect(html).toMatch(/<option[^>]*value="rejected"[^>]*disabled/);
  });
});


describe('Archive wording', () => {
  it('calls the stage Archived and the empty state an archive, never Cleared', () => {
    const html = renderToStaticMarkup(<JobsList jobs={[job('x', 'skipped', { previousStatus: 'onsite' })]} onOpenJob={() => {}} onStage={() => {}} initialFilter="skipped" />);
    expect(html).toContain('>Archived<');
    expect(html).not.toContain('Cleared');
  });
});
