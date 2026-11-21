// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AsyncPanel } from '@/components/AsyncPanel';
import { PixelLoader, SlowLoadNotice } from '@/components/PixelLoader';
import Shell from '@/components/Shell';
import { SLOW_LOAD_MS, formatElapsed, isSlow } from '@/lib/elapsed';

describe('formatElapsed', () => {
  it('writes seconds, minutes and hours', () => {
    expect(formatElapsed(0)).toBe('0s');
    expect(formatElapsed(4000)).toBe('4s');
    expect(formatElapsed(4999)).toBe('4s');
    expect(formatElapsed(59_999)).toBe('59s');
    expect(formatElapsed(60_000)).toBe('1m 0s');
    expect(formatElapsed(72_000)).toBe('1m 12s');
    expect(formatElapsed(3_900_000)).toBe('1h 5m');
  });
  it('counts anything that is not a time as zero', () => {
    expect(formatElapsed(-5)).toBe('0s');
    expect(formatElapsed(Number.NaN)).toBe('0s');
    expect(formatElapsed(Number.POSITIVE_INFINITY)).toBe('0s');
  });
});

describe('isSlow', () => {
  it('is slow from 1.2s and not before', () => {
    expect(SLOW_LOAD_MS).toBe(1200);
    expect(isSlow(0)).toBe(false);
    expect(isSlow(1199)).toBe(false);
    expect(isSlow(1200)).toBe(true);
    expect(isSlow(Number.NaN)).toBe(false);
    expect(isSlow(500, 400)).toBe(true);
  });
});

describe('PixelLoader', () => {
  it('is a decorative 4x4 grid hidden from assistive tech', () => {
    const { container } = render(<PixelLoader />);
    const loader = container.querySelector('[data-pixel-loader]')!;
    expect(loader.getAttribute('aria-hidden')).toBe('true');
    expect(loader.querySelectorAll('.px-cell')).toHaveLength(16);
    cleanup();
  });
});

describe('SlowLoadNotice and the delayed loader', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('shows nothing before 1.2s, then the loader with a running clock', () => {
    const { container } = render(<SlowLoadNotice label="Board" />);
    expect(container.querySelector('[data-slow-load]')).toBeNull();
    act(() => { vi.advanceTimersByTime(1100); });
    expect(container.querySelector('[data-slow-load]')).toBeNull();
    act(() => { vi.advanceTimersByTime(200); });
    expect(container.querySelector('[data-slow-load]')).not.toBeNull();
    expect(container.querySelector('[data-pixel-loader]')).not.toBeNull();
    expect(container.querySelector('[data-elapsed]')!.textContent).toBe('1s');
    act(() => { vi.advanceTimersByTime(3000); });
    expect(container.querySelector('[data-elapsed]')!.textContent).toBe('4s');
    act(() => { vi.advanceTimersByTime(68_000); });
    expect(container.querySelector('[data-elapsed]')!.textContent).toBe('1m 12s');
  });

  it('says one still line to screen readers and keeps the ticking clock out of it', () => {
    const { container } = render(<SlowLoadNotice label="Board" />);
    act(() => { vi.advanceTimersByTime(1500); });
    expect(container.querySelector('.sr-only')!.textContent).toBe('Still loading board.');
    expect(container.querySelector('[data-elapsed]')!.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('never shows when it goes away first', () => {
    const { container, unmount } = render(<SlowLoadNotice label="Board" />);
    act(() => { vi.advanceTimersByTime(800); });
    unmount();
    act(() => { vi.advanceTimersByTime(5000); });
    expect(container.querySelector('[data-slow-load]')).toBeNull();
  });

  it('AsyncPanel does not flash the loader on a fast load and shows it on a slow one', async () => {
    let release: (value: Response) => void = () => {};
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { release = resolve; })));
    const { container } = render(<AsyncPanel<{ n: number }> path="/api/x" label="Campaigns">{(d) => <p>value {d.n}</p>}</AsyncPanel>);
    // The existing loading semantics are intact.
    expect(screen.getByRole('status').textContent).toContain('Loading campaigns');
    act(() => { vi.advanceTimersByTime(600); });
    expect(container.querySelector('[data-slow-load]')).toBeNull();
    act(() => { vi.advanceTimersByTime(900); });
    expect(container.querySelector('[data-slow-load]')).not.toBeNull();
    await act(async () => { release(new Response(JSON.stringify({ n: 3 }), { status: 200 })); await vi.advanceTimersByTimeAsync(0); });
    expect(container.querySelector('[data-slow-load]')).toBeNull();
    expect(screen.getByText('value 3')).toBeTruthy();
  });

  it('AsyncPanel that answers inside 1.2s never shows the loader', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ n: 1 }), { status: 200 })));
    const { container } = render(<AsyncPanel<{ n: number }> path="/api/x" label="Campaigns">{(d) => <p>value {d.n}</p>}</AsyncPanel>);
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(screen.getByText('value 1')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(5000); });
    expect(container.querySelector('[data-slow-load]')).toBeNull();
  });
});

describe('Shell refresh button', () => {
  const shell = (refreshing?: boolean) => renderToStaticMarkup(
    <Shell tab="board" onTab={() => {}} needCount={0} generatedAt={null} onRefresh={() => {}} theme="system" onTheme={() => {}} goals={null} nextInterview={null} {...(refreshing === undefined ? {} : { refreshing })}>
      <p>body</p>
    </Shell>,
  );

  it('keeps the label and shows the refresh icon when idle', () => {
    const html = shell();
    expect(html).toContain('>Refresh<');
    expect(html).not.toContain('data-refreshing');
    expect(html).not.toContain('aria-busy="true"');
    expect(html).not.toContain('data-pixel-loader');
  });

  it('swaps the icon for the pixel loader while refreshing and keeps the label', () => {
    const html = shell(true);
    expect(html).toContain('>Refresh<');
    expect(html).toContain('data-refreshing="true"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('data-pixel-loader');
    expect(html).not.toContain('data-elapsed');
  });

  it('shows the clock on the button once the refresh passes 1.2s', () => {
    vi.useFakeTimers();
    try {
      const { container } = render(
        <Shell tab="board" onTab={() => {}} needCount={0} generatedAt={null} onRefresh={() => {}} theme="system" onTheme={() => {}} goals={null} nextInterview={null} refreshing>
          <p>body</p>
        </Shell>,
      );
      expect(container.querySelector('[data-refreshing] [data-elapsed]')).toBeNull();
      act(() => { vi.advanceTimersByTime(4300); });
      expect(container.querySelector('[data-refreshing] [data-elapsed]')!.textContent).toBe('4s');
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });
});
