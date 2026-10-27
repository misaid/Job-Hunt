import type { CandidateProfile, Job } from '../types.js';

export interface JobFit {
  total: number;
  matchedSkills: string[];
  missingSkills: string[];
  titleMatches: string[];
  locationMatch: boolean;
  /** True when no description was available, so skill coverage is unknown. */
  partial: boolean;
  breakdown: { title: number; skills: number; location: number };
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

function containsTerm(haystack: string, term: string): boolean {
  const needle = normalize(term);
  if (!needle) return false;
  if (/^[a-z0-9+#.\- ]+$/.test(needle)) {
    // Word boundaries keep "go" from matching "good" while allowing C++, C#,
    // and dotted names to match as written.
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(haystack);
  }
  return haystack.includes(needle);
}

/**
 * Deterministic, explainable fit: title relevance, skill coverage, and
 * location. No model call, no network, and the same inputs always produce the
 * same number — a ranking aid, not a hiring decision.
 */
export function scoreJobFit(profile: CandidateProfile, job: Job, description?: string): JobFit {
  const hasDescription = typeof description === 'string' && description.trim() !== '';
  const title = normalize(job.title);
  const body = normalize(`${job.title}\n${hasDescription ? description : ''}`);

  const titleMatches = profile.targetRoles.filter((role) => containsTerm(title, role));
  let titleScore = titleMatches.length > 0 ? 40 : 0;
  if (titleScore === 0 && profile.skills.some((skill) => containsTerm(title, skill))) titleScore = 20;

  const matchedSkills = hasDescription
    ? profile.skills.filter((skill) => containsTerm(body, skill))
    : [];
  const missingSkills = profile.skills.filter((skill) => !matchedSkills.includes(skill));
  const skillScore = hasDescription && profile.skills.length > 0
    ? Math.round((matchedSkills.length / profile.skills.length) * 50)
    : 0;

  const locationMatch = profile.location !== undefined
    && profile.location.trim() !== ''
    && containsTerm(normalize(job.location), profile.location);

  const total = Math.max(0, Math.min(100, titleScore + skillScore + (locationMatch ? 10 : 0)));
  return {
    total,
    matchedSkills,
    missingSkills,
    titleMatches,
    locationMatch,
    partial: !hasDescription,
    breakdown: { title: titleScore, skills: skillScore, location: locationMatch ? 10 : 0 },
  };
}
