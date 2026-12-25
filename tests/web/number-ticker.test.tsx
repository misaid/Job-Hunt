// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { NumberTicker } from '../../src/web/components/NumberTicker';

const asCount = (n: number): string => String(Math.round(n));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('NumberTicker', () => {
  it('renders the final number when there is no browser (server render)', () => {
    expect(renderToString(<NumberTicker value={56} format={asCount} />)).toContain('56');
  });

  it('shows the final number straight away when the browser cannot report motion preferences', () => {
    render(<span data-testid="n"><NumberTicker value={38} format={asCount} /></span>);
    expect(screen.getByTestId('n').textContent).toBe('38');
  });

  it('shows the final number straight away when the user asked for reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    render(<span data-testid="n"><NumberTicker value={38} format={asCount} /></span>);
    expect(screen.getByTestId('n').textContent).toBe('38');
  });

  it('starts at zero and settles on the value when motion is allowed', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    render(<span data-testid="n"><NumberTicker value={40} format={asCount} /></span>);
    expect(screen.getByTestId('n').textContent).toBe('0');
    await waitFor(() => expect(screen.getByTestId('n').textContent).toBe('40'), { timeout: 3000 });
  });
});
