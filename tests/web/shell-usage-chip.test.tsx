// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import Shell from '@/components/Shell';

beforeEach(() => {
  // Radix measures the trigger to place the tooltip; jsdom has no ResizeObserver.
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const shell = (usageToday: { tokensEst: number; costUsd: number } | null | undefined, onUsage: () => void = () => {}) => (
  <Shell tab="board" onTab={() => {}} needCount={0} generatedAt={null} onRefresh={() => {}} theme="system" onTheme={() => {}} goals={null} nextInterview={null} {...(usageToday === undefined ? {} : { usageToday })} onUsage={onUsage}>
    <p>body</p>
  </Shell>
);

describe('Shell usage chip', () => {
  it('renders "~12k tokens · $0.31 today" for 12000 tokens and 0.31', () => {
    render(shell({ tokensEst: 12000, costUsd: 0.31 }));
    expect(screen.getByRole('button', { name: '~12k tokens · $0.31 today' })).toBeTruthy();
  });

  it('hidden when usageToday is null', () => {
    render(shell(null));
    expect(document.querySelector('[data-usage-chip]')).toBeNull();
  });

  it('hidden when the summary has no usageToday at all', () => {
    render(shell(undefined));
    expect(document.querySelector('[data-usage-chip]')).toBeNull();
  });

  it('click calls onUsage', () => {
    const onUsage = vi.fn();
    render(shell({ tokensEst: 850, costUsd: 0 }, onUsage));
    fireEvent.click(screen.getByRole('button', { name: '~850 tokens · $0.00 today' }));
    expect(onUsage).toHaveBeenCalledTimes(1);
  });

  it('the chip is wrapped in a tooltip that says the figure is an estimate', async () => {
    render(shell({ tokensEst: 12000, costUsd: 0.31 }));
    const chip = screen.getByRole('button', { name: '~12k tokens · $0.31 today' });
    expect(chip.getAttribute('title')).toBeNull();
    fireEvent.focus(chip);
    const tip = (await screen.findByRole('tooltip')).textContent ?? '';
    expect(tip).toMatch(/estimate/i);
    expect(tip).toContain('claude');
    expect(tip).toMatch(/click/i);
    expect(tip).toMatch(/breakdown/i);
  });

  it('fades in once with an existing fade-only class and no hover outside a fine pointer', () => {
    render(shell({ tokensEst: 12000, costUsd: 0.31 }));
    const chip = screen.getByRole('button', { name: '~12k tokens · $0.31 today' });
    expect(chip.className).toContain('enter-late');
    expect(chip.className).toContain('tabular-nums');
  });
});
