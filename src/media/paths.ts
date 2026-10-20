import path from 'node:path';
import type { MediaKind } from '../types.js';

const MAX_KEY_LENGTH = 80;

/**
 * A filesystem-safe fragment usable as a media key and file name. Anything that
 * is not a lowercase letter, digit, dot, underscore, or hyphen becomes a hyphen;
 * leading and trailing separators are removed so a key can never become a path
 * segment like `..` or start with `/`.
 */
export function safeMediaKey(raw: string): string {
  const cleaned = (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  if (cleaned.length === 0) return 'unknown';
  return cleaned.slice(0, MAX_KEY_LENGTH).replace(/[-.]+$/g, '') || 'unknown';
}

export function personMediaKey(profileSlug: string): string {
  return safeMediaKey(profileSlug);
}

/**
 * Companies are keyed by name, not by numeric id: a company reached through a
 * campaign (`Campaign.company`) and the same company reached through a job
 * posting (`Job.company`) must resolve to one shared logo.
 */
export function companyMediaKey(company: string): string {
  return safeMediaKey(company);
}

export function mediaDirFor(kind: MediaKind): string {
  return kind === 'person' ? 'media/people' : 'media/companies';
}

/** Path relative to the data dir. */
export function mediaFileFor(kind: MediaKind, key: string): string {
  return `${mediaDirFor(kind)}/${safeMediaKey(key)}.png`;
}

export function mediaAbsPath(dataDir: string, file: string): string {
  return path.join(dataDir, file);
}
