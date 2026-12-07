// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import AppearanceCard from '@/views/AppearanceCard';
import Shell from '@/components/Shell';
import { brandName, currentBrand, readFilter, setFilter } from '@/lib/brand';
import { buddyLabel } from '@/components/ChatBuddy';
import { shortcuts } from '@/lib/palette';

beforeEach(() => {
  setFilter(true);
  localStorage.clear();
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const shell = (): string => render(
  <Shell tab="board" onTab={() => {}} needCount={0} generatedAt={null} onRefresh={() => {}} theme="light" onTheme={() => {}} goals={null} nextInterview={null}>
    <p>body</p>
  </Shell>,
).container.innerHTML;

describe('Profanity & Slur Filter', () => {
  it('is on by default, which keeps the censored name', () => {
    expect(readFilter()).toBe(true);
    expect(currentBrand()).toBe('J*b Hunt');
    expect(shell()).toContain('J*b Hunt');
  });

  it('shows the full name once switched off, and the choice is remembered', () => {
    setFilter(false);
    expect(localStorage.getItem('jh-profanity-filter')).toBe('off');
    expect(readFilter()).toBe(false);
    expect(currentBrand()).toBe('Job Hunt');
    const html = shell();
    expect(html).toContain('Job Hunt');
    expect(html).not.toContain('J*b Hunt');
    act(() => { setFilter(true); });
    expect(screen.queryByText('J*b Hunt')).not.toBeNull();
    expect(currentBrand()).toBe('J*b Hunt');
  });

  it('feeds the buddy label and the shortcut sheet', () => {
    expect(buddyLabel(false, brandName(false))).toBe('Ask Job Hunt');
    expect(buddyLabel(true, brandName(true))).toBe('Ask J*b Hunt, new reply');
    expect(shortcuts(brandName(false)).some((row) => row.does.startsWith('Ask Job Hunt'))).toBe(true);
    expect(shortcuts().some((row) => row.does.startsWith('Ask J*b Hunt'))).toBe(true);
  });

  it('has a switch in Settings, Themes that flips the name live', () => {
    render(<AppearanceCard />);
    const toggle = screen.getByRole('switch', { name: 'Filter profanity and slurs' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByText('On. This app calls itself J*b Hunt.')).not.toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByText('Off. This app calls itself Job Hunt.')).not.toBeNull();
    expect(localStorage.getItem('jh-profanity-filter')).toBe('off');
  });

  it('keeps the choice for the page when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(readFilter()).toBe(true);
    render(<AppearanceCard />);
    act(() => { fireEvent.click(screen.getByRole('switch', { name: 'Filter profanity and slurs' })); });
    expect(screen.getByRole('switch', { name: 'Filter profanity and slurs' }).getAttribute('aria-checked')).toBe('false');
    vi.restoreAllMocks();
    setFilter(true);
  });
});
