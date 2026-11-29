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
  it('wraps filter chips on a phone instead of clipping the last label', () => {
    render(
      <People
        payload={{
          people: [person(), person({ id: 'p2', status: 'not_reached_out', company: 'Globex' })],
        }}
      />
    );
    const rows = [...document.querySelectorAll('[data-filter-group]')];
    expect(rows).toHaveLength(2);
    for (const chipRow of rows) {
      // The shared .scroll-row turns into a sideways scroller below 640px; People turns that off on phones only.
      expect(chipRow.className).toContain('max-md:!flex-wrap');
      expect(chipRow.className).toContain('max-md:!overflow-visible');
      expect(chipRow.className).toContain('max-md:!mask-none');
      expect(chipRow.className).toContain('max-md:[&>*]:!whitespace-normal');
    }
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
    expect(actions[0]!.getAttribute('aria-label')).toBe('Open LinkedIn profile');
    expect(actions[0]!.className).toContain('pointer-coarse:p-3');
    const chevron = trailing.querySelector('div.row-quick > svg') as SVGElement | null;
    expect(chevron?.getAttribute('class') ?? '').toContain('max-md:hidden');

    // The score still reads next to the two lines, number above its bar.
    expect(row.textContent).toContain('72');
    expect(trailing.previousElementSibling?.querySelector('span[aria-hidden="true"]')).toBeTruthy();
  });
});
