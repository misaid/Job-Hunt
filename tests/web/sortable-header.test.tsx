// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SortHeader } from '@/components/SortableHeader';
import People from '@/views/People';
import type { PeoplePayload } from '../../src/shared/api-contract';

afterEach(cleanup);

function header(props: { active: boolean; direction: 'asc' | 'desc'; onClick?: () => void }) {
  return render(<table><thead><tr><SortHeader label="Name" active={props.active} direction={props.direction} onClick={props.onClick ?? (() => undefined)} /></tr></thead></table>);
}

describe('SortHeader', () => {
  it('sorts from a real button inside the header cell, so the keyboard reaches it', () => {
    const onClick = vi.fn();
    header({ active: false, direction: 'asc', onClick });
    const button = screen.getByRole('button', { name: 'Name' });
    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('type')).toBe('button');
    expect(button.closest('th')).toBe(screen.getByRole('columnheader'));
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
    // The cell itself is not the click target any more.
    fireEvent.click(screen.getByRole('columnheader'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('puts the icon after the label, left or right aligned', () => {
    for (const align of ['left', 'right'] as const) {
      const { container, unmount } = render(<table><thead><tr><SortHeader label="Name" active={false} direction="asc" align={align} onClick={() => undefined} /></tr></thead></table>);
      const button = container.querySelector('button') as HTMLElement;
      expect(button.className).not.toContain('flex-row-reverse');
      expect(button.lastElementChild?.tagName.toLowerCase()).toBe('svg');
      unmount();
    }
  });

  it('reports the sort state on the header cell', () => {
    const { rerender } = header({ active: false, direction: 'asc' });
    const cell = (): HTMLElement => screen.getByRole('columnheader');
    expect(cell().getAttribute('aria-sort')).toBe('none');
    const row = (active: boolean, direction: 'asc' | 'desc') => <table><thead><tr><SortHeader label="Name" active={active} direction={direction} onClick={() => undefined} /></tr></thead></table>;
    rerender(row(true, 'asc'));
    expect(cell().getAttribute('aria-sort')).toBe('ascending');
    rerender(row(true, 'desc'));
    expect(cell().getAttribute('aria-sort')).toBe('descending');
  });
});

describe('People sorting', () => {
  const person = (id: string, name: string, score: number): PeoplePayload['people'][number] => ({
    id, name, headline: '', company: 'Acme', profileSlug: id, profileUrl: `https://www.linkedin.com/in/${id}`, degree: 2, relationship: 'none', location: null, score, status: 'new', campaignId: null, campaignRole: null, campaignCompany: null, mediaKey: null, discoveredAt: '2026-10-14T00:00:00.000Z',
  });
  const payload: PeoplePayload = { people: [person('per_1', 'Dana Reed', 61), person('per_2', 'Bo Low', 12)] };
  const names = (): string[] => screen.getAllByRole('row').slice(1).map((row) => row.querySelector('.truncate')?.textContent ?? '');

  it('pressing the Name button sorts ascending, then descending, and aria-sort follows', () => {
    render(<People payload={payload} />);
    expect(names()).toEqual(['Dana Reed', 'Bo Low']);
    const button = screen.getByRole('button', { name: 'Name' });
    const cell = button.closest('th') as HTMLElement;
    expect(cell.getAttribute('aria-sort')).toBe('none');
    fireEvent.click(button);
    expect(names()).toEqual(['Bo Low', 'Dana Reed']);
    expect(cell.getAttribute('aria-sort')).toBe('ascending');
    fireEvent.click(button);
    expect(names()).toEqual(['Dana Reed', 'Bo Low']);
    expect(cell.getAttribute('aria-sort')).toBe('descending');
  });
  it('sorts by score high to low first, then low to high, with unscored people last either way', () => {
    const none = { ...person('per_3', 'Cy None', 0), score: null };
    render(<People payload={{ people: [none, person('per_1', 'Dana Reed', 61), person('per_2', 'Bo Low', 12)] }} />);
    const button = screen.getByRole('button', { name: /^score/i });
    const cell = button.closest('th') as HTMLElement;
    expect(cell.getAttribute('aria-sort')).toBe('none');
    fireEvent.click(button);
    expect(names()).toEqual(['Dana Reed', 'Bo Low', 'Cy None']);
    expect(cell.getAttribute('aria-sort')).toBe('descending');
    fireEvent.click(button);
    expect(names()).toEqual(['Bo Low', 'Dana Reed', 'Cy None']);
    expect(cell.getAttribute('aria-sort')).toBe('ascending');
  });
});
