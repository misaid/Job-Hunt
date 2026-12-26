import type { ApplyFieldKind } from './types.js';

export interface FieldInput {
  label: string;
  type: string;
  name?: string;
  autocomplete?: string;
  options?: string[];
}

export interface FieldMatch {
  kind: ApplyFieldKind;
  confidence: 'exact' | 'ambiguous' | 'none';
  reason: string;
}

/**
 * Lowercase a label and strip the punctuation ATS forms add around it, so rules
 * only ever see words: "First Name *:" -> "first name".
 */
export function normalizeLabel(s: string): string {
  return (s || '')
    .toLowerCase()
    .replace(/[*:：]/g, ' ')
    .replace(/[^\p{L}\p{N}\s/+-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const RULES: Array<{ kind: ApplyFieldKind; re: RegExp; confidence?: FieldMatch['confidence'] }> = [
  // Status screens must stay ahead of work_auth: "authorized to work ... on a
  // permanent basis" is a knock-out question, not a profile fact.
  // Citizenship, nationality, US-person / ITAR / export-control and clearance questions are status screens
  // too: "Country of citizenship" must never be read as a location field.
  { kind: 'status_screen', re: /\b(citizen\w*|nationality|u\.?s\.? person|u s person|itar|export control\w*|security clearance|permanent resident|permanent basis|green card holder)\b/ },
  // EEO sits right after status screens so a word like "state" or "name" in an EEO label cannot win first.
  // It is filled only from answers saved in the profile.
  { kind: 'eeo', re: /\b(gender|race|ethnicity|veteran|protected veteran|disability|sexual orientation|demographic|pronouns?|transgender|lgbtq\w*)\b/ },
  // "Authorized to work ... without requiring sponsorship" asks if you may work, so the answer is yes, not the sponsorship answer.
  { kind: 'work_auth', re: /\b(work|employ\w*|authori[sz]ed|eligible)\b[^?]*\bwithout (requiring |needing |the need for |needing the )?(visa |employer |immigration )*sponsor/ },
  { kind: 'sponsorship', re: /\b(sponsorship|visa sponsorship|require (a )?visa|need (a )?visa)\b/ },
  { kind: 'work_auth', re: /\b(legally authorized|authorized to work|work authorization|right to work)\b/ },
  // Profile facts forms ask for often. They sit ahead of the first-name rule so "preferred first name" is not a legal first name.
  { kind: 'preferred_name', re: /\b(preferred (first )?name|nickname|goes by|known as)\b/ },
  { kind: 'school', re: /^(?!.*\b(high school|diploma|degree|ged|hear|find out|found|e ?mail|address|phone|zip|postal|district)\b).*\b(school|university|college|institution)\b/ },
  { kind: 'field_of_study', re: /\b(field of study|major|discipline|area of study)\b/ },
  { kind: 'graduation', re: /\bgraduat\w*\b/ },
  { kind: 'gpa', re: /\b(gpa|grade point)\b/ },
  { kind: 'current_employer', re: /\b(current|most recent|present|latest) (company|employer|organi[sz]ation)\b/ },
  { kind: 'current_title', re: /\b(current|most recent|present|latest) (job )?(title|role|position)\b/ },
  { kind: 'how_heard', re: /\b(how did you (hear|find|learn)|hear about (us|this|the)|where did you (hear|find|learn))\b/ },
  { kind: 'legal_age', re: /\b(18 years|over 18|at least 18|18 or older|legal (working )?age|age of majority)\b/ },
  { kind: 'office_days', re: /\b(days?\b.*\b(in|at) (the |an )?office|in office days|(office|on ?site)\b.*\bdays per week|days per week\b.*\b(office|on ?site))\b/ },
  { kind: 'relocate', re: /\brelocat\w*\b/ },
  { kind: 'travel', re: /^(?!.*\b(industry|agency|software|experience)\b).*\btravel\w*\b/ },
  { kind: 'timezone', re: /\btime ?zone\b/ },
  { kind: 'language', re: /^(?!.*\b(programming|coding|code|software|technical|framework)\b).*(\b(english|language)\b.*\b(proficien\w*|fluen\w*|level|speak\w*)\b|\bfluen\w* in english\b)/ },
  { kind: 'drivers_license', re: /\b(driver s|drivers|driving) licen[cs]e\b/ },
  { kind: 'background_check', re: /\bbackground (check|screening|investigation)\b/ },
  { kind: 'first_name', re: /\b(first name|given name)\b/ },
  { kind: 'last_name', re: /\b(last name|surname|family name)\b/ },
  { kind: 'full_name', re: /\b(full name|legal name|^name$)\b/ },
  { kind: 'email', re: /\b(email|e mail)\b/ },
  // "Mobile app experience" is not a phone number: a bare "mobile" counts only as the whole label.
  { kind: 'phone', re: /\b(phone|telephone|mobile (phone|number)|cell)\b|^mobile$/ },
  { kind: 'linkedin', re: /\blinkedin\b/ },
  { kind: 'github', re: /\bgithub\b/ },
  { kind: 'portfolio', re: /\b(portfolio|website|personal site|personal url)\b/ },
  { kind: 'location_city', re: /\b(city|current location)\b/ },
  // A bare "Location" could be city, region or country; flag it, do not fill it.
  { kind: 'location_city', re: /^location$/, confidence: 'ambiguous' },
  // "State your salary expectations" is not a location: only the bare word or a clear location question.
  { kind: 'location_state', re: /^(state|province|region|territory)( ?(\/|or|and|,) ?(state|province|region|territory))*$|\b(your|current|home) (state|province|region)\b/ },
  { kind: 'location_country', re: /\bcountry\b/ },
  { kind: 'postal', re: /\b(postal|zip)\b/ },
  { kind: 'address', re: /\b(address|street)\b/ },
  { kind: 'availability', re: /\b(start date|availability|notice period|when can you start)\b/ },
  {
    kind: 'salary',
    re: /\b(salary|compensation|pay|pay rate|salary range|compensation range|pay range|expected (salary|compensation|pay)|desired (salary|compensation|pay))\b/,
  },
  { kind: 'yoe', re: /\b(years of experience|years.*experience)\b/ },
  { kind: 'degree', re: /\b(degree|highest education|education level)\b/ },
  { kind: 'work_mode', re: /\b(relocat\w*|remote|hybrid|onsite|in office|commute)\b/ },
  { kind: 'resume_file', re: /\b(resume|cv|curriculum vitae)\b/ },
  { kind: 'cover_letter_file', re: /\bcover letter\b/ },
];

/**
 * Deterministic label -> field-kind classification. Pure and local: no DOM, no
 * network, no model. Anything not matched stays `unknown` so the caller leaves
 * it for a human.
 */
export function classifyField(input: FieldInput): FieldMatch {
  const label = normalizeLabel(input.label);
  const type = (input.type || '').toLowerCase();
  if (type === 'email' || /\bemail\b/.test(label)) {
    return { kind: 'email', confidence: 'exact', reason: 'email' };
  }
  for (const rule of RULES) {
    if (!rule.re.test(label)) continue;
    // Past/current salary is not the expected salary the profile holds.
    if (rule.kind === 'salary' && /\b(salary history|past salary|current salary|current compensation|previous salary)\b/.test(label)) {
      return { kind: 'unknown', confidence: 'none', reason: 'salary-history-not-mapped' };
    }
    // A cover letter written into a textarea is drafted, not uploaded.
    if (rule.kind === 'cover_letter_file' && type !== 'file') {
      return { kind: 'cover_letter_text', confidence: 'exact', reason: 'cover-letter-text' };
    }
    // Mentioning a resume in prose does not make the field a file upload.
    if (rule.kind === 'resume_file' && type !== 'file') {
      return { kind: 'unknown', confidence: 'none', reason: 'resume-mentioned-not-file' };
    }
    // "Years of experience with Python" is a per-skill answer the profile's single total cannot give.
    if (rule.kind === 'yoe' && /\bexperience\b.*\b(with|in|using|on|at|as)\b\s+\S/.test(label)) {
      return { kind: 'yoe', confidence: 'ambiguous', reason: 'yoe-per-skill' };
    }
    // A phone extension is not the phone number, so it is never filled from the profile.
    if (rule.kind === 'phone' && /\b(ext|extension)\b/.test(label)) {
      return { kind: 'unknown', confidence: 'none', reason: 'phone-extension-not-mapped' };
    }
    return { kind: rule.kind, confidence: rule.confidence ?? 'exact', reason: rule.kind };
  }
  return { kind: 'unknown', confidence: 'none', reason: 'no-rule' };
}
