import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import CampaignDetail from '@/views/CampaignDetail';
import type { CampaignDetailPayload, CampaignTargetPayload, JobPayload } from '../../src/shared/api-contract';

const job = (id: string, title: string): JobPayload => ({
  id, title, company: 'Acme', location: 'Edmonton', workplaceType: 'hybrid', url: '', postedText: '', postedAt: null, status: 'applied',
  previousStatus: null, interviewAt: null, appliedAt: null, mediaKey: null, campaignId: 'cmp_1', fit: 70, contacted: 0, accepted: 0, replied: 0,
});
const target = (n: number, bestJobId: string | null): CampaignTargetPayload => ({
  id: `per_${n}`, personId: `per_${n}`, name: `Person ${n}`, headline: 'Engineer', company: 'Acme', profileSlug: `s${n}`, profileUrl: '',
  degree: 2, relationship: 'none', location: null, score: 50, status: 'requested', campaignId: 'cmp_1', campaignRole: 'x', campaignCompany: 'Acme',
  mediaKey: null, discoveredAt: '2026-10-01T00:00:00.000Z', targetUpdatedAt: '2026-10-02T00:00:00.000Z', bestJobId,
});
const detail = (jobs: JobPayload[], targets: CampaignTargetPayload[]): CampaignDetailPayload => ({
  campaign: { id: 'cmp_1', company: 'Acme', roleTitle: 'Data Engineer', status: 'active', archivedAt: null, companyMediaKey: null, targets: targets.length, contacted: 0, accepted: 0, replied: 0, topScore: 50, jobDescription: '', jobUrl: null, companyUrl: null, companyId: null },
  jobs, targets,
});
const render = (p: CampaignDetailPayload) => renderToStaticMarkup(<CampaignDetail payload={p} onBack={() => {}} onOpenJob={() => {}} />);

describe('CampaignDetail archive control', () => {
  it('offers Archive on a live campaign and Restore, with an archived chip, on an archived one', () => {
    const live = render(detail([], []));
    expect(live).toContain('Archive');
    expect(live).not.toContain('Restore');
    const base = detail([], []);
    const archived = render({ ...base, campaign: { ...base.campaign, archivedAt: '2026-10-10T00:00:00.000Z' } });
    expect(archived).toContain('Restore');
    expect(archived).toContain('>Archived<');
  });
});

describe('CampaignDetail header', () => {
  it('writes the target count as text, singular for one', () => {
    const base = detail([], []);
    const many = render({ ...base, campaign: { ...base.campaign, targets: 9 } });
    expect(many).toContain('9\u00a0targets');
    expect(many).not.toContain('campaign.targets');
    expect(render({ ...base, campaign: { ...base.campaign, targets: 1 } })).toContain('1\u00a0target\u00a0·');
  });
});

describe('CampaignDetail jobs', () => {
  it('lists the campaign jobs with an Open job button each', () => {
    const html = render(detail([job('j1', 'Data Engineer'), job('j2', 'Platform Engineer')], [target(1, 'j1')]));
    expect(html).toContain('Jobs');
    expect(html.match(/Open job/g)).toHaveLength(2);
  });

  it('shows the Best for column and a job filter only with two or more jobs', () => {
    const two = render(detail([job('j1', 'Data Engineer'), job('j2', 'Platform Engineer')], [target(1, 'j2')]));
    expect(two).toContain('best for');
    expect(two).toContain('aria-label="Filter by job"');
    const one = render(detail([job('j1', 'Data Engineer')], [target(1, null)]));
    expect(one).not.toContain('best for');
    expect(one).not.toContain('Filter by job');
  });

  it('copes with a campaign that has no jobs', () => {
    const html = render(detail([], [target(1, null)]));
    expect(html).toContain('No jobs yet.');
  });
});

describe('CampaignDetail touch targets', () => {
  it('gives the company inputs, target names and profile links a 44px touch target', () => {
    const html = renderToStaticMarkup(
      <CampaignDetail
        payload={detail([], [target(1, null)])}
        onBack={() => {}}
        onOpenJob={() => {}}
        onOpenPerson={() => {}}
      />
    );
    const inputs = [...html.matchAll(/<input\b[^>]*>/g)].map(([tag]) => tag);
    expect(inputs.filter((tag) => tag.includes('pointer-coarse:h-11')).length).toBeGreaterThanOrEqual(2);

    const nameButtons = [...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)].filter(([, body = '']) => body.includes('Person 1'));
    expect(nameButtons.length).toBe(1);
    expect(nameButtons[0]?.[0]).toContain('pointer-coarse:min-h-11');

    const profileLinks = [...html.matchAll(/<a\b[^>]*aria-label="Open LinkedIn profile"[^>]*>([\s\S]*?)<\/a>/g)];
    expect(profileLinks.length).toBe(1);
    expect(profileLinks[0]?.[0]).toContain('pointer-coarse:-m-3');
    expect(profileLinks[0]?.[1]).toContain('pointer-coarse:h-5');

    const withLinks = renderToStaticMarkup(
      <CampaignDetail
        payload={{
          ...detail([], [target(1, null)]),
          campaign: { ...detail([], []).campaign, companyUrl: 'https://www.linkedin.com/company/acme/', jobUrl: 'https://example.test/job', jobDescription: 'Role details' },
        }}
        onBack={() => {}}
        onOpenJob={() => {}}
        onOpenPerson={() => {}}
      />
    );
    const navLinks = [...withLinks.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/g)].filter(([, body = '']) => /Company|Job posting/.test(body));
    expect(navLinks.length).toBe(2);
    for (const [tag = ''] of navLinks) expect(tag).toContain('pointer-coarse:min-h-11');

    const summaries = [...withLinks.matchAll(/<summary\b[^>]*>([\s\S]*?)<\/summary>/g)];
    for (const label of ['Company link', 'Job description']) {
      const summary = summaries.find(([, body = '']) => body.includes(label));
      expect(summary?.[0]).toContain('pointer-coarse:min-h-11');
    }
  });
});

describe('CampaignDetail company link and labels', () => {
  it('keeps the company link editor in a collapsed disclosure, not an always-open form', () => {
    const html = render(detail([], [target(1, null)]));
    expect(html).toMatch(/<details[^>]*id="company-ids"(?![^>]*\sopen)[^>]*>/);
    expect(html).toContain('Company link');
    expect(html).toContain('Clear both');
  });

  it('writes target statuses and relationships as words and leaves an unset relationship empty', () => {
    const base = detail([], [{ ...target(1, null), status: 'not_reached_out' }]);
    const html = render(base);
    expect(html).toContain('>Not reached out<');
    expect(html).not.toContain('not_reached_out<');
    expect(html).not.toContain('n/a');
    expect(html).not.toContain('>none<');
  });

  it('gives the company, job posting and Open job links one style', () => {
    const base = detail([job('j1', 'Data Engineer')], [target(1, null)]);
    const html = render({ ...base, campaign: { ...base.campaign, companyUrl: 'https://www.linkedin.com/company/acme/', jobUrl: 'https://example.test/job' } });
    expect(html).toContain('>Company<');
    expect(html).toContain('Job posting');
    const styled = html.match(/font-medium text-accent-foreground hover:underline/g) ?? [];
    expect(styled.length).toBeGreaterThanOrEqual(3);
  });
});
