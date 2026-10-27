import { describe, expect, it } from 'vitest';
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

describe('Board', () => {
  it('shows the four stage columns with counts, and no New column', () => {
    const html = render([job('a', 'applied'), job('b', 'applied'), job('c', 'onsite')]);
    for (const name of ['Applied', 'Phone screen', 'Onsite', 'Offer']) expect(html).toContain(`>${name}<`);
    expect(html).not.toContain('New jobs');
    expect(html.match(/data-stage="/g)).toHaveLength(4);
    expect(html).toMatch(/data-stage="applied"[^>]*>.*?<h3[^>]*>Applied<span[^>]*>2</s);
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
    expect(html).toContain('aria-label="Clear Role a"');
  });

  it('offers to move a card on, except from Offer', () => {
    const html = render([job('a', 'applied'), job('o', 'offer')]);
    expect(html).toContain('Move to Phone screen →');
    expect(html.match(/Move to /g)).toHaveLength(1);
  });

  it('says what an empty Offer column is for', () => {
    expect(render([job('a', 'applied')])).toContain('Drag a job here when an offer lands.');
  });

  it('counts cleared jobs in the Cleared jobs header', () => {
    const html = render([job('a', 'applied'), job('x', 'skipped', { previousStatus: 'onsite' })]);
    expect(html).toMatch(/Cleared jobs<\/b><span[^>]*>1</);
    expect(html).toContain('1 applications');
  });

  it('wraps long titles inside the card rather than pushing the buttons out', () => {
    const html = render([job('a', 'applied', { title: 'Principal Staff Distinguished Platform Engineer, Data Infrastructure and Reliability' })]);
    expect(html).toContain('min-w-0');
    expect(html).toContain('shrink-0');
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

