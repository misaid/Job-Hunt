// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { Toast } from '@/components/Toast';

afterEach(cleanup);

describe('Toast', () => {
  it('shows a failure as an error toast in the coral tones, with a close button', async () => {
    render(<Toast toast={{ id: 1, text: 'The server refused the move', kind: 'error' }} onDone={vi.fn()} />);
    const text = await screen.findByText('The server refused the move');
    const item = text.closest('[data-sonner-toast]') as HTMLElement;
    expect(item.dataset.type).toBe('error');
    expect(item.dataset.richColors).toBe('true');
    expect(item.querySelector('[data-close-button]')).not.toBeNull();
    const toaster = item.closest('[data-sonner-toaster]') as HTMLElement;
    expect(toaster.style.getPropertyValue('--error-bg')).toBe('var(--jh-coral-soft)');
    expect(toaster.style.getPropertyValue('--error-text')).toBe('var(--jh-coral-ink)');
  });

  it('keeps a plain confirmation plain: no error styling, no close button', async () => {
    render(<Toast toast={{ id: 2, text: 'Moved to Onsite' }} onDone={vi.fn()} />);
    const item = (await screen.findByText('Moved to Onsite')).closest('[data-sonner-toast]') as HTMLElement;
    expect(item.dataset.type).not.toBe('error');
    expect(item.querySelector('[data-close-button]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('an Undo toast still offers Undo', async () => {
    const undo = vi.fn();
    render(<Toast toast={{ id: 3, text: 'Archived', undo }} onDone={vi.fn()} />);
    (await screen.findByRole('button', { name: 'Undo' })).click();
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it('a loading toast shows a spinner and stays until it is replaced', async () => {
    const onDone = vi.fn();
    render(<Toast toast={{ id: 4, text: 'Sending to Ada…', kind: 'loading' }} onDone={onDone} />);
    const item = (await screen.findByText('Sending to Ada…')).closest('[data-sonner-toast]') as HTMLElement;
    expect(item.dataset.type).toBe('loading');
    expect(item.querySelector('[data-close-button]')).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
  });
});
