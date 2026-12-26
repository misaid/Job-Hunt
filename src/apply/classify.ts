import type { ApplyFieldKind, ApplyProfile } from './types.js';
import { classifyField, normalizeLabel } from './field-map.js';

/** Field kinds that are never free text, even when they land in a textarea. */
const NON_NARRATIVE_KINDS: ApplyFieldKind[] = [
  'resume_file',
  'cover_letter_file',
  'eeo',
  'status_screen',
];

/** Phrasings that ask the applicant to write something in their own words. */
const NARRATIVE_INTENT =
  /\b(why|what interests you|tell us about|about yourself|cover letter|anything else|additional information|describe|motivation|accomplishment|challenge|project|role description|message to|strength|weakness|how would you|what makes you)\b/;

const ASKS_RE = /\b(describe|explain|tell us|why|how (many|much|often|did|do|would)|have you|do you|are you|did you|will you|would you|can you|could you|feel|comfortable|examples?|contributions?|intend|plan)\b/;

/** True for a kind a textarea can only mention: knock-out questions and files keep their own handling. */
function isEssayMention(kind: ApplyFieldKind): boolean {
  return kind !== 'unknown' && kind !== 'cover_letter_text' && kind !== 'work_auth' && kind !== 'sponsorship' && !NON_NARRATIVE_KINDS.includes(kind);
}

/**
 * Decide whether a form field expects a written answer worth drafting.
 *
 * Deterministic profile fields are excluded even when they render as a
 * textarea, and file uploads / EEO / status screens are always excluded so the
 * copilot never drafts over something that must stay manual. Pure and local:
 * no DOM, no network, no model.
 */
export function isNarrativeField(input: { label: string; type: string; maxLength?: number }): boolean {
  const type = (input.type || '').toLowerCase();
  // A written answer lives in a text box. Choices, uploads, numbers and dates are never drafted.
  if (type !== '' && type !== 'text' && type !== 'textarea') return false;
  const label = normalizeLabel(input.label);
  // A work or education "Role Description" is filled from the resume's own bullets, so Claude Code never drafts it.
  if (/\brole description\b/.test(label)) return false;
  let kind = classifyField({ label: input.label, type }).kind;
  // A question that merely mentions a profile detail ("include your GitHub", "describe your time at university") is an essay, not that box.
  if (type === 'textarea' && isEssayMention(kind) && ASKS_RE.test(label)) kind = 'unknown';
  if (NON_NARRATIVE_KINDS.includes(kind)) return false;
  if (kind !== 'unknown' && kind !== 'cover_letter_text') return false;
  if (type === 'textarea') return true;
  if (kind === 'cover_letter_text') return true;
  return NARRATIVE_INTENT.test(label);
}

/** Countries and regions a work authorization question may name, matched on the normalized label. */
const LABEL_COUNTRY_RE = /\b(united states of america|united states|usa|u s a|u s|canada|united kingdom|uk|european union|europe|eu|australia|germany|india)\b/g;

const COUNTRY_ALIASES: Record<string, string> = {
  'united states of america': 'us', 'united states': 'us', usa: 'us', 'u s a': 'us', 'u s': 'us', us: 'us', america: 'us',
  'united kingdom': 'uk', uk: 'uk', 'great britain': 'uk', britain: 'uk', england: 'uk',
  'european union': 'eu', europe: 'eu', eu: 'eu',
};

function canonCountry(s: string): string {
  const n = normalizeLabel(s);
  return COUNTRY_ALIASES[n] ?? n;
}

/**
 * True when a work authorization or sponsorship question names a country or region other than the
 * profile's country ("authorized to work in the United States?" for a Canadian profile). The profile's
 * answer is about its own country, so such a question is never answered from it.
 */
export function namesOtherCountry(label: string, profileCountry: string | undefined): boolean {
  const named = Array.from(normalizeLabel(label).matchAll(LABEL_COUNTRY_RE), (m) => canonCountry(m[1] ?? ''));
  if (named.length === 0) return false;
  const mine = canonCountry(profileCountry ?? '');
  return named.some((c) => c !== mine);
}

/**
 * Build human-readable warnings for questions that can silently reject an
 * application. Nothing here is answered automatically: status screens are
 * flagged and left to the applicant, and sponsorship / work authorization are
 * surfaced so the profile answer can be confirmed against the form wording.
 */
export function knockoutWarnings(
  profile: Partial<ApplyProfile>,
  fields: Array<{ label: string; type: string; kind?: ApplyFieldKind }>,
): string[] {
  const out: string[] = [];
  for (const f of fields) {
    const kind = f.kind ?? classifyField({ label: f.label, type: f.type }).kind;
    const label = f.label;
    if (kind === 'sponsorship' && profile.sponsorship) {
      out.push(`⚠️ KNOCK-OUT WARNING: The form asks "${label}". Profile sponsorship answer: "${profile.sponsorship}". This may trigger rejection. Confirm how to answer or skip.`);
    }
    if (kind === 'work_auth' && profile.workAuthorization) {
      out.push(`⚠️ KNOCK-OUT WARNING: The form asks "${label}". Profile work authorization: "${profile.workAuthorization}". Confirm the answer matches.`);
    }
    if (kind === 'sponsorship' && !profile.sponsorship) {
      out.push(`⚠️ KNOCK-OUT WARNING: The form asks "${label}" and the profile has no sponsorship answer. Left blank; answer it yourself.`);
    }
    if (kind === 'work_auth' && !profile.workAuthorization) {
      out.push(`⚠️ KNOCK-OUT WARNING: The form asks "${label}" and the profile has no work authorization answer. Left blank; answer it yourself.`);
    }
    if ((kind === 'work_auth' || kind === 'sponsorship') && namesOtherCountry(label, profile.country)) {
      out.push(`⚠️ KNOCK-OUT WARNING: The form asks "${label}", which names a different country than your profile${profile.country ? ` (${profile.country})` : ''}. Left blank; answer it yourself.`);
    }
    if (kind === 'yoe' || kind === 'degree' || kind === 'salary' || kind === 'work_mode' || kind === 'relocate') {
      const [noun, value] = kind === 'yoe' ? ['years of experience', profile.yoe]
        : kind === 'degree' ? ['degree', profile.degree]
          : kind === 'salary' ? ['salary expectation', profile.desiredComp]
            : kind === 'relocate' ? ['work mode or relocation', profile.willingToRelocate || profile.workMode]
              : ['work mode or relocation', profile.workMode];
      out.push(value
        ? `⚠️ KNOCK-OUT CHECK: The form asks "${label}" (${noun}). Profile answer: "${value}". Confirm it fits the posting before continuing.`
        : `⚠️ KNOCK-OUT CHECK: The form asks "${label}" (${noun}) and the profile has no answer. Left blank; answer it yourself.`);
    }
    if (kind === 'status_screen') {
      out.push(`⚠️ STATUS-SCREEN WARNING: The form asks "${label}". This may screen for immigration status rather than work authorization. Do not auto-answer; review carefully.`);
    }
  }
  return out;
}
