// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render as renderInteractive, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import Board from '@/views/Board';
import type { JobPayload, JobsPayload } from '../../src/shared/api-contract';

const job = (id: string, status: string, over: Partial<JobPayload> = {}): JobPayload => ({
  id, title: `Role ${id}`, company: 'Acme', location: 'Edmonton', workplaceType: 'hybrid', url: '', postedText: '2 days ago',
  postedAt: '2026-10-10T00:00:00.000Z', status, previousStatus: null, interviewAt: null, appliedAt: '2026-10-10T00:00:00.000Z', mediaKey: null,
  campaignId: null, fit: 72, contacted: 0, accepted: 0, replied: 0, ...over,
});

const render = (jobs: JobPayload[], now?: Date, onNudge?: (job: JobPayload) => boolean) =>
  renderToStaticMarkup(<Board payload={{ jobs } as JobsPayload} onOpenJob={() => {}} onNudge={onNudge} now={now} />);

const staleNow = new Date('2026-11-30T00:00:00.000Z');

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function stubPhone(matches: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    get matches() { return query === '(max-width: 767px)' ? matches : false; },
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

describe('Board phone actions and filters', () => {
  it('keeps the desktop Add button copy and label unchanged', () => {
    const html = render([]);
    expect(html).toContain('aria-label="Add application"');
    expect(html).toContain('>+ Add application<');
    expect(html).toMatch(/<span[^>]*max-md:hidden[^>]*>\+ Add application<\/span>/);
  });

  it('labels the phone Add button "+ Job" / "Add job"', () => {
    const html = render([]);
    expect(html).toMatch(/<span[^>]*md:hidden[^>]*>\+ Job<\/span>/);
    expect(html).not.toMatch(/<span[^>]*md:hidden[^>]*>\+ Add<\/span>/);
  });

  it('exposes "Add job" as the phone accessible label while desktop keeps "Add application"', () => {
    stubPhone(true);
    renderInteractive(<Board payload={{ jobs: [] } as JobsPayload} onOpenJob={() => {}} />);
    const add = screen.getByRole('button', { name: 'Add job' });
    expect(add).toBeTruthy();
    expect(add.textContent).toContain('+ Job');
  });

  it('makes the phone campaign chip read as a campaign filter, not a bare count', () => {
    const html = render([job('a', 'applied')]);
    expect(html).toContain('>Campaign</span>');
    expect(html).not.toContain('>Campaign 0</span>');
    expect(html).toMatch(/aria-label="Campaign started 0"/);
  });

  it('dedupes the phone applied chip so it no longer echoes the header count', () => {
    const html = render([job('a', 'applied')]);
    expect(html).toContain('>Applied</span>');
    expect(html).not.toMatch(/>Applied \d<\/span>/);
    expect(html).toMatch(/aria-label="Applied 1"/);
  });

  it('keeps all five phone stage chips as short filter names with full accessible names', () => {
    const html = render([]);
    for (const visible of ['Campaign', 'Applied', 'Phone', 'Onsite', 'Offer']) {
      expect(html).toContain(`>${visible}</span>`);
      expect(html).not.toMatch(new RegExp(`>${visible} \\d</span>`));
    }
    for (const aria of ['Campaign started 0', 'Applied 0', 'Phone screen 0', 'Onsite 0', 'Offer 0']) {
      expect(html).toMatch(new RegExp(`aria-label="${aria}"`));
    }
  });

  it('keeps "Move to Phone screen" as the single prominent full-width phone primary action', () => {
    const html = render([job('a', 'applied')]);
    expect(html).toContain('Move to Phone screen');
    expect(html).toContain('pointer-coarse:w-full');
    expect(html).toContain('pointer-coarse:bg-accent');
    expect(html).toContain('pointer-coarse:min-h-11');
  });

  it('hides the competing body text links on phones and offers them through the 44px overflow menu', () => {
    stubPhone(true);
    renderInteractive(
      <Board
        payload={{ jobs: [job('a', 'applied')] } as JobsPayload}
        onOpenJob={() => {}}
        onNudge={() => false}
        now={staleNow}
      />,
    );
    // Before the menu is opened the body must not show the competing links on a phone.
    expect(screen.queryByText('Nudge a contact')).toBeNull();
    expect(screen.queryByText('Mark rejected')).toBeNull();
    // The overflow trigger is a 44px phone target.
    const more = screen.getByRole('button', { name: 'More actions' });
    expect(more.className).toContain('pointer-coarse:h-11');
    expect(more.className).toContain('pointer-coarse:w-11');
    fireEvent.click(more);
    // The moved secondary actions live in the overflow menu, each a 44px phone target.
    const nudge = screen.getByRole('menuitem', { name: 'Nudge a contact for Role a' });
    expect(nudge).toBeTruthy();
    expect(nudge.className).toContain('pointer-coarse:min-h-11');
    expect(screen.getByRole('menuitem', { name: 'Mark Role a rejected' })).toBeTruthy();
  });

  it('keeps the desktop inline card actions unchanged', () => {
    const html = render([job('a', 'applied')], staleNow, () => false);
    expect(html).toContain('>Nudge a contact<');
    expect(html).toContain('>Mark rejected<');
    expect(html).not.toContain('More actions');
  });
});

describe('Phone open count and stage filter', () => {
  it('hides the open-count pill on phones but keeps it on desktop', () => {
    const desktop = render([]);
    // Desktop markup keeps the pill and its text intact.
    expect(desktop).toContain('data-board-open="0"');
    expect(desktop).toContain('open applications');
    // The pill is hidden below the md breakpoint so it does not orphan between the view switch and Add.
    expect(desktop).toMatch(/data-board-open="0"[^>]*class="[^"]*\bmax-md:hidden\b[^"]*"/);
  });

  it('renders an All chip as the clear stage-filter state on phones', () => {
    const html = render([]);
    expect(html).toMatch(/<button[^>]*aria-label="All stages"[^>]*>[\s\S]*?<span[^>]*>All<\/span><\/button>/);
    // Campaign remains a reachable filter chip with its full accessible name.
    expect(html).toMatch(/<button[^>]*aria-label="Campaign started 0"[^>]*><span[^>]*>Campaign<\/span><\/button>/);
    expect(html).toMatch(/aria-label="Applied 0"/);
    expect(html).toMatch(/aria-label="Phone screen 0"/);
    expect(html).toMatch(/aria-label="Onsite 0"/);
    expect(html).toMatch(/aria-label="Offer 0"/);
  });

  it('keeps every stage filter reachable once All is added', () => {
    const html = render([]);
    const group = /<div[^>]*role="group"[^>]*aria-label="Stage"[^>]*>[\s\S]*?<\/div>/.exec(html)?.[0] ?? '';
    const buttons = (group.match(/<button /g) ?? []).length;
    expect(buttons).toBe(6);
  });
});
