import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import JobPanel from '@/components/JobPanel';
import type { CampaignTargetPayload, JobDetailPayload } from '../../src/shared/api-contract';

const contact = (n: number, score: number): CampaignTargetPayload => ({
  id: `per_${n}`, personId: `per_${n}`, name: `Contact ${n}`, headline: 'Engineer', company: 'Acme', profileSlug: `c${n}`,
  profileUrl: '', degree: 2, relationship: 'none', location: null, score, status: 'requested', campaignId: 'cmp_1',
  campaignRole: 'Data Engineer', campaignCompany: 'Acme', mediaKey: null, discoveredAt: '2026-10-01T00:00:00.000Z',
  targetUpdatedAt: '2026-10-02T00:00:00.000Z', bestJobId: null,
});

const base: JobDetailPayload = {
  job: {
    id: 'job_1', title: 'Data Engineer', company: 'Acme', location: 'Edmonton', workplaceType: 'hybrid', url: '', postedText: '2 days ago',
    postedAt: '2026-10-10T00:00:00.000Z', status: 'onsite', previousStatus: null, interviewAt: null, appliedAt: null, mediaKey: null,
    campaignId: 'cmp_1', fit: 80, contacted: 0, accepted: 0, replied: 0,
  },
  fit: { total: 83, partial: false, breakdown: { title: 40, skills: 33, location: 10 }, matchedSkills: ['Python', 'SQL'], missingSkills: ['Rust'] },
  description: 'We use Python and SQL daily.',
  campaign: { id: 'cmp_1', company: 'Acme', targets: 4 },
  topContacts: [contact(1, 90), contact(2, 60), contact(3, 30)],
};

const noop = () => {};
const render = (detail: JobDetailPayload) => renderToStaticMarkup(
  <JobPanel detail={detail} onClose={noop} onOpenCampaign={noop} onOpenOutreach={noop} onClear={noop} onRestore={noop} onSetInterview={noop} onSaveDescription={async () => {}} />,
);

describe('JobPanel', () => {
  it('shows the fit breakdown, skills, and best contacts', () => {
    const html = render(base);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="Data Engineer"');
    expect(html).toContain('Skills match · 33/50');
    expect(html).toContain('Title match · 40/40');
    expect(html).toContain('Location · 10/10');
    expect(html).toContain('✓ Python');
    expect(html).toContain('Rust');
    expect(html).toContain('Contact 1');
    expect(html).toContain('Open in Outreach');
    expect(html).toContain('Archive job');
  });

  it('labels the big score and writes contact status as words', () => {
    const html = render(base);
    expect(html).toMatch(/>Fit<\/div><div[^>]*>83</);
    expect(html).toContain('>Requested<');
    expect(html).not.toContain('>requested<');
    expect(render({ ...base, topContacts: [{ ...contact(1, 90), status: 'not_reached_out' }] })).toContain('>Not reached out<');
  });

  it('links to the whole campaign when there are more contacts than shown', () => {
    expect(render(base)).toContain('See all 4 in Acme campaign →');
    expect(render({ ...base, campaign: { id: 'cmp_1', company: 'Acme', targets: 3 } })).toContain('Open Acme campaign →');
  });

  it('copes with a job that has no campaign, description, or profile', () => {
    const html = render({ ...base, fit: null, description: '', campaign: null, topContacts: [], job: { ...base.job, campaignId: null, fit: null } });
    expect(html).toContain('No description saved.');
    expect(html).toContain('No contacts found.');
    expect(html).not.toContain('campaign →');
    expect(html).not.toContain('Skills match');
  });

  it('says when fit is partial because there is no description', () => {
    const html = render({ ...base, description: '', fit: { ...base.fit!, partial: true, matchedSkills: [], missingSkills: [] } });
    expect(html).toContain('Skills unknown without a description');
    // With skill chips on show, the line would contradict them.
    expect(render({ ...base, description: '', fit: { ...base.fit!, partial: true } })).not.toContain('Skills unknown');
  });

  it('offers Restore, not Outreach, for an archived job', () => {
    const html = render({ ...base, job: { ...base.job, status: 'skipped', previousStatus: 'onsite' } });
    expect(html).toContain('>Archived<');
    expect(html).toContain('Restore');
    expect(html).not.toContain('Open in Outreach');
    expect(html).not.toContain('Archive job');
  });

  it('is a modal dialog', () => {
    expect(render(base)).toContain('aria-modal="true"');
  });

  it('lets you set an interview time, and clear one that is set', () => {
    const none = render(base);
    expect(none).toContain('aria-label="Interview time"');
    expect(none).not.toContain('Clear interview');
    const set = render({ ...base, job: { ...base.job, interviewAt: '2026-10-30T20:00:00.000Z' } });
    expect(set).toContain('Clear interview');
  });

  it('has no interview field for an archived job', () => {
    expect(render({ ...base, job: { ...base.job, status: 'skipped', previousStatus: 'onsite' } })).not.toContain('Interview time');
  });

  it('offers to paste a description when none is saved, and an edit when one is', () => {
    expect(render({ ...base, description: '' })).toContain('Paste the description');
    const html = render(base);
    expect(html).toContain('Edit');
    expect(html).not.toContain('Paste the description');
  });
});
