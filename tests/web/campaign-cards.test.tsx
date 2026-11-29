import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import Campaigns from '@/views/Campaigns';
import type { CampaignsPayload } from '../../src/shared/api-contract';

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
    expect(html).toMatch(/<button[^>]*data-archive-campaign="c1"[^>]*>Archive<\/button>/);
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
});
