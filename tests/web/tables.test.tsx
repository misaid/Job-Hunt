import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import CampaignDetail from '@/views/CampaignDetail';
import Campaigns from '@/views/Campaigns';
import People from '@/views/People';
import type { CampaignDetailPayload, CampaignsPayload, JobsPayload, PeoplePayload } from '../../src/shared/api-contract';

const campaigns: CampaignsPayload = {
  campaigns: [{
    campaignId: 'cmp_1', company: 'Acme, Inc.', roleTitle: 'Data Engineer', status: 'active', archivedAt: null,
    companyMediaKey: 'acme-inc', targets: 12, contacted: 3, accepted: 2, replied: 1, topScore: 61,
    createdAt: '2026-10-15T00:00:00.000Z',
  }],
};

const jobs: JobsPayload = {
  jobs: [
    { id: 'job_1', title: 'Data Engineer', company: 'Acme', location: 'Edmonton', workplaceType: 'hybrid', url: 'https://example.com/1', postedText: '1 day ago', postedAt: '2026-10-19T00:00:00.000Z', status: 'new', previousStatus: null, interviewAt: null, appliedAt: null, mediaKey: 'acme', campaignId: 'cmp_1', fit: 72, contacted: 2, accepted: 1, replied: 1 },
    { id: 'job_2', title: 'Platform Engineer', company: 'Globex', location: 'Remote (CA)', workplaceType: 'on_site', url: 'https://example.com/2', postedText: '3 days ago', postedAt: '2026-10-17T00:00:00.000Z', status: 'applied', previousStatus: null, interviewAt: null, appliedAt: null, mediaKey: null, campaignId: null, fit: null, contacted: 0, accepted: 0, replied: 0 },
  ],
};

const people: PeoplePayload = {
  people: [
    { id: 'per_1', name: 'Dana Reed', headline: 'Staff Engineer', company: 'Acme', profileSlug: 'dana-reed', profileUrl: 'https://www.linkedin.com/in/dana-reed', degree: 2, relationship: 'none', location: null, score: 61, status: 'requested', campaignId: 'cmp_1', campaignRole: 'Data Engineer', campaignCompany: 'Acme', mediaKey: 'dana-reed', discoveredAt: '2026-10-14T00:00:00.000Z' },
    { id: 'per_2', name: 'Bo Low', headline: 'Analyst', company: 'Globex', profileSlug: 'bo-low', profileUrl: 'https://www.linkedin.com/in/bo-low', degree: 1, relationship: 'none', location: null, score: 12, status: 'new', campaignId: 'cmp_1', campaignRole: 'Data Engineer', campaignCompany: 'Acme', mediaKey: null, discoveredAt: '2026-10-16T00:00:00.000Z' },
  ],
};

const detail: CampaignDetailPayload = {
  campaign: {
    id: 'cmp_1', company: 'Acme, Inc.', roleTitle: 'Data Engineer', status: 'active', archivedAt: null, companyMediaKey: 'acme-inc',
    targets: 12, contacted: 3, accepted: 2, replied: 1, topScore: 61, jobDescription: 'jd', jobUrl: null,
    companyUrl: 'https://www.linkedin.com/company/acme/',
    companyId: null,
  },
  jobs: [],
  targets: [{
    id: 'per_1', personId: 'per_1', name: 'Dana Reed', headline: 'Staff Engineer', company: 'Acme', profileSlug: 'dana-reed',
    profileUrl: 'https://www.linkedin.com/in/dana-reed', degree: 2, relationship: 'none', location: null,
    score: 61, status: 'requested', campaignId: 'cmp_1', campaignRole: 'Data Engineer', campaignCompany: 'Acme', mediaKey: 'dana-reed', discoveredAt: '2026-10-14T00:00:00.000Z', targetUpdatedAt: '2026-10-19T00:00:00.000Z', bestJobId: null,
  }],
};

