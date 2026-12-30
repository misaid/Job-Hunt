// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import People, { pageItems } from '@/views/People';
import type { PeoplePayload, PersonPayload } from '../../src/shared/api-contract';

afterEach(cleanup);

/** 130 people: names Person 000 to Person 129, scores falling as the number rises, so the default order is by number. */
const person = (i: number): PersonPayload => ({
  id: `p${i}`, name: `Person ${String(i).padStart(3, '0')}`, headline: i === 100 ? 'Rare Wizard' : 'Engineer', company: `Co ${i % 7}`,
  profileUrl: `https://example.test/${i}`, degree: 2, relationship: 'none', discoveredAt: `2026-01-${String(1 + (i % 28)).padStart(2, '0')}T00:00:00.000Z`,
  status: i % 2 ? 'new' : 'messaged', score: 200 - i, mediaKey: null, campaignId: null, campaignCompany: null, campaignRole: null,
} as unknown as PersonPayload);
const payload: PeoplePayload = { people: Array.from({ length: 130 }, (_, i) => person(i)) };

const names = (): string[] => [...document.querySelectorAll('tr[data-person]')].map((row) => `Person ${(row.getAttribute('data-person') ?? '').slice(1).padStart(3, '0')}`);
const status = (): string => screen.getByRole('status').textContent ?? '';

describe('People paging', () => {
  it('shows one page of 60 with a range, and Next and Previous move through it', () => {
    render(<People payload={payload} onOpen={() => {}} />);
    expect(document.querySelectorAll('tr[data-person]')).toHaveLength(60);
    expect(status()).toBe('1–60 of 130');
    expect((document.querySelector('[data-prev-page]') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(document.querySelector('[data-next-page]') as HTMLElement);
    expect(status()).toBe('61–120 of 130');
    expect(names()[0]).toBe('Person 060');
    fireEvent.click(document.querySelector('[data-next-page]') as HTMLElement);
    expect(status()).toBe('121–130 of 130');
    expect(document.querySelectorAll('tr[data-person]')).toHaveLength(10);
    expect((document.querySelector('[data-next-page]') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(document.querySelector('[data-prev-page]') as HTMLElement);
    expect(names()[0]).toBe('Person 060');
  });

  it('numbered pages jump straight to a page and mark the current one', () => {
    render(<People payload={payload} onOpen={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Page 3' }));
    expect(status()).toBe('121–130 of 130');
    expect(screen.getByRole('button', { name: 'Page 3' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('button', { name: 'Page 1' }).getAttribute('aria-current')).toBeNull();
  });

  it('a search is paged like everything else, and starts again at page 1', () => {
    render(<People payload={payload} onOpen={() => {}} />);
    fireEvent.click(document.querySelector('[data-next-page]') as HTMLElement);
    fireEvent.change(screen.getByPlaceholderText(/Search people/), { target: { value: 'person' } });
    expect(status()).toBe('1–60 of 130');
    fireEvent.change(screen.getByPlaceholderText(/Search people/), { target: { value: 'wizard' } });
    expect(names()).toEqual(['Person 100']);
    expect(screen.queryByRole('navigation', { name: 'People pages' })).toBeNull();
  });

  it('sorts everyone, not just the page on screen, and goes back to page 1', () => {
    render(<People payload={payload} onOpen={() => {}} />);
    fireEvent.click(document.querySelector('[data-next-page]') as HTMLElement);
    // Name, ascending then descending: the last name overall leads the first page.
    fireEvent.click(screen.getByRole('button', { name: 'Name' }));
    expect(status()).toBe('1–60 of 130');
    expect(names()[0]).toBe('Person 000');
    fireEvent.click(screen.getByRole('button', { name: 'Name' }));
    expect(names()[0]).toBe('Person 129');
    expect(names()[59]).toBe('Person 070');
    fireEvent.click(document.querySelector('[data-next-page]') as HTMLElement);
    expect(names()[0]).toBe('Person 069');
  });

  it('a filter chip narrows the whole roster first, then pages the result', () => {
    render(<People payload={payload} onOpen={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /^New/ }));
    // 65 people are "new": one full page and a second page of 5.
    expect(status()).toBe('1–60 of 65');
    fireEvent.click(document.querySelector('[data-next-page]') as HTMLElement);
    expect(status()).toBe('61–65 of 65');
  });

  it('gives each person name button a 44px touch target', () => {
    render(<People payload={payload} onOpen={() => {}} />);
    const name = [...document.querySelectorAll('tr[data-person="p0"] button')].find((button) => button.textContent?.includes('Person 000')) as HTMLButtonElement;
    expect(name).toBeTruthy();
    expect(name.className).toContain('pointer-coarse:min-h-11');
  });

  it('gives the Open campaign button a 44px touch target', () => {
    const inCampaign = person(0);
    inCampaign.campaignId = 'cmp_1';
    inCampaign.campaignCompany = 'Acme';
    inCampaign.campaignRole = 'Engineer';
    render(<People payload={{ people: [inCampaign] }} onOpen={() => {}} onOpenCampaign={() => {}} />);
    const openCampaign = [...document.querySelectorAll('button[title^="Open campaign"]')][0] as HTMLButtonElement;
    expect(openCampaign).toBeTruthy();
    expect(openCampaign.className).toContain('pointer-coarse:min-h-11');
  });

  it('does not page a roster that fits on one page', () => {
    render(<People payload={{ people: payload.people.slice(0, 20) }} onOpen={() => {}} />);
    expect(screen.queryByRole('navigation', { name: 'People pages' })).toBeNull();
    expect(document.querySelectorAll('tr[data-person]')).toHaveLength(20);
  });
});

describe('People top pager', () => {
  it('has Previous, Next and a page count above the table, moving the same pages as the bottom bar', () => {
    render(<People payload={payload} onOpen={() => {}} />);
    const top = screen.getByRole('group', { name: 'People pages, top' });
    expect(top.textContent).toContain('1 / 3');
    expect((top.querySelector('[data-top-prev]') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(top.querySelector('[data-top-next]') as HTMLElement);
    expect(status()).toBe('61–120 of 130');
    expect(top.textContent).toContain('2 / 3');
  });
  it('is absent when everything fits on one page', () => {
    render(<People payload={{ people: payload.people.slice(0, 10) }} onOpen={() => {}} />);
    expect(screen.queryByRole('group', { name: 'People pages, top' })).toBeNull();
  });
});

describe('pageItems', () => {
  it('keeps the ends and the neighbours, with a gap marker only where pages are skipped', () => {
    expect(pageItems(0, 3)).toEqual([0, 1, 2]);
    expect(pageItems(0, 20)).toEqual([0, 1, 'gap', 19]);
    expect(pageItems(10, 20)).toEqual([0, 'gap', 9, 10, 11, 'gap', 19]);
    expect(pageItems(19, 20)).toEqual([0, 'gap', 18, 19]);
    // A single skipped page is shown, not hidden behind a marker.
    expect(pageItems(3, 7)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});
