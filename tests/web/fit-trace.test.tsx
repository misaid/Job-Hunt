// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import JobPanel from '@/components/JobPanel';
import { FitTrace, fitSteps } from '@/components/FitTrace';
import type { JobDetailPayload } from '../../src/shared/api-contract';

type Fit = NonNullable<JobDetailPayload['fit']>;
const fit: Fit = { total: 83, partial: false, breakdown: { title: 40, skills: 33, location: 10 }, matchedSkills: ['Python', 'SQL'], missingSkills: ['Rust'] };

afterEach(cleanup);

describe('fitSteps', () => {
  it('reads the title, skills and location steps off the breakdown', () => {
    const steps = fitSteps(fit);
    expect(steps.map((s) => [s.key, s.score, s.max])).toEqual([['title', 40, 40], ['skills', 33, 50], ['location', 10, 10]]);
    expect(steps[1]!.text).toBe('2 of 3 skills from your profile appear in the description.');
  });
  it('says what a half title score and a zero mean', () => {
    expect(fitSteps({ ...fit, breakdown: { title: 20, skills: 0, location: 0 } })[0]!.text).toContain('one of your skills is');
    expect(fitSteps({ ...fit, breakdown: { title: 0, skills: 0, location: 0 } })[0]!.text).toContain('Neither');
    expect(fitSteps({ ...fit, breakdown: { title: 0, skills: 0, location: 0 } })[2]!.text).toContain('does not match');
  });
  it('skips the skills step when there was no description', () => {
    expect(fitSteps({ ...fit, partial: true, matchedSkills: [], missingSkills: [] }).map((s) => s.key)).toEqual(['title', 'location']);
  });
});

describe('FitTrace', () => {
  it('renders nothing with no fit', () => {
    const { container } = render(<FitTrace fit={null} />);
    expect(container.innerHTML).toBe('');
  });

  it('is a real button, collapsed by default, wired to its region', () => {
    render(<FitTrace fit={fit} />);
    const button = screen.getByRole('button', { name: 'How this fit was scored' });
    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('type')).toBe('button');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    const region = document.getElementById(button.getAttribute('aria-controls')!)!;
    expect(region).not.toBeNull();
    expect(region.getAttribute('role')).toBe('region');
    expect(region.getAttribute('aria-labelledby')).toBe(button.id);
    expect(region.getAttribute('data-open')).toBe('false');
    expect(region.hasAttribute('inert')).toBe(true);
    // Nothing from the trace is in the document until it is opened.
    expect(screen.queryByText('Title')).toBeNull();
    expect(region.textContent).toBe('');
  });

  it('opens on click, shows the steps, bars and skill chips, and closes again', async () => {
    render(<FitTrace fit={fit} />);
    const button = screen.getByRole('button', { name: 'How this fit was scored' });
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const region = document.getElementById(button.getAttribute('aria-controls')!)!;
    await waitFor(() => expect(region.getAttribute('data-open')).toBe('true'));
    expect(region.hasAttribute('inert')).toBe(false);
    expect(region.querySelectorAll('[data-fit-step]')).toHaveLength(3);
    expect(region.textContent).toContain('40/40');
    expect(region.textContent).toContain('33/50');
    expect(region.querySelector('[data-fit-step="title"] [data-fit-bar]')!.getAttribute('data-fit-bar')).toBe('mint');
    expect(region.querySelector('[data-fit-step="skills"] [data-fit-bar]')!.getAttribute('data-fit-bar')).toBe('mint');
    const matched = [...region.querySelectorAll('[data-skill="matched"]')].map((n) => n.textContent);
    const missing = [...region.querySelectorAll('[data-skill="missing"]')].map((n) => n.textContent);
    expect(matched).toEqual(['Python', 'SQL']);
    expect(missing).toEqual(['Rust']);
    expect(region.querySelector('[data-fit-partial]')).toBeNull();
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    await waitFor(() => expect(region.getAttribute('data-open')).toBe('false'));
    expect(region.hasAttribute('inert')).toBe(true);
  });

  it('says in one line that a partial fit had no description, and does not invent skills', () => {
    render(<FitTrace defaultOpen fit={{ ...fit, partial: true, total: 50, breakdown: { title: 40, skills: 0, location: 10 }, matchedSkills: [], missingSkills: [] }} />);
    expect(screen.getAllByText('No description was available, so skills were not scored.')).toHaveLength(1);
    expect(document.querySelector('[data-fit-step="skills"]')).toBeNull();
    expect(document.querySelector('[data-skill]')).toBeNull();
  });

  it('can start open for tests and stories', () => {
    render(<FitTrace defaultOpen fit={fit} />);
    expect(screen.getByRole('button', { name: 'How this fit was scored' }).getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('[data-fit-step="location"]')).not.toBeNull();
  });
});

describe('JobPanel with the trace', () => {
  const detail: JobDetailPayload = {
    job: { id: 'job_1', title: 'Data Engineer', company: 'Acme', location: 'Edmonton', workplaceType: 'hybrid', url: '', postedText: '', postedAt: null, status: 'applied', previousStatus: null, interviewAt: null, appliedAt: null, mediaKey: null, campaignId: null, fit: 83, contacted: 0, accepted: 0, replied: 0 },
    fit, description: 'We use Python.', campaign: null, topContacts: [],
  };
  const html = (d: JobDetailPayload) => renderToStaticMarkup(
    <JobPanel detail={d} onClose={() => {}} onOpenCampaign={() => {}} onOpenOutreach={() => {}} onClear={() => {}} onRestore={() => {}} onSetInterview={() => {}} onSaveDescription={async () => {}} />,
  );
  it('has the collapsed trace after the skills and keeps the existing fit copy once', () => {
    const out = html(detail);
    expect(out).toContain('How this fit was scored');
    expect(out).toContain('aria-expanded="false"');
    expect(out.split('Skills match · 33/50')).toHaveLength(2);
    expect(out.split('✓ Python')).toHaveLength(2);
    expect(out.indexOf('>Skills<')).toBeLessThan(out.indexOf('How this fit was scored'));
  });
  it('has no trace without a fit', () => {
    expect(html({ ...detail, fit: null })).not.toContain('How this fit was scored');
  });
});
