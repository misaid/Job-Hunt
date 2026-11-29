// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render as renderDom, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import Campaigns from '@/views/Campaigns';
import type { CampaignsPayload } from '../../src/shared/api-contract';

afterEach(cleanup);

const row = (id: string, company: string, over: Partial<CampaignsPayload['campaigns'][number]> = {}) => ({
  campaignId: id, company, roleTitle: 'Data Engineer', status: 'active', archivedAt: null as string | null, companyMediaKey: null, targets: 12, contacted: 3,
  accepted: 2, replied: 1, topScore: 61, createdAt: '2026-10-15T00:00:00.000Z', ...over,
});
const render = (campaigns: CampaignsPayload['campaigns']) => renderToStaticMarkup(<Campaigns payload={{ campaigns }} onOpen={() => {}} />);

describe('Campaigns cards', () => {
  it('hides archived campaigns until asked, and offers restore on them', () => {
    const live = row('c1', 'Acme');
    const old = row('c2', 'Globex', { archivedAt: '2026-10-20T00:00:00.000Z' });
    const html = render([live, old]);
    expect(html).toContain('data-campaign-card="c1"');
    expect(html).not.toContain('data-campaign-card="c2"');
    expect(html).toContain('Show archived (1)');
    expect(html).toContain('data-archive-campaign="c1"');
    expect(render([live])).not.toContain('Show archived');
  });

  it('shows each campaign as a card with its four counts and a progress track', () => {
    const html = render([row('c1', 'Acme')]);
    expect(html).toContain('data-campaign-card="c1"');
    for (const label of ['targets', 'contacted', 'accepted', 'replied']) expect(html).toContain(`>${label}<`);
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="25"');
  });

  it('keeps the desktop footer date on one line and fully formatted', () => {
    const html = render([row('c1', 'Acme')]);
    const footer = /<span class="[^"]*min-w-0 flex-1[^"]*">/.exec(html)?.[0] ?? '';
    expect(footer).toContain('truncate');
    expect(html).toContain('Top score 61');
    expect(html).toContain(' · Oct 15, 2026');
  });

  it('shows the count strip and progress row as zeros for a campaign with no data', () => {
    const html = render([row('c1', 'Acme', { targets: 0, contacted: 0, accepted: 0, replied: 0 })]);
    expect(html).toContain('data-campaign-card="c1"');
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="0"');
    expect(html).toContain('>contacted<');
  });

  it('drops the status pill when every card is active, and shows it once statuses differ', () => {
    expect(render([row('c1', 'Acme'), row('c2', 'Globex')])).not.toContain('Active</div>');
    expect(render([row('c1', 'Acme'), row('c2', 'Globex', { status: 'closed' })])).toContain('Active');
  });

  it('keeps Archive a quiet text button apart from the Details link', () => {
    const html = render([row('c1', 'Acme')]);
    expect(html).toContain('aria-label="Archive Acme · Data Engineer"');
    expect(html).toContain('>Archive</button>');
    expect(html).toContain('data-open-campaign="c1"');
  });

  it('can order the cards newest first or A to Z', () => {
    const html = render([row('a', 'Zeta', { createdAt: '2026-10-01T00:00:00.000Z' }), row('b', 'Alpha', { createdAt: '2026-10-20T00:00:00.000Z' })]);
    expect(html.indexOf('Alpha')).toBeLessThan(html.indexOf('Zeta'));
    expect(html).toContain('aria-label="Sort"');
  });
});

