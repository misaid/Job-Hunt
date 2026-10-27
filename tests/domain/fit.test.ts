import { describe, expect, it } from 'vitest';
import { scoreJobFit } from '../../src/domain/fit.js';
import type { CandidateProfile, Job } from '../../src/types.js';

const profile: CandidateProfile = {
  headline: 'Staff Platform Engineer',
  summary: 'Builds developer platforms and reliable services.',
  skills: ['TypeScript', 'Kubernetes', 'Postgres', 'Go'],
  targetRoles: ['Staff Platform Engineer', 'Platform Engineer'],
  proofPoints: ['Cut deploy time by 60%'],
  location: 'Vancouver',
  updatedAt: '2026-10-01T00:00:00.000Z',
};

const job = (overrides: Partial<Job> = {}): Job => ({
  id: 'job_1',
  postingId: '1',
  title: 'Senior Platform Engineer',
  company: 'Acme',
  location: 'Vancouver, BC',
  workplaceType: 'hybrid',
  url: 'https://www.linkedin.com/jobs/view/1',
  postedText: '1d',
  postedAt: null,
  status: 'new',
  firstSeenAt: '2026-10-01T00:00:00.000Z',
  lastSeenAt: '2026-10-01T00:00:00.000Z',
  ...overrides,
});

describe('scoreJobFit', () => {
  it('scores a strong title, skill, and location match highly', () => {
    const fit = scoreJobFit(profile, job(), 'We use TypeScript, Kubernetes, and Postgres. Go is a plus.');
    expect(fit.titleMatches).toContain('Platform Engineer');
    expect(fit.matchedSkills).toEqual(['TypeScript', 'Kubernetes', 'Postgres', 'Go']);
    expect(fit.missingSkills).toEqual([]);
    expect(fit.locationMatch).toBe(true);
    expect(fit.breakdown.title).toBe(40);
    expect(fit.breakdown.skills).toBe(50);
    expect(fit.breakdown.location).toBe(10);
    expect(fit.total).toBe(100);
    expect(fit.partial).toBe(false);
  });

  it('scores partial skill coverage lower and reports what is missing', () => {
    const fit = scoreJobFit(profile, job(), 'TypeScript and Postgres only.');
    expect(fit.matchedSkills).toEqual(['TypeScript', 'Postgres']);
    expect(fit.missingSkills).toEqual(['Kubernetes', 'Go']);
    expect(fit.breakdown.skills).toBe(25);
    expect(fit.total).toBeLessThan(100);
  });

  it('marks a score without a description as partial and skips the skill denominator', () => {
    const fit = scoreJobFit(profile, job());
    expect(fit.partial).toBe(true);
    expect(fit.breakdown.skills).toBe(0);
    expect(fit.total).toBe(50);
  });

  it('does not award title credit when neither a target role nor a skill appears', () => {
    const fit = scoreJobFit(profile, job({ title: 'Account Executive', location: 'Toronto' }), 'Sales quotas.');
    expect(fit.titleMatches).toEqual([]);
    expect(fit.breakdown.title).toBe(0);
    expect(fit.locationMatch).toBe(false);
    expect(fit.total).toBe(0);
  });

  it('is case-insensitive and tolerant of punctuation', () => {
    const fit = scoreJobFit(profile, job({ title: 'platform engineer' }), 'typescript, kubernetes');
    expect(fit.matchedSkills).toContain('TypeScript');
    expect(fit.titleMatches.length).toBeGreaterThan(0);
  });
});
