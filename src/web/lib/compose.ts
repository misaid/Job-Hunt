import { ApiError } from './api.js';
import type { DraftCheck } from '../../shared/api-contract.js';

/** The gate for "Review and send". The server stays the authority; this is a courtesy so the button says why it is off. */
export function canReview(check: DraftCheck | null, busy: boolean): { enabled: boolean; reason: string | null } {
  if (busy) return { enabled: false, reason: 'Browser is busy' };
  if (check === null) return { enabled: false, reason: 'Checking…' };
  if (check.ok && check.problems.length === 0) return { enabled: true, reason: null };
  const first = check.problems[0];
  if (first === undefined) return { enabled: false, reason: 'Message did not pass the checks' };
  if (first.code === 'EMPTY') return { enabled: false, reason: 'Message is empty' };
  return { enabled: false, reason: first.message };
}

export type ActionErrorKind = 'readonly' | 'ambiguous' | 'stale' | 'busy' | 'other';
export interface ActionError { kind: ActionErrorKind; text: string }

const STALE_CODES = new Set(['REVIEW_STALE', 'RECIPIENT_MISMATCH']);

/** Turn a failed action into what the screen should say and how it should behave. */
export function describeActionError(err: unknown): ActionError {
  if (!(err instanceof ApiError)) return { kind: 'other', text: err instanceof Error ? err.message : String(err) };
  const withRemedy = err.remedy === undefined ? err.message : `${err.message}. ${err.remedy}`.replace(/\.\.\s/g, '. ');
  if (err.code === 'DASHBOARD_READONLY') return { kind: 'readonly', text: 'Start the MCP to use this' };
  if (err.code === 'AMBIGUOUS_WRITE') {
    const text = withRemedy.includes('Do not retry') ? withRemedy : `${withRemedy} Do not retry this approval; check LinkedIn manually.`;
    return { kind: 'ambiguous', text };
  }
  if (err.code !== undefined && (STALE_CODES.has(err.code) || err.code.startsWith('APPROVAL_'))) {
    return { kind: 'stale', text: `${withRemedy} Review the message again before sending.` };
  }
  if (err.code === 'BROWSER_BUSY' || err.code === 'IN_FLIGHT') return { kind: 'busy', text: withRemedy };
  return { kind: 'other', text: withRemedy };
}

/** Wait this long after the last keystroke before asking the server to check the draft. */
export const CHECK_DEBOUNCE_MS = 300;
