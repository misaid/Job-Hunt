import type { Degree, RawPerson, RawProfile, Relationship } from '../types.js';

const ENTITY_TYPES = ['com.linkedin.voyager.dash.identity.profile.Profile', 'com.linkedin.voyager.identity.shared.MiniProfile'];

function unescapeHtml(text: string): string {
  return text
    .replace(/&quot;/g, '"').replace(/&#34;/g, '"')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

export function extractJsonBlobs(html: string): unknown[] {
  const blobs: unknown[] = [];
  const candidates = [
    ...html.matchAll(/<code[^>]*>([\s\S]*?)<\/code>/gi),
    ...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi),
  ];
  for (const match of candidates) {
    const text = unescapeHtml(match[1] ?? '').trim();
    if (!text.startsWith('{') && !text.startsWith('[')) continue;
    try { blobs.push(JSON.parse(text)); } catch { /* not JSON, skip */ }
  }
  return blobs;
}

function walk(value: unknown, visit: (obj: Record<string, unknown>) => void): void {
  if (Array.isArray(value)) { for (const item of value) walk(item, visit); return; }
  if (value && typeof value === 'object') {
    visit(value as Record<string, unknown>);
    for (const child of Object.values(value as Record<string, unknown>)) walk(child, visit);
  }
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'text' in value && typeof (value as { text: unknown }).text === 'string') {
    return (value as { text: string }).text;
  }
  return '';
}

export function normalizeDegree(value: unknown): Degree {
  const numeric = typeof value === 'number' ? value : Number(value);
  return numeric === 1 || numeric === 2 || numeric === 3 ? (numeric as Degree) : null;
}

function companyFromHeadline(headline: string): string {
  const match = headline.match(/\bat\s+(.+)$/i);
  return match ? (match[1] ?? '').trim() : '';
}

export function mapSearchEntity(value: unknown): RawPerson | null {
  if (!value || typeof value !== 'object') return null;
  const obj = value as Record<string, unknown>;
  const slug = typeof obj.publicIdentifier === 'string' ? obj.publicIdentifier : '';
  if (!slug) return null;
  const type = typeof obj.$type === 'string' ? obj.$type : '';
  if (type && !ENTITY_TYPES.includes(type) && !type.endsWith('Profile')) return null;
  const first = textOf(obj.firstName);
  const last = textOf(obj.lastName);
  const headline = textOf(obj.headline);
  const distance = obj.distance && typeof obj.distance === 'object'
    ? (obj.distance as { distanceValue?: unknown }).distanceValue
    : undefined;
  return {
    profileSlug: slug,
    name: [first, last].filter(Boolean).join(' ') || slug,
    headline,
    company: companyFromHeadline(headline),
    profileUrl: `https://www.linkedin.com/in/${slug}/`,
    degree: normalizeDegree(distance),
    ...(typeof obj.locationName === 'string' ? { location: obj.locationName } : {}),
  };
}

export function parseSearchHtml(html: string): RawPerson[] {
  const seen = new Set<string>();
  const people: RawPerson[] = [];
  for (const blob of extractJsonBlobs(html)) {
    walk(blob, (obj) => {
      const person = mapSearchEntity(obj);
      if (person && !seen.has(person.profileSlug)) {
        seen.add(person.profileSlug);
        people.push(person);
      }
    });
  }
  return people;
}

function relationshipFromText(text: string): Relationship {
  if (/\bPending\b/i.test(text)) return 'pending';
  return 'none';
}

export function parseProfileHtml(html: string, slug: string): RawProfile {
  const people: RawPerson[] = [];
  for (const blob of extractJsonBlobs(html)) {
    walk(blob, (obj) => {
      const person = mapSearchEntity(obj);
      if (person?.profileSlug === slug) people.push(person);
    });
  }
  const base = people[0];
  const text = html
    .replace(/<(code|script)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');
  const mutual = text.match(/(\d+)\s+mutual connections?/i);
  const degree = base?.degree ?? normalizeDegree(text.match(/\b([123])(?:st|nd|rd)\b/)?.[1]);
  const relationship = degree === 1 ? 'connected' : relationshipFromText(text);
  return {
    profileSlug: slug,
    name: base?.name ?? slug,
    headline: base?.headline ?? '',
    company: base?.company ?? '',
    degree: degree ?? null,
    relationship,
    ...(base?.location ? { location: base.location } : {}),
    ...(mutual ? { mutualConnections: Number(mutual[1]) } : {}),
  };
}
