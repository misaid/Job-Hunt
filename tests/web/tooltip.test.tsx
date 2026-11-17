// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import Shell from '@/components/Shell';
import { JobCard } from '@/components/JobCard';
import { Tip } from '@/components/ui/tooltip';
import type { JobPayload } from '../../src/shared/api-contract';

beforeEach(() => {
  // Radix measures the trigger to place the tooltip; jsdom has no ResizeObserver.
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const job: JobPayload = { id: 'job_1', title: 'Data Engineer', company: 'Acme', location: 'Edmonton', workplaceType: 'hybrid', url: 'https://example.com/1', postedText: '1 day ago', postedAt: '2026-10-19T00:00:00.000Z', status: 'applied', previousStatus: null, interviewAt: null, appliedAt: null, mediaKey: null, campaignId: null, fit: 72, contacted: 0, accepted: 0, replied: 0 };

describe('tooltips on icon-only buttons', () => {
  it('a Tip works with no provider above it and leaves the control its accessible name', async () => {
    render(<Tip label="Archive this job"><button type="button" aria-label="Archive Data Engineer">x</button></Tip>);
    const button = screen.getByRole('button', { name: 'Archive Data Engineer' });
    expect(button.getAttribute('title')).toBeNull();
    fireEvent.focus(button);
    expect((await screen.findByRole('tooltip')).textContent).toBe('Archive this job');
  });

  it('the shell buttons keep their names and drop the native title', async () => {
    render(
      <Shell tab="board" onTab={() => {}} needCount={0} generatedAt={null} onRefresh={() => {}} theme="system" onTheme={() => {}} goals={null} nextInterview={null} onPalette={() => {}}>
        <p>body</p>
      </Shell>,
    );
    const search = screen.getByRole('button', { name: 'Search and jump' });
    const theme = screen.getByRole('button', { name: 'Theme: system. Switch to light' });
    expect(search.getAttribute('title')).toBeNull();
    expect(theme.getAttribute('title')).toBeNull();
    fireEvent.focus(theme);
    expect((await screen.findByRole('tooltip')).textContent).toBe('Theme: system');
  });

  it('the job card buttons keep their names, and the grip keeps its drag handle marks', () => {
    render(<JobCard job={job} onOpenJob={() => {}} onClear={() => {}} onAdvance={() => {}} onDrop={() => {}} onHover={() => {}} />);
    const grip = screen.getByRole('button', { name: 'Drag Data Engineer to another stage' });
    expect(grip.hasAttribute('data-drag-handle')).toBe(true);
    expect(grip.className).toContain('touch-none');
    for (const name of ['Details for Data Engineer', 'Archive Data Engineer']) {
      expect(screen.getByRole('button', { name }).getAttribute('title')).toBeNull();
    }
    expect(grip.getAttribute('title')).toBeNull();
  });
});
