// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import Outreach from '@/views/Outreach';
import type { SummaryPayload } from '../../src/shared/api-contract';

const payload = {
  generatedAt: '2026-11-29T12:00:00.000Z',
  counts: { sent: 16, accepted: 5, pendingApprovals: 2 },
  rungs: { pendingApprovals: 0, groups: [] },
} as unknown as SummaryPayload;

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.parse(payload.generatedAt)); });
afterEach(() => { vi.useRealTimers(); });

const action = (name: string) => {
  const match = screen.getAllByRole('button').find((button) => button.textContent?.trim() === name);
  if (!match) throw new Error(`no action button named ${name}`);
  return match;
};
const cls = (button: HTMLElement) => button.getAttribute('class') ?? '';

describe('Outreach action buttons on a phone', () => {
  it('makes Check inbox a filled primary button on phones', () => {
    render(<Outreach payload={payload} />);
    const button = cls(action('Check inbox'));
    expect(button).toContain('max-md:bg-primary');
    expect(button).toContain('max-md:text-primary-foreground');
  });

  it('gives Check accepted a border on phones so it reads as tappable', () => {
    render(<Outreach payload={payload} />);
    expect(cls(action('Check accepted'))).toContain('max-md:border');
  });

  it('gives Triage mode a border on phones when off so it reads as tappable', () => {
    render(<Outreach payload={payload} />);
    expect(cls(action('Triage mode'))).toContain('max-md:border');
  });

  it('keeps every action button at 44px on phones', () => {
    render(<Outreach payload={payload} />);
    for (const name of ['Check inbox', 'Check accepted', 'Triage mode']) {
      expect(cls(action(name))).toContain('max-md:h-11');
    }
  });
});
