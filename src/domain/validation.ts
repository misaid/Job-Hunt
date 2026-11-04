import { AppError } from '../errors.js';
import type { Settings } from '../types.js';

export function normalizeMessage(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function charCount(text: string): number {
  return [...text].length;
}

/**
 * Tokens a variant template uses for personalization. They are meant to be
 * replaced before a draft is prepared — this guard is the lock that keeps a
 * raw one from ever reaching the recipient.
 */
const TOKEN_NAMES = 'first[\\s_-]?name|last[\\s_-]?name|full[\\s_-]?name|name|role|title|job[\\s_-]?title|company|company[\\s_-]?name|position';

/**
 * The bracket styles below also contain forbidden characters, which are reported first, so on their
 * own they never reach UNRESOLVED_PLACEHOLDER. The `%token%` and `__token__` styles have no forbidden
 * character, so a template left in one of those forms is what this rule actually catches.
 */
const PLACEHOLDER_PATTERNS: readonly RegExp[] = [
  new RegExp(`%\\s*(?:${TOKEN_NAMES})\\s*%`, 'gi'),
  new RegExp(`__\\s*(?:${TOKEN_NAMES})\\s*__`, 'gi'),
  /\{\{\s*[^{}\n]+\s*\}\}/g,
  /\{\s*(?:first[\s_-]?name|last[\s_-]?name|full[\s_-]?name|name|role|title|job[\s_-]?title|company|company[\s_-]?name|position)\s*\}/gi,
  /\[\s*(?:first[\s_-]?name|last[\s_-]?name|full[\s_-]?name|name|role|title|job[\s_-]?title|company|company[\s_-]?name|position)\s*\]/gi,
];

/** Every placeholder token still present in a draft, in the order it appears. */
export function unresolvedPlaceholders(text: string): string[] {
  const found: string[] = [];
  for (const pattern of PLACEHOLDER_PATTERNS) {
    for (const match of text.matchAll(pattern)) found.push(match[0]);
  }
  return found;
}

/**
 * Refuses to prepare or send text that still carries a template token. A
 * placeholder that survives into `prepare_message` would be sent literally,
 * showing the recipient the machinery instead of their own details, so this
 * fires before any approval exists and again on the send path.
 */
export function assertNoUnresolvedPlaceholders(text: string, kind: 'message' | 'connection note'): void {
  const found = unresolvedPlaceholders(text);
  if (found.length === 0) return;
  throw new AppError(
    'UNRESOLVED_PLACEHOLDER',
    `the ${kind} still contains an unfilled placeholder: ${found.join(', ')}`,
    `Replace ${found.length === 1 ? 'it' : 'them'} with this person's actual name, role, and company before preparing the draft. Nothing was sent.`,
    { placeholders: found },
  );
}

const FORBIDDEN_CHARACTERS = new Set(['[', ']', '<', '>', '{', '}']);

/**
 * Bracket look-alikes NFKC does not fold to ASCII. Reported as the character itself.
 * U+2329/U+232A fold (canonically) to U+3008/U+3009, so the original is checked too.
 */
const LOOK_ALIKE_BRACKETS = new Set([
  '\u3008', '\u3009', // 〈 〉 CJK angle brackets
  '\u2329', '\u232A', // 〈 〉 angle brackets
  '\u27E8', '\u27E9', // ⟨ ⟩ mathematical angle brackets
  '\u2039', '\u203A', // ‹ › single angle quotation marks
  '\u3010', '\u3011', // 【 】 black lenticular brackets
  '\u276C', '\u276D', '\u276E', '\u276F', // ❬ ❭ ❮ ❯ ornament brackets
  '\u2774', '\u2775', // ❴ ❵ curly bracket ornaments
  '\u27E6', '\u27E7', // ⟦ ⟧ mathematical white square brackets
  '\u27EA', '\u27EB', // ⟪ ⟫ mathematical double angle brackets
  '\u300A', '\u300B', // 《 》 CJK double angle brackets
  '\u00AB', '\u00BB', // « » guillemets
]);

/**
 * Distinct characters in `text` that must never be sent, in order of first
 * appearance. Each character is NFKC-normalized so fullwidth look-alikes such as
 * "［" are caught as the ASCII bracket they stand in for; look-alikes NFKC leaves
 * alone (such as "〈" or "‹") are caught and reported as themselves. The whole
 * text is also checked after NFKC, so nothing the old whole-string check caught is lost.
 */
export function forbiddenCharactersIn(text: string): string[] {
  const found: string[] = [];
  const add = (ch: string): void => { if (!found.includes(ch)) found.push(ch); };
  for (const original of text) {
    if (LOOK_ALIKE_BRACKETS.has(original)) { add(original); continue; }
    for (const ch of original.normalize('NFKC')) {
      if (FORBIDDEN_CHARACTERS.has(ch)) add(ch);
      else if (LOOK_ALIKE_BRACKETS.has(ch)) add(original);
    }
  }
  for (const ch of text.normalize('NFKC')) {
    if (FORBIDDEN_CHARACTERS.has(ch)) add(ch);
  }
  return found;
}

export function assertNoForbiddenCharacters(text: string, kind: 'message' | 'connection note'): void {
  const characters = forbiddenCharactersIn(text);
  if (characters.length === 0) return;
  throw new AppError(
    'FORBIDDEN_CHARACTERS',
    `the ${kind} contains characters that are never sent: ${characters.join(' ')}`,
    `Remove ${characters.join(' ')} from the ${kind} and reword it. Nothing was sent.`,
    { characters },
  );
}

/** Forbidden characters first, then unresolved placeholders. */
export function assertSendableText(text: string, kind: 'message' | 'connection note'): void {
  assertNoForbiddenCharacters(text, kind);
  assertNoUnresolvedPlaceholders(text, kind);
}

export function assertNoteValid(note: string | undefined, settings: Settings): void {
  if (note === undefined || note.trim().length === 0) return;
  assertNoForbiddenCharacters(note, 'connection note');
  assertNoUnresolvedPlaceholders(note, 'connection note');
  const count = charCount(note);
  if (count > settings.noteMaxChars) {
    throw new AppError(
      'INVALID_INPUT',
      `connection note is ${count} characters, the limit is ${settings.noteMaxChars}`,
      `Shorten the note by at least ${count - settings.noteMaxChars} characters.`,
      { charCount: count, limit: settings.noteMaxChars },
    );
  }
}

export interface MessageValidationInput {
  text: string;
  personId: string;
  settings: Settings;
  priorMessages: string[];
}

export type MessageProblemCode = 'EMPTY' | 'FORBIDDEN_CHARACTERS' | 'UNRESOLVED_PLACEHOLDER' | 'TOO_LONG' | 'DUPLICATE';

export interface MessageProblem {
  code: MessageProblemCode;
  message: string;
  /** The exact error assertMessageValid throws for this problem. */
  error: AppError;
}

/**
 * Every rule the text breaks, in the order assertMessageValid checks them.
 * An empty message reports only itself; otherwise nothing stops at the first.
 */
export function messageProblems(input: MessageValidationInput): MessageProblem[] {
  const { text, settings, priorMessages } = input;
  const problems: MessageProblem[] = [];
  const add = (code: MessageProblemCode, message: string, error: AppError): void => {
    problems.push({ code, message, error });
  };
  if (normalizeMessage(text).length === 0) {
    add('EMPTY', 'The message is empty', new AppError('INVALID_INPUT', 'message is empty', 'Draft a message before preparing it.'));
    return problems;
  }
  const characters = forbiddenCharactersIn(text);
  if (characters.length > 0) {
    add('FORBIDDEN_CHARACTERS', `Remove ${characters.join(' ')} from the message`, new AppError(
      'FORBIDDEN_CHARACTERS',
      `the message contains characters that are never sent: ${characters.join(' ')}`,
      `Remove ${characters.join(' ')} from the message and reword it. Nothing was sent.`,
      { characters },
    ));
  }
  const found = unresolvedPlaceholders(text);
  if (found.length > 0) {
    add('UNRESOLVED_PLACEHOLDER', `Fill in ${found.join(', ')} with real details`, new AppError(
      'UNRESOLVED_PLACEHOLDER',
      `the message still contains an unfilled placeholder: ${found.join(', ')}`,
      `Replace ${found.length === 1 ? 'it' : 'them'} with this person's actual name, role, and company before preparing the draft. Nothing was sent.`,
      { placeholders: found },
    ));
  }
  const count = charCount(text);
  if (count > settings.messageMaxChars) {
    add('TOO_LONG', `Shorten the message by at least ${count - settings.messageMaxChars} characters (${count} of ${settings.messageMaxChars})`, new AppError(
      'INVALID_INPUT',
      `message is ${count} characters, the limit is ${settings.messageMaxChars}`,
      `Shorten the message by at least ${count - settings.messageMaxChars} characters.`,
      { charCount: count, limit: settings.messageMaxChars },
    ));
  }
  const normalized = normalizeMessage(text);
  if (priorMessages.some((prior) => normalizeMessage(prior) === normalized)) {
    add('DUPLICATE', 'This is identical to a message already sent to this person', new AppError(
      'DUPLICATE_MESSAGE',
      'this message is identical to one already sent to this person',
      'Change the wording, or log the reply and continue the existing thread instead.',
      { personId: input.personId },
    ));
  }
  return problems;
}

export function assertMessageValid(input: MessageValidationInput): void {
  const first = messageProblems(input)[0];
  if (first) throw first.error;
}
