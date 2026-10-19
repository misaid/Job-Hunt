import { AppError } from '../errors.js';
import type { Settings } from '../types.js';

export function normalizeMessage(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function charCount(text: string): number {
  return [...text].length;
}

export function assertNoteValid(note: string | undefined, settings: Settings): void {
  if (note === undefined || note.trim().length === 0) return;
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

export function assertMessageValid(input: MessageValidationInput): void {
  const { text, settings, priorMessages } = input;
  if (normalizeMessage(text).length === 0) {
    throw new AppError('INVALID_INPUT', 'message is empty', 'Draft a message before preparing it.');
  }
  const count = charCount(text);
  if (count > settings.messageMaxChars) {
    throw new AppError(
      'INVALID_INPUT',
      `message is ${count} characters, the limit is ${settings.messageMaxChars}`,
      `Shorten the message by at least ${count - settings.messageMaxChars} characters.`,
      { charCount: count, limit: settings.messageMaxChars },
    );
  }
  const normalized = normalizeMessage(text);
  const duplicate = priorMessages.some((prior) => normalizeMessage(prior) === normalized);
  if (duplicate) {
    throw new AppError(
      'DUPLICATE_MESSAGE',
      'this message is identical to one already sent to this person',
      'Change the wording, or log the reply and continue the existing thread instead.',
      { personId: input.personId },
    );
  }
}
