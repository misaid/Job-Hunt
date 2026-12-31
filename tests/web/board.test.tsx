// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render as renderView, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import Board, { JobsList } from '@/views/Board';
import type { JobPayload, JobsPayload } from '../../src/shared/api-contract';

const job = (id: string, status: string, over: Partial<JobPayload> = {}): JobPayload => ({
  id, title: `Role ${id}`, company: 'Acme', location: 'Edmonton', workplaceType: 'hybrid', url: '', postedText: '2 days ago',
  postedAt: '2026-10-10T00:00:00.000Z', status, previousStatus: null, interviewAt: null, appliedAt: null, mediaKey: null,
  campaignId: null, fit: 72, contacted: 0, accepted: 0, replied: 0, ...over,
});

const render = (jobs: JobPayload[]) => renderToStaticMarkup(
  <Board payload={{ jobs } as JobsPayload} onOpenJob={() => {}} />,
);

afterEach(() => { cleanup(); });

describe('Board', () => {
  it('keeps the top-bar open count in step with board search', () => {
    renderView(<Board payload={{ jobs: [job('a', 'applied'), job('b', 'onsite', { company: 'Globex' })] } as JobsPayload} onOpenJob={() => {}} />);
    expect(screen.getByRole('status', { name: '2 open applications' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search jobs'), { target: { value: 'Globex' } });
    expect(screen.getByRole('status', { name: '1 open application' })).toBeTruthy();
  });

  it('shows the five stage columns with counts, and no New column', () => {
    const html = render([job('a', 'applied'), job('b', 'applied'), job('c', 'onsite')]);
    for (const name of ['Campaign started', 'Applied', 'Phone screen', 'Onsite', 'Offer']) expect(html).toContain(`>${name}<`);
    expect(html).not.toContain('New jobs');
    expect(html.match(/data-stage="/g)).toHaveLength(5);
    expect(html).toMatch(/data-stage="applied"[^>]*>.*?<h2[^>]*>Applied<span[^>]*>2</s);
  });

  it('leaves new and rejected jobs off the board', () => {
    const html = render([job('a', 'applied'), job('n', 'new'), job('r', 'rejected')]);
    expect(html).toContain('Role a');
    expect(html).not.toContain('Role n');
    expect(html).not.toContain('Role r');
  });

  it('gives each card a details button and a clear button with the job title', () => {
    const html = render([job('a', 'applied')]);
    expect(html).toContain('aria-label="Details for Role a"');
    expect(html).toContain('aria-label="Archive Role a"');
  });

  it('offers to move a card on, except from Offer', () => {
    const html = render([job('a', 'applied'), job('o', 'offer')]);
    // The arrow is its own aria-hidden icon (it nudges on hover), so the label reads "Move to Phone screen".
    expect(html).toMatch(/Move to Phone screen<svg[^>]*aria-hidden="true"/);
    expect(html.match(/Move to /g)).toHaveLength(1);
  });

  it('counts archived jobs in the Archive header', () => {
    const html = render([job('a', 'applied'), job('x', 'skipped', { previousStatus: 'onsite' })]);
    expect(html).toMatch(/Archive<\/b><span[^>]*>1</);
    expect(html).not.toContain('drag a card');
  });

  it('gives the Rejected and Archive disclosure rows a 44px touch target', () => {
    const html = render([job('x', 'skipped'), job('r', 'rejected')]);
    expect(html.match(/aria-expanded="false"[^>]*class="[^"]*min-h-11 w-full/g)).toHaveLength(2);
    expect(html).not.toContain('min-h-10 w-full');
  });
});

describe('JobsList', () => {
  const list = (jobs: JobPayload[]) => renderToStaticMarkup(<JobsList jobs={jobs} onOpenJob={() => {}} onStage={() => {}} initialFilter="rejected" />);

  it('offers a Rejected filter that shows rejected jobs, with a disabled stage option', () => {
    const html = list([job('a', 'applied'), job('r', 'rejected')]);
    expect(html).toContain('>Rejected<');
    expect(html).toContain('Role r');
    expect(html).not.toContain('Role a');
    expect(html).toMatch(/<option[^>]*value="rejected"[^>]*disabled/);
  });
});
