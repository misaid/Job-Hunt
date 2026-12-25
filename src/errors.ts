import { errorText } from './util.js';

/**
 * How to sign in to LinkedIn again. The browser is the owned Chrome tab, which uses the Chrome profile the
 * jobhunt extension is loaded in, so signing in is done there. Every SESSION_EXPIRED remedy uses this one wording.
 */
export const LOGIN_STEPS = 'sign in to linkedin.com in the Chrome profile that has the jobhunt extension loaded';

export type ErrorCode =
  | 'SESSION_EXPIRED' | 'RATE_LIMITED' | 'QUIET_HOURS' | 'APPROVAL_USED'
  | 'ALREADY_PENDING' | 'ALREADY_CONNECTED' | 'NOT_CONNECTED' | 'DUPLICATE_MESSAGE'
  | 'UNRESOLVED_PLACEHOLDER' | 'FORBIDDEN_CHARACTERS'
  | 'SELECTOR_FAILED' | 'AMBIGUOUS_WRITE' | 'NOT_FOUND' | 'INVALID_INPUT'
  | 'COMPANY_NOT_FOUND' | 'NOTE_UNAVAILABLE' | 'INVITE_UNAVAILABLE'
  | 'WRONG_PROFILE' | 'WRONG_RECIPIENT' | 'STALE_THREAD' | 'STATE_BUSY'
  | 'APPROVAL_CANCELED' | 'PROFILE_MISSING' | 'NOT_DUE' | 'STATE_VERSION' | 'NO_THREAD' | 'MCP_RUNNING' | 'BROWSER_BUSY' | 'MCP_STANDBY'
  | 'DASHBOARD_READONLY' | 'DRAFT_UNAVAILABLE' | 'IN_FLIGHT' | 'REVIEW_STALE' | 'RECIPIENT_MISMATCH'
  | 'SHUTTING_DOWN' | 'SCHEDULER_CANNOT_SEND' | 'HUMANIZER_REQUIRED' | 'EXTENSION_OFFLINE';

export interface ToolError {
  code: ErrorCode;
  message: string;
  remedy: string;
}

export type ToolResult<T> = { ok: true; data: T } | { ok: false; error: ToolError };

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly remedy: string;
  readonly details: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, remedy: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.remedy = remedy;
    this.details = details;
  }
}

export function invalidInput(message: string, remedy: string): AppError {
  return new AppError('INVALID_INPUT', message, remedy);
}

export function ok<T>(data: T): ToolResult<T> {
  return { ok: true, data };
}

export function toToolResult(err: unknown): ToolResult<never> {
  if (err instanceof AppError) {
    return { ok: false, error: { code: err.code, message: err.message, remedy: err.remedy } };
  }
  const message = errorText(err);
  return {
    ok: false,
    error: {
      code: 'INVALID_INPUT',
      message,
      remedy: 'Report this as a bug if it repeats; no LinkedIn action was taken.',
    },
  };
}
