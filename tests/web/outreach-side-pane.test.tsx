// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { FitRing } from '@/components/FitRing';
import * as OutreachView from '@/views/Outreach';

afterEach(cleanup);

describe('Outreach fit ring (replaces the Fit/Details side card)', () => {
  it('the side card is gone from the Outreach view', () => {
    expect('SidePane' in OutreachView).toBe(false);
    const source = readFileSync('src/web/views/Outreach.tsx', 'utf8');
    expect(source).not.toContain('side-pane-details');
    expect(source).not.toContain('<SidePane');
  });

  it('colours the ring by the Fit pill bands and names the score', () => {
    const { rerender } = render(<FitRing fit={66} size={36}><span>avatar</span></FitRing>);
    let ring = document.querySelector('[data-fit-ring]') as HTMLElement;
    expect(ring.getAttribute('data-fit-ring')).toBe('mint');
    expect(ring.getAttribute('title')).toBe('Fit 66');
    expect(screen.getByText('Fit 66').className).toContain('sr-only');
    const badge = ring.querySelector('[data-fit-badge]') as HTMLElement;
    expect(badge.textContent).toBe('66');
    expect(badge.className).toContain('bg-mint-soft');

    rerender(<FitRing fit={40} size={36}><span>avatar</span></FitRing>);
    ring = document.querySelector('[data-fit-ring]') as HTMLElement;
    expect(ring.getAttribute('data-fit-ring')).toBe('sun');
    expect((ring.querySelector('[data-fit-badge]') as HTMLElement).className).toContain('bg-sun-soft');

    rerender(<FitRing fit={null} size={36}><span>avatar</span></FitRing>);
    ring = document.querySelector('[data-fit-ring]') as HTMLElement;
    expect(ring.getAttribute('data-fit-ring')).toBe('mute');
    expect(ring.getAttribute('title')).toBe('No fit score');
    // No score, no arc: just the track.
    expect(ring.querySelectorAll('circle').length).toBe(1);
  });

  it('draws the arc for the share of 100', () => {
    render(<FitRing fit={50} size={36}><span>avatar</span></FitRing>);
    const arcs = document.querySelectorAll('[data-fit-ring] circle');
    expect(arcs.length).toBe(2);
    const [shown, total] = (arcs[1]!.getAttribute('stroke-dasharray') ?? '').split(' ').map(Number);
    expect(shown! / total!).toBeCloseTo(0.5, 2);
  });
});
