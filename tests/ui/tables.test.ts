import { describe, expect, it } from 'vitest';
import { renderCampaignDetail, renderCampaigns, renderJobs } from '../../src/ui/tables.js';
import type { CampaignDetailPayload, CampaignsPayload, JobsPayload } from '../../src/shared/api-contract.js';

const campaigns: CampaignsPayload = {
  campaigns: [{
    campaignId: 'cmp_1', company: 'Acme, Inc.', roleTitle: 'Data Engineer', status: 'active',
    companyMediaKey: 'acme-inc', targets: 12, contacted: 3, accepted: 2, replied: 1, topScore: 61,
  }],
};

const jobs: JobsPayload = {
  jobs: [
    { id: 'job_1', title: 'Data Engineer', company: 'Acme', location: 'Edmonton', workplaceType: 'hybrid', url: 'https://example.com/1', postedText: '1 day ago', postedAt: '2026-10-19T00:00:00.000Z', status: 'new', mediaKey: 'acme' },
    { id: 'job_2', title: 'Platform Engineer', company: 'Globex', location: 'Remote (CA)', workplaceType: 'on_site', url: 'https://example.com/2', postedText: '3 days ago', postedAt: '2026-10-17T00:00:00.000Z', status: 'applied', mediaKey: null },
  ],
};

describe('renderCampaigns', () => {
  it('links each campaign and shows its rollup', () => {
    const html = renderCampaigns(campaigns);
    expect(html).toContain('data-campaign="cmp_1"');
    expect(html).toContain('Acme, Inc.');
    expect(html).toContain('61');
  });

  it('shows a company logo when captured and a monogram when not', () => {
    const html = renderCampaigns(campaigns);
    expect(html).toContain('src="/media/company/acme-inc"');
    const without: CampaignsPayload = { campaigns: [{ ...campaigns.campaigns[0]!, companyMediaKey: 'globex' }] };
    expect(renderCampaigns(without)).toContain('class="monogram"');
  });

  it('renders an empty state for no campaigns', () => {
    expect(renderCampaigns({ campaigns: [] })).toContain('No campaigns yet');
  });
});

describe('renderJobs', () => {
  it('shows workplace type, status, and a link to the posting', () => {
    const html = renderJobs(jobs);
    expect(html).toContain('hybrid');
    expect(html).toContain('on site');
    expect(html).toContain('https://example.com/1');
    expect(html).toContain('applied');
  });

  it('keeps every job row in a dense table', () => {
    const html = renderJobs(jobs);
    expect(html).toContain('<table class="grid dense">');
    expect(html.match(/<tr>/g)?.length).toBe(3);
  });

  it('renders an empty state for no jobs', () => {
    expect(renderJobs({ jobs: [] })).toContain('No jobs yet');
  });
});

describe('renderCampaignDetail', () => {
  it('lists ranked targets with score breakdown parts', () => {
    const detail: CampaignDetailPayload = {
      campaign: { ...campaigns.campaigns[0]!, jobDescription: 'jd', jobUrl: null, companyUrl: 'https://www.linkedin.com/company/acme/' },
      targets: [{
        id: 'per_1', name: 'Dana Reed', headline: 'Staff Engineer', company: 'Acme', profileSlug: 'dana-reed',
        profileUrl: 'https://www.linkedin.com/in/dana-reed', degree: 2, relationship: 'none', location: null,
        score: 61, status: 'requested', campaignId: 'cmp_1', mediaKey: 'dana-reed', targetUpdatedAt: '2026-10-19T00:00:00.000Z',
      }],
    };
    const html = renderCampaignDetail(detail);
    expect(html).toContain('Dana Reed');
    expect(html).toContain('src="/media/person/dana-reed"');
    expect(html).toContain('requested');
  });
});
