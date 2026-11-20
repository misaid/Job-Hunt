import { unresolvedPlaceholders } from './validation.js';

/** What a saved first-message template is filled from. A null value is never invented. */
export interface VariantFillContext {
  personName: string;
  company: string | null;
  roleTitle: string | null;
}

export interface VariantFillResult {
  text: string;
  /** Tokens still in `text` after filling, de-duplicated, in order of appearance. */
  unfilled: string[];
}

/** The bracket forms of the vocabulary `PLACEHOLDER_PATTERNS` in validation.ts recognises. */
const BRACKET_TOKEN =
  /\[\s*(first[\s_-]?name|last[\s_-]?name|full[\s_-]?name|name|role|title|job[\s_-]?title|company|company[\s_-]?name|position)\s*\]/gi;

/** Any other bracketed word or phrase a template author left for the owner to write. */
const ANY_BRACKET_TOKEN = /\[[^\][\n]+\]/g;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function present(value: string | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function valueFor(key: string, ctx: VariantFillContext): string | null {
  const words = ctx.personName.trim().split(/\s+/).filter(Boolean);
  const normalized = key.toLowerCase().replace(/[\s_-]+/g, '');
  switch (normalized) {
    case 'name':
    case 'firstname':
      return words[0] ?? null;
    case 'lastname':
      return words.length > 1 ? (words[words.length - 1] ?? null) : null;
    case 'fullname':
      return words.length > 0 ? words.join(' ') : null;
    case 'company':
    case 'companyname':
      return present(ctx.company);
    default:
      // role, title, jobtitle, position
      return present(ctx.roleTitle);
  }
}

/**
 * Fills a saved variant's bracket placeholders from the person and campaign. A token with no
 * value (missing company or role, a one-word name asked for a last name) stays in the text and
 * is listed in `unfilled`, so the owner finishes it by hand; nothing is invented.
 */
export function fillVariantTemplate(template: string, ctx: VariantFillContext): VariantFillResult {
  const text = template.replace(BRACKET_TOKEN, (token, key: string) => valueFor(key, ctx) ?? token);
  return { text, unfilled: leftoverTokens(text) };
}

/** The placeholder tokens still in `text`, de-duplicated, in order of appearance (what `fillVariantTemplate` reports as unfilled). */
export function leftoverTokens(text: string): string[] {
  const tokens = [...new Set([...unresolvedPlaceholders(text), ...(text.match(ANY_BRACKET_TOKEN) ?? [])])];
  const occurrences = tokens.flatMap((token) =>
    [...text.matchAll(new RegExp(escapeRegExp(token), 'g'))].map((m) => ({ token, start: m.index, end: m.index + token.length })),
  );
  // The validator also reports the `{x}` inside a `{{x}}`; an occurrence nested in a longer one is not a separate token.
  const standalone = occurrences
    .filter((o) => !occurrences.some((p) => p !== o && p.start <= o.start && o.end <= p.end && p.end - p.start > o.end - o.start))
    .sort((a, b) => a.start - b.start);
  return [...new Set(standalone.map((o) => o.token))];
}