describe('Campaigns on a phone', () => {
  const tag = (html: string, pattern: RegExp): string => pattern.exec(html)?.[0] ?? '';

  it('groups the archive filter and sort into one compact segmented control', () => {
    const html = render([row('c1', 'Acme'), row('c2', 'Globex', { archivedAt: '2026-10-20T00:00:00.000Z' })]);
    const control = tag(html, /<div[^>]*data-campaign-controls[^>]*>/);
    expect(control).toContain('contents');
    expect(control).toContain('max-md:inline-flex');
    expect(control).toContain('max-md:bg-surface-2');
    // The wrapper is display:contents on desktop, so the child order is the visual order there too.
    expect(html.indexOf('data-toggle-archived')).toBeLessThan(html.indexOf('aria-label="Sort"'));

    const archive = tag(html, /<button[^>]*data-toggle-archived[^>]*>/);
    expect(archive).toContain('max-md:h-8');
    expect(archive).toContain('max-md:bg-transparent');
    expect(archive).toContain('max-md:px-2.5');

    const sort = tag(html, /<div[^>]*role="group"[^>]*aria-label="Sort"[^>]*>/);
    expect(sort).toContain('max-md:bg-transparent');
    expect(sort).toContain('max-md:p-0');
  });

  it('puts the four counts on one line with labels before values', () => {
    const html = render([row('c1', 'Acme')]);
    const tray = tag(html, /<dl[^>]*>/);
    expect(tray).toContain('max-md:flex');
    expect(tray).toContain('max-md:items-baseline');
    expect(tray).toContain('max-md:gap-x-2');
    expect(tray).toContain('max-md:bg-transparent');
    expect(tag(html, /<dt[^>]*>/)).toContain('max-md:order-1');
    expect(tag(html, /<dd[^>]*>/)).toContain('max-md:order-2');
  });

  it('hides a zero-value progress bar on phones but keeps a real one', () => {
    const empty = render([row('c1', 'Acme', { targets: 0, contacted: 0, accepted: 0, replied: 0 })]);
    const live = render([row('c1', 'Acme')]);
    expect(tag(empty, /<div[^>]*data-campaign-progress[^>]*>/)).toContain('max-md:hidden');
    expect(tag(live, /<div[^>]*data-campaign-progress[^>]*>/)).not.toContain('max-md:hidden');
  });

  it('uses one high-contrast phone fill without changing the desktop progress colors', () => {
    const full = render([row('c1', 'Acme', { targets: 12, contacted: 12 })]);
    const partial = render([row('c2', 'Globex', { targets: 12, contacted: 6 })]);
    for (const html of [full, partial]) {
      expect(tag(html, /<div class="grow-x[^"]*"/)).toContain('max-md:bg-primary');
    }
    // Desktop keeps the mint completion state from the baseline.
    expect(tag(full, /<div class="grow-x[^"]*"/)).toContain('bg-mint');
  });

  it('fills the active archive and sort options with contrasting ink on phones', () => {
    const campaigns = [row('c1', 'Acme'), row('c2', 'Globex', { archivedAt: '2026-10-20T00:00:00.000Z' })];
    const html = render(campaigns);
    // The shared pill itself stays raised; only this group restyles it on phones.
    const pill = tag(html, /<span[^>]*data-segment-pill[^>]*>/);
    expect(pill).toContain('bg-surface');

    renderDom(<Campaigns payload={{ campaigns }} onOpen={() => {}} />);
    const sort = document.querySelector('[role="group"][aria-label="Sort"]');
    expect(sort?.className).toContain('[&>button[aria-pressed=true]>span[data-segment-pill]]:max-md:bg-ink');
    expect(sort?.className).toContain('[&>button[aria-pressed=true]]:max-md:text-surface');
    expect(sort?.className).not.toContain('[&>button[aria-pressed=true]>span[data-segment-pill]]:bg-ink');
    fireEvent.click(screen.getByRole('button', { name: 'Show archived (1)' }));
    const archive = document.querySelector('[data-toggle-archived]');
    expect(archive?.getAttribute('aria-pressed')).toBe('true');
    expect(archive?.className).toContain('max-md:bg-ink');
    expect(archive?.className).toContain('max-md:text-surface');
  });

  it('gives the phone count line strong values and visible dividers', () => {
    const html = render([row('c1', 'Acme', { replied: 0 })]);
    const tray = tag(html, /<dl[^>]*>/);
    expect(tray).toContain('divide-x');
    expect(tray).toContain('divide-line');
    expect(tray).not.toContain('max-md:divide-x-0');
    const cells = [...html.matchAll(/<div class="[^"]*max-md:flex[^"]*">/g)].map((match) => match[0]);
    expect(cells).toHaveLength(4);
    for (const cell of cells) expect(cell).toContain('max-md:px-2');
    expect(cells[0]).toContain('max-md:first:pl-0');

    const values = [...html.matchAll(/<dd[^>]*>/g)].map((match) => match[0]);
    expect(values).toHaveLength(4);
    for (const value of values) {
      expect(value).toContain('max-md:text-xs');
      expect(value).toContain('max-md:text-ink');
      expect(value).toContain('font-extrabold');
    }
    for (const label of [...html.matchAll(/<dt[^>]*>/g)].map((match) => match[0])) {
      expect(label).toContain('max-md:font-semibold');
    }
  });

  it('gives Archive and Details the same 44px phone affordance and named labels', () => {
    const campaigns = [row('c1', 'Acme')];
    const html = render(campaigns);
    const archive = tag(html, /<button[^>]*data-archive-campaign="c1"[^>]*>/);
    const details = tag(html, /<button[^>]*data-open-campaign="c1"[^>]*>/);
    for (const control of [archive, details]) {
      expect(control).toContain('max-md:inline-flex');
      expect(control).toContain('max-md:min-h-11');
      expect(control).toContain('max-md:items-center');
      expect(control).toContain('max-md:rounded-lg');
      expect(control).toContain('max-md:bg-surface-2');
      expect(control).toContain('max-md:px-3');
      expect(control).toContain('max-md:text-xs');
      expect(control).toContain('max-md:font-bold');
    }
    expect(archive).toContain('aria-label="Archive Acme · Data Engineer"');
    expect(details).toContain('aria-label="Details for Acme · Data Engineer"');

    renderDom(<Campaigns payload={{ campaigns }} onOpen={() => {}} />);
    expect(screen.getByRole('button', { name: 'Archive Acme · Data Engineer' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Details for Acme · Data Engineer' })).toBeTruthy();
  });

  it('keeps Archive and Details at one unified phone weight so neither reads as the sole primary action', () => {
    const html = render([row('c1', 'Acme')]);
    const archive = tag(html, /<button[^>]*data-archive-campaign="c1"[^>]*>/);
    const details = tag(html, /<button[^>]*data-open-campaign="c1"[^>]*>/);
    const phone = ['max-md:inline-flex', 'max-md:min-h-11', 'max-md:items-center', 'max-md:rounded-lg', 'max-md:bg-surface-2', 'max-md:px-3', 'max-md:text-xs', 'max-md:font-bold', 'max-md:text-ink'];
    for (const control of [archive, details]) {
      for (const cls of phone) expect(control).toContain(cls);
    }
    // Named, reachable controls with 44px touch targets.
    expect(archive).toContain('aria-label="Archive Acme · Data Engineer"');
    expect(details).toContain('aria-label="Details for Acme · Data Engineer"');
  });
});