describe('Campaigns', () => {
  it('links each campaign and shows its rollup', () => {
    const html = renderToStaticMarkup(<Campaigns payload={campaigns} onOpen={() => {}} />);
    expect(html).toContain('data-campaign="cmp_1"');
    expect(html).toContain('data-open-campaign="cmp_1"');
    expect(html).toContain('Acme, Inc.');
    expect(html).toContain('61');
  });

  it('shows a company logo when captured and a monogram when not', () => {
    const html = renderToStaticMarkup(<Campaigns payload={campaigns} onOpen={() => {}} />);
    expect(html).toContain('data-media-key="acme-inc"');
    expect(html).not.toContain('monogram');
    const without: CampaignsPayload = { campaigns: [{ ...campaigns.campaigns[0]!, companyMediaKey: null }] };
    const mono = renderToStaticMarkup(<Campaigns payload={without} onOpen={() => {}} />);
    expect(mono).toContain('monogram');
    expect(mono).not.toContain('<img');
  });

  it('renders an empty state for no campaigns', () => {
    expect(renderToStaticMarkup(<Campaigns payload={{ campaigns: [] }} onOpen={() => {}} />)).toContain('No campaigns yet');
  });

  it('shows everything unfiltered, with no status chips while every campaign shares one status', () => {
    const html = renderToStaticMarkup(<Campaigns payload={campaigns} onOpen={() => {}} />);
    expect(html).not.toContain('data-filter-chip="status:active"');
    expect(html).toContain('1 of 1 campaigns');
  });

  it('offers a status filter chip with the right count once statuses differ', () => {
    const base = campaigns.campaigns[0]!;
    const html = renderToStaticMarkup(<Campaigns payload={{ campaigns: [base, { ...base, campaignId: 'cmp_2', status: 'closed' }] }} onOpen={() => {}} />);
    expect(html).toContain('data-filter-chip="status:active"');
    expect(html).toContain('data-filter-chip="status:closed"');
    expect(html).toContain('2 of 2 campaigns');
  });
});

describe('People', () => {
  it('ranks people by score', () => {
    const html = renderToStaticMarkup(<People payload={people} />);
    const names = [...html.matchAll(/<span class="min-w-0 truncate">([^<]*)<\/span>/g)].map((match) => match[1]);
    expect(names).toEqual(['Dana Reed', 'Bo Low']);
  });

  it('keeps every column the old table had', () => {
    const html = renderToStaticMarkup(<People payload={people} />);
    for (const header of ['Name', 'headline', 'company', 'degree', 'relationship', 'status', 'score']) {
      expect(html).toContain(`>${header}<`);
    }
    expect(html).toContain('https://www.linkedin.com/in/dana-reed');
  });

  it('renders an empty state for no people', () => {
    expect(renderToStaticMarkup(<People payload={{ people: [] }} />)).toContain('No people yet');
  });

  it('offers status and relationship filter chips and a live match count', () => {
    const html = renderToStaticMarkup(<People payload={people} />);
    expect(html).toContain('data-filter-chip="status:requested"');
    expect(html).toContain('data-filter-chip="status:new"');
    expect(html).toContain('data-filter-chip="relationship:none"');
    expect(html).toContain('2 of 2 people');
  });

  it('scopes the roster to the high-score focus ids and offers a way back', () => {
    const html = renderToStaticMarkup(<People payload={people} focusIds={['per_1']} onClearFocus={() => {}} />);
    expect(html).toContain('data-focus-count');
    expect(html).toContain('Showing 1 high scorers');
    expect(html).toContain('data-clear-focus');
    expect(html).toContain('Dana Reed');
    expect(html).not.toContain('Bo Low');
    expect(html).toContain('1 of 1 people');
  });

  it('shows everyone when no focus scope is set', () => {
    expect(renderToStaticMarkup(<People payload={people} focusIds={null} />)).not.toContain('data-focus-count');
  });
});

describe('CampaignDetail', () => {
  it('lists ranked targets with the media route', () => {
    const html = renderToStaticMarkup(<CampaignDetail payload={detail} onBack={() => {}} />);
    expect(html).toContain('Dana Reed');
    expect(html).toContain('data-media-key="dana-reed"');
    expect(html).toContain('requested');
    expect(html).toContain('Acme, Inc. · Data Engineer');
  });

  it('offers a way back to the campaign list', () => {
    const html = renderToStaticMarkup(<CampaignDetail payload={detail} onBack={() => {}} />);
    expect(html).toContain('data-back');
    expect(html).toContain('All campaigns');
  });

  it('renders an empty state for a campaign without targets', () => {
    const empty: CampaignDetailPayload = { ...detail, targets: [] };
    expect(renderToStaticMarkup(<CampaignDetail payload={empty} onBack={() => {}} />)).toContain('No targets yet');
  });

  it('offers a status filter over the target list', () => {
    const html = renderToStaticMarkup(<CampaignDetail payload={detail} onBack={() => {}} />);
    expect(html).toContain('data-filter-chip="status:requested"');
    expect(html).toContain('1 of 1 targets');
  });
});
