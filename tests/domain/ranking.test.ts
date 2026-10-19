import { describe, expect, it } from 'vitest';
import { rankPerson, resolveFunctionKeywords } from '../../src/domain/ranking.js';

describe('resolveFunctionKeywords', () => {
  it('maps a role title to its function alias group', () => {
    expect(resolveFunctionKeywords('Staff Engineer')).toContain('engineer');
    expect(resolveFunctionKeywords('Senior Product Designer')).toContain('ux');
  });

  it('falls back to the significant words of an unknown role title', () => {
    const keywords = resolveFunctionKeywords('Chief of Staff');
    expect(keywords).toContain('chief');
    expect(keywords.every((k) => k.length >= 4)).toBe(true);
  });
});

describe('rankPerson', () => {
  it('scores a peer engineer, 2nd degree, with two mutuals', () => {
    const score = rankPerson({ headline: 'Software Engineer at Acme', roleTitle: 'Staff Engineer', degree: 2, mutualConnections: 2 });
    expect(score.functionRelevance).toBe(40);
    expect(score.personaKind).toBe('peer');
    expect(score.persona).toBe(18);
    expect(score.degreeBonus).toBe(8);
    expect(score.mutualBonus).toBe(4);
    expect(score.total).toBe(70);
  });

  it('prefers a hiring manager over a peer when both signals are present', () => {
    const score = rankPerson({ headline: 'Engineering Manager, Platform', roleTitle: 'Staff Engineer', degree: 1 });
    expect(score.personaKind).toBe('hiring_manager');
    expect(score.persona).toBe(25);
    expect(score.degreeBonus).toBe(15);
    expect(score.total).toBe(80);
  });

  it('classifies recruiters and caps the mutual bonus at 10', () => {
    const score = rankPerson({ headline: 'Technical Recruiter at Acme', roleTitle: 'Staff Engineer', degree: null, mutualConnections: 99 });
    expect(score.personaKind).toBe('recruiter');
    expect(score.persona).toBe(20);
    expect(score.mutualBonus).toBe(10);
    expect(score.total).toBe(30);
  });

  it('applies the unknown-title penalty for blank or private headlines', () => {
    for (const headline of ['', '   ', null, undefined]) {
      const score = rankPerson({ headline, roleTitle: 'Staff Engineer', degree: 2 });
      expect(score.unknownTitlePenalty).toBe(10);
      expect(score.total).toBe(0);
      expect(Number.isFinite(score.total)).toBe(true);
    }
  });

  it('gives partial credit for a shared function word and clamps to 0..100', () => {
    const partial = rankPerson({ headline: 'Architect at Globex', roleTitle: 'Solutions Architect', degree: 2 });
    expect(partial.functionRelevance).toBe(25);
    const clamped = rankPerson({ headline: 'Director of Engineering', roleTitle: 'Engineer', degree: 1, mutualConnections: 99 });
    expect(clamped.total).toBeLessThanOrEqual(100);
  });

  it('returns an other persona with no relevance for an unrelated headline', () => {
    const score = rankPerson({ headline: 'Pastry Chef at Bistro', roleTitle: 'Staff Engineer', degree: 3 });
    expect(score.personaKind).toBe('other');
    expect(score.functionRelevance).toBe(0);
    expect(score.total).toBe(0);
  });
});
