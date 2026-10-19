import type { Degree, PersonaKind, ScoreBreakdown } from '../types.js';

export const DEFAULT_ROLE_ALIASES: Record<string, string[]> = {
  engineer: ['engineer', 'developer', 'sre', 'programmer', 'software', 'backend', 'frontend', 'full stack', 'fullstack', 'platform'],
  designer: ['designer', 'design', 'ux', 'ui', 'product design'],
  product: ['product manager', 'product owner', 'product'],
  data: ['data scientist', 'data engineer', 'analyst', 'machine learning', 'ml', 'analytics'],
  marketing: ['marketing', 'growth', 'demand gen', 'brand', 'content'],
  sales: ['sales', 'account executive', 'business development', 'revenue', 'partnerships'],
  finance: ['finance', 'accounting', 'fp&a', 'controller', 'treasury'],
  recruiter: ['recruiter', 'talent', 'sourcer', 'people partner', 'hr'],
};

const RECRUITER_SIGNALS = ['recruiter', 'talent', 'sourcer', 'talent acquisition', 'people partner', 'human resources'];

const MANAGER_SIGNALS = ['head of', 'director', 'vp', 'vice president', 'manager', 'lead', 'chief', 'founder', 'cto', 'ceo'];

export interface RankInput {
  headline: string | null | undefined;
  roleTitle: string;
  degree: Degree;
  mutualConnections?: number;
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

function findAliasGroup(role: string): [string, string[]] | undefined {
  return Object.entries(DEFAULT_ROLE_ALIASES).find(
    ([key, aliases]) => role.includes(key) || aliases.some((alias) => role.includes(alias)),
  );
}

export function resolveFunctionKeywords(roleTitle: string): string[] {
  const role = normalize(roleTitle);
  const group = findAliasGroup(role);
  if (group) return group[1];
  return role.split(' ').filter((word) => word.length >= 4);
}

export function rankPerson(input: RankInput): ScoreBreakdown {
  const headline = normalize(input.headline ?? '');
  const isBlank = headline.length === 0;

  const role = normalize(input.roleTitle);
  const group = findAliasGroup(role);
  const functionKeywords = group ? group[1] : role.split(' ').filter((word) => word.length >= 4);
  // A strong match requires the role title to map to a functional alias group;
  // fallback keywords (an unrecognized title) only earn partial credit.
  const strongMatch = !isBlank && group !== undefined && functionKeywords.some((keyword) => headline.includes(keyword));
  const roleWords = role.split(' ').filter((word) => word.length >= 4);
  const partialMatch = !isBlank && roleWords.some((word) => headline.includes(word));

  const functionRelevance = strongMatch ? 40 : partialMatch ? 25 : 0;

  let personaKind: PersonaKind = 'other';
  let persona = 0;
  if (!isBlank && RECRUITER_SIGNALS.some((signal) => headline.includes(signal))) {
    personaKind = 'recruiter';
    persona = 20;
  } else if (!isBlank && MANAGER_SIGNALS.some((signal) => headline.includes(signal))) {
    personaKind = 'hiring_manager';
    persona = 25;
  } else if (strongMatch) {
    personaKind = 'peer';
    persona = 18;
  }

  const degreeBonus = input.degree === 1 ? 15 : input.degree === 2 ? 8 : 0;
  const mutualBonus = Math.min(10, 2 * (input.mutualConnections ?? 0));
  const unknownTitlePenalty = isBlank ? 10 : 0;

  const raw = functionRelevance + persona + degreeBonus + mutualBonus - unknownTitlePenalty;
  const total = Math.max(0, Math.min(100, raw));

  return { functionRelevance, persona, personaKind, degreeBonus, mutualBonus, unknownTitlePenalty, total };
}
