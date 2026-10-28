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
const PLACEHOLDER_PATTERNS: readonly RegExp[] = [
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
 * Distinct characters in `text` that must never be sent, in order of first
 * appearance. Text is NFKC-normalized first so fullwidth look-alikes such as
 * "［" are caught as the ASCII bracket they stand in for.
 */
export function forbiddenCharactersIn(text: string): string[] {
  const found: string[] = [];
  for (const ch of text.normalize('NFKC')) {
    if (FORBIDDEN_CHARACTERS.has(ch) && !found.includes(ch)) found.push(ch);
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
