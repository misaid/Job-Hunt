// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import ReviewDialog from '@/components/ReviewDialog';
import { FOCUSABLE_SELECTOR, lockBodyScroll, tabTarget } from '@/lib/modal-focus';
import type { ReviewResult } from '../../src/shared/api-contract';

const review: ReviewResult = {
  approvalId: 'apr_1', text: 'Hi Mohamed, quick question.', textHash: 'abc',
  recipient: { personId: 'per_1', name: 'Mohamed Said', profileUrl: 'https://www.linkedin.com/in/mohamed-said', mediaKey: null },
  checks: ['No forbidden characters'], expiresAt: '2026-10-27T12:00:00.000Z',
};

afterEach(cleanup);

function setup(over: { sending?: boolean } = {}) {
  const onCancel = vi.fn();
  const onConfirm = vi.fn();
  const view = render(
    <div>
      <button type="button">opener</button>
      <ReviewDialog review={review} onConfirm={onConfirm} onCancel={onCancel} sending={over.sending ?? false} error={null} />
    </div>,
  );
  return { onCancel, onConfirm, view };
}

describe('ReviewDialog as a modal', () => {
  it('moves focus to the safe button, not the one that sends', () => {
    setup();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Back to editing' }));
  });

  it('closes on Escape and on a backdrop press, but not on a press inside the dialog', () => {
    const { onCancel } = setup();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement as HTMLElement);
    expect(onCancel).toHaveBeenCalledTimes(2);
    fireEvent.mouseDown(screen.getByRole('dialog'));
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it('does not close while a send is in flight', () => {
    const { onCancel } = setup({ sending: true });
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement as HTMLElement);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('keeps Tab inside the dialog in both directions', () => {
    setup();
    const back = screen.getByRole('button', { name: 'Back to editing' });
    const confirm = screen.getByRole('button', { name: /Yes, send to/ });
    confirm.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByRole('link'));
    screen.getByRole('link').focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(confirm);
    back.focus();
  });

  it('pulls focus back in when it was outside', () => {
    setup();
    (screen.getByText('opener') as HTMLElement).focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByRole('link'));
  });

  it('returns focus to what opened it when it closes', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const { view } = setup();
    expect(document.activeElement).not.toBe(opener);
    view.unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});

describe('modal scroll lock', () => {
  it('holds the page still while the dialog is open and hands back what it found', () => {
    document.body.style.overflow = 'clip';
    const { view } = setup();
    expect(document.body.style.overflow).toBe('hidden');
    view.unmount();
    expect(document.body.style.overflow).toBe('clip');
    document.body.style.overflow = '';
  });

  it('stays locked until the last of several stacked modals closes, in any order', () => {
    const first = lockBodyScroll();
    const second = lockBodyScroll();
    expect(document.body.style.overflow).toBe('hidden');
    first();
    expect(document.body.style.overflow).toBe('hidden');
    first(); // releasing twice counts once
    expect(document.body.style.overflow).toBe('hidden');
    second();
    expect(document.body.style.overflow).toBe('');
  });

  it('leaves focus alone on close when the owner has already moved it somewhere on purpose', () => {
    const opener = document.createElement('button');
    const elsewhere = document.createElement('button');
    document.body.append(opener, elsewhere);
    opener.focus();
    const { view } = setup();
    elsewhere.focus();
    view.unmount();
    expect(document.activeElement).toBe(elsewhere);
    opener.remove();
    elsewhere.remove();
  });
});

describe('modal focus helpers', () => {
  it('wraps at both ends and leaves the middle to the browser', () => {
    expect(tabTarget(3, 2, false)).toBe(0);
    expect(tabTarget(3, 0, true)).toBe(2);
    expect(tabTarget(3, 1, false)).toBeNull();
    expect(tabTarget(3, -1, false)).toBe(0);
    expect(tabTarget(3, -1, true)).toBe(2);
    expect(tabTarget(0, -1, false)).toBeNull();
  });

  it('counts textareas and skips disabled controls', () => {
    document.body.innerHTML = '<div><button disabled>a</button><button>b</button><textarea></textarea><textarea disabled></textarea><input disabled><input><a href="#">c</a></div>';
    const found = [...document.querySelectorAll(FOCUSABLE_SELECTOR)].map((node) => node.tagName.toLowerCase());
    expect(found).toEqual(['button', 'textarea', 'input', 'a']);
  });
});
