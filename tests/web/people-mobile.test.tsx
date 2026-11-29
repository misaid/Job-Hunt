// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import People from '@/views/People';
import type { PeoplePayload, PersonPayload } from '../../src/shared/api-contract';

afterEach(cleanup);

const person = (over: Partial<PersonPayload> = {}): PersonPayload => ({
  id: 'p1',
  name: 'Ada Lovelace',
  headline: 'Staff Engineer',
  company: 'International Business Machines Corporation',
  profileSlug: 'ada-lovelace',
  profileUrl: 'https://example.test/ada',
  degree: 2,
  relationship: 'none',
  location: null,
  score: 72,
  status: 'messaged',
  campaignId: null,
  campaignRole: null,
  campaignCompany: null,
  mediaKey: null,
  discoveredAt: '2026-01-02T00:00:00.000Z',
  ...over,
});

const rowOf = (): HTMLTableRowElement => document.querySelector('tr[data-person="p1"]') as HTMLTableRowElement;

describe('People phone layout', () => {
  it('puts both filter groups on one compact, cued phone row without losing their labels', () => {
    render(
      <People
        payload={{
          people: [person(), person({ id: 'p2', status: 'not_reached_out', company: 'Globex' })],
        }}
      />
    );
    const strip = document.querySelector('[data-filter-chip-strip]') as HTMLDivElement;
    expect(strip).toBeTruthy();
    // .scroll-row fades the right edge on phones: a visible cue that the row scrolls sideways.
    expect(strip.className).toContain('scroll-row');
    const rows = [...document.querySelectorAll('[data-filter-group]')];
    expect(rows).toHaveLength(2);
    for (const chipRow of rows) {
      expect(chipRow.className).toContain('max-md:contents');
      expect(chipRow.className).not.toContain('max-md:!flex-wrap');
    }
    // Screen-reader-only group labels in the consolidated strip.
    const srOnlyLabels = [...document.querySelectorAll('.max-md\\:sr-only')]
      .map((el) => el.textContent?.trim())
      .filter((t) => t);
    expect(srOnlyLabels).toEqual(['Status', 'Relationship']);
    expect(document.body.textContent).toContain('Not reached out');
    expect(document.body.textContent).toContain('Messaged');
  });

  it('restacks a phone row into name and company lines with one trailing action', () => {
    render(<People payload={{ people: [person()] }} onOpen={() => {}} />);
    const row = rowOf();
    const nameCell = row.querySelector('td') as HTMLTableCellElement;
    expect(nameCell.textContent).toContain('Ada Lovelace');
    expect(nameCell.textContent).toContain('International Business Machines Corporation');
    // The status belongs to the hidden status column on desktop, not to the two phone text lines.
    expect(nameCell.textContent).not.toContain('Messaged');
    const company = [...nameCell.querySelectorAll('span')].find((span) => span.textContent === 'International Business Machines Corporation') as HTMLSpanElement;
    expect(company).toBeTruthy();
    expect(company.className).not.toContain('truncate');
    expect(company.className).toContain('break-words');

    const trailing = row.lastElementChild as HTMLTableCellElement;
    const actions = [...trailing.querySelectorAll('a, button')];
    expect(actions).toHaveLength(1);
    const link = actions[0] as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('https://example.test/ada');
    expect(link.getAttribute('aria-label')).toBe('Open LinkedIn profile');
    // A named, 44x44 target on touch; the negative margin keeps that tap area out of the row's layout height.
    expect(link.className).toContain('pointer-coarse:h-11');
    expect(link.className).toContain('pointer-coarse:w-11');
    expect(link.className).toContain('pointer-coarse:-m-3');
    expect(link.className).toContain('pointer-coarse:p-3');
    // On a phone the small icon reads as a tappable, outlined circle rather than a bare glyph.
    expect(link.className).toContain('max-md:rounded-full');
    expect(link.className).toContain('max-md:bg-surface-2');
    const icon = link.querySelector('svg') as SVGElement;
    expect(icon.getAttribute('class')).toContain('pointer-coarse:h-5');
    expect(icon.getAttribute('class')).toContain('pointer-coarse:w-5');
    const chevron = trailing.querySelector('div.row-quick > svg') as SVGElement | null;
    expect(chevron?.getAttribute('class') ?? '').toContain('max-md:hidden');

    // The score still reads next to the two lines; the per-row bar is hidden on phones.
    expect(row.textContent).toContain('72');
    const bar = trailing.previousElementSibling?.querySelector('span[aria-hidden="true"]');
    expect(bar).toBeTruthy();
    expect(bar!.className).toContain('max-md:hidden');
  });
});