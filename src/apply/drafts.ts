import { AppError } from '../errors.js';
import { assertHumanized } from '../humanize/gate.js';
import type { ApplyDraftRequest } from './types.js';

/** Shape accepted by Store.enqueueApplyDraftRequest. */
export type ApplyDraftRequestPayload = Omit<
  ApplyDraftRequest,
  'id' | 'status' | 'createdAt' | 'updatedAt' | 'draft' | 'humanized' | 'needsReview' | 'error'
>;

const JD_SNIPPET_MAX = 2000;
const COVER_LETTER_EXCERPT_MAX = 800;
const MAX_PROFILE_FACTS = 12;
const MAX_RESUME_BULLETS = 8;

/** Trim, then cap at `max` characters (the last one becomes an ellipsis when cut). */
export function capText(s: string, max: number): string {
  const t = (s ?? '').trim();
  return t.length <= max ? t : t.slice(0, max - 1).trimEnd() + '…';
}

function cleanList(items: string[], max: number): string[] {
  return items.map((s) => (s ?? '').trim()).filter(Boolean).slice(0, max);
}

/**
 * Build the capped request a drafting worker receives. Only the fields below are copied, so nothing
 * else on the inputs (tokens, credentials) can leak into it. Undefined optional keys are omitted.
 */
export function buildDraftRequestPayload(input: {
  field: { id: string; label: string; type: string; required: boolean; maxLength?: number };
  job: { title: string; company: string; url: string; jd: string };
  profileFacts: string[];
  resumeBullets: string[];
  coverLetterExcerpt?: string;
  jobId?: string;
  applicationId?: string;
}): ApplyDraftRequestPayload {
  const excerpt = capText(input.coverLetterExcerpt ?? '', COVER_LETTER_EXCERPT_MAX);
  return {
    ...(input.jobId !== undefined ? { jobId: input.jobId } : {}),
    ...(input.applicationId !== undefined ? { applicationId: input.applicationId } : {}),
    fieldId: input.field.id,
    fieldLabel: input.field.label,
    fieldType: input.field.type,
    required: input.field.required,
    ...(input.field.maxLength !== undefined ? { maxLength: input.field.maxLength } : {}),
    job: {
      title: input.job.title,
      company: input.job.company,
      url: input.job.url,
      jdSnippet: capText(input.job.jd, JD_SNIPPET_MAX),
    },
    context: {
      profileFacts: cleanList(input.profileFacts, MAX_PROFILE_FACTS),
      resumeBullets: cleanList(input.resumeBullets, MAX_RESUME_BULLETS),
      ...(excerpt ? { coverLetterExcerpt: excerpt } : {}),
    },
    constraints: { factualOnly: true, noInvention: true, humanizeRequired: true, tone: 'concise_human' },
  };
}

/**
 * Validate a drafted answer before it is stored as ready: non-empty, no unresolved [placeholders],
 * within `maxLength` (never truncated silently) and humanized. Returns the trimmed text.
 */
export function assertDraftReady(
  deps: { config: { jobhuntDir: string; requireHumanizer: boolean } },
  text: string,
  maxLength?: number,
): string {
  const t = (text ?? '').trim();
  if (!t) throw new AppError('INVALID_INPUT', 'Draft text is required.', 'Provide the humanized answer text.');
  if (/\[[^\]]+\]/.test(t)) throw new AppError('INVALID_INPUT', 'Draft contains unresolved [placeholders].', 'Replace every [placeholder] with real content, then humanize the text again.');
  if (maxLength !== undefined && t.length > maxLength) {
    throw new AppError('INVALID_INPUT', `Draft is ${t.length} characters, over the ${maxLength} character limit.`, 'Shorten the answer and humanize it again.', { length: t.length, maxLength });
  }
  assertHumanized(deps, t);
  return t;
}
