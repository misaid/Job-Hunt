import { ApiError } from './api.js';
import type { DraftCheck, ReadAndDraftResult, ReviewResult, SendResult, VariantDraftResult } from '../../shared/api-contract.js';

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

/** Why a check is off while something else holds the browser. `label` is the holder from the polled browser queue. */
export function browserBusyText(label: string): string {
  return `The browser is busy (${label}). Try again in a moment.`;
}

/** Shown when the dashboard was opened without the running assistant session behind it. */
export const READONLY_TEXT = 'This dashboard is view-only. Open it from the link your assistant session gives you to read, draft and send.';

export type ActionErrorKind = 'readonly' | 'ambiguous' | 'stale' | 'busy' | 'other';
export interface ActionError { kind: ActionErrorKind; text: string }

const STALE_CODES = new Set(['REVIEW_STALE', 'RECIPIENT_MISMATCH']);

/**
 * The server words its errors for the assistant, which can call `close_overlay`; the dashboard cannot. Say what
 * happened in plain terms and give the one thing the person can do: close the stray window in the LinkedIn browser.
 */
const SEND_ERROR_CODES = new Set(['WRONG_RECIPIENT', 'STALE_THREAD', 'SELECTOR_FAILED']);

function forDashboard(text: string): string {
  const swapped = text
    .replace(/^could not confirm a conversation with (.+)$/, 'The message window for $1 never opened in the LinkedIn browser')
    .replace(/Call close_overlay(?:, then retry| and retry)\./g, 'Close any open message windows in the LinkedIn browser, then try again.');
  return swapped.charAt(0).toUpperCase() + swapped.slice(1);
}

/** Turn a failed action into what the screen should say and how it should behave. */
export function describeActionError(err: unknown): ActionError {
  if (!(err instanceof ApiError)) return { kind: 'other', text: err instanceof Error ? err.message : String(err) };
  // Only the send errors that name an assistant-only tool are reworded; every other message reaches the screen as the server wrote it.
  const reword = err.code !== undefined && SEND_ERROR_CODES.has(err.code) ? forDashboard : (text: string): string => text;
  const message = reword(err.message);
  const withRemedy = err.remedy === undefined ? message : `${message}. ${reword(err.remedy)}`.replace(/\.\.\s/g, '. ');
  if (err.code === 'DASHBOARD_READONLY') return { kind: 'readonly', text: READONLY_TEXT };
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

/**
 * What a read-and-draft answer may do to the editor. It seeds the draft and its check only when the
 * owner has not edited since the request started (`editsAtStart` vs `editsNow`) and the text is not
 * locked; otherwise the owner's text wins and only the thread is shown.
 */
export function draftSeed(result: ReadAndDraftResult, editsAtStart: number, editsNow: number, locked: boolean): { text: string; check: DraftCheck } | null {
  if (locked || editsAtStart !== editsNow) return null;
  return { text: result.draft, check: result.check };
}

/**
 * What a variant fill or a Personalize answer may do to the editor. Same rule as `draftSeed`: it seeds the text and its
 * check only when the owner has not edited since the request started and the text is not locked by a review in flight.
 */
export function variantSeed(result: VariantDraftResult, editsAtStart: number, editsNow: number, locked: boolean): { text: string; check: DraftCheck } | null {
  if (locked || editsAtStart !== editsNow) return null;
  return { text: result.text, check: result.check };
}

/** Wait this long after the last keystroke before asking the server to check the draft. */
export const CHECK_DEBOUNCE_MS = 300;

export type Post = <T>(path: string, body: unknown) => Promise<T>;

export interface ReviewFlowState {
  review: ReviewResult | null;
  /** A /review request is in flight: the textarea must not change. */
  reviewing: boolean;
  sending: boolean;
  error: ActionError | null;
  /** An unconfirmed send or stale review: this approval can never be confirmed again. */
  locked: boolean;
}

/**
 * The review-and-send state machine, free of React so it can be tested without a DOM.
 * Any edit bumps a version; a /review answer for an older version is dropped, so the
 * dialog can never show text that differs from the textarea. A send is posted at most
 * once per review and only from `confirm`.
 */
export class ReviewFlow {
  state: ReviewFlowState = { review: null, reviewing: false, sending: false, error: null, locked: false };
  private version = 0;
  private inFlight = false;

  constructor(
    private readonly post: Post,
    private readonly base: string,
    private readonly onChange: () => void,
    private readonly onSent: (name: string) => void,
    private readonly onReadonly: () => void,
  ) {}

  get sending(): boolean { return this.inFlight; }

  private set(patch: Partial<ReviewFlowState>): void {
    this.state = { ...this.state, ...patch };
    this.onChange();
  }

  /** Call on every change to the message text. */
  edit(): void {
    this.version += 1;
    this.set({ review: null, error: null, locked: false });
  }

  async start(text: string, variantId?: string): Promise<void> {
    // A send is running, or its outcome is unknown or stale: a new review would replace that outcome. An edit (or closing the dialog) clears the lock first.
    if (this.inFlight || this.state.locked) return;
    const version = this.version;
    this.set({ reviewing: true, error: null });
    try {
      const review = await this.post<ReviewResult>(`${this.base}/review`, variantId === undefined ? { text } : { text, variantId });
      if (version !== this.version) { this.set({ reviewing: false }); return; }
      this.set({ review, reviewing: false, error: null, locked: false });
    } catch (err) {
      const described = describeActionError(err);
      if (described.kind === 'readonly') this.onReadonly();
      this.set({ reviewing: false, ...(version === this.version ? { error: described } : {}) });
    }
  }

  cancel(): void {
    if (this.inFlight) return;
    this.set({ review: null, error: null, locked: false });
  }

  async confirm(): Promise<void> {
    const review = this.state.review;
    if (review === null || this.inFlight || this.state.locked) return;
    this.inFlight = true;
    this.set({ sending: true, error: null });
    try {
      const result = await this.post<SendResult>(`/api/approval/${encodeURIComponent(review.approvalId)}/send`, {
        personId: review.recipient.personId,
        textHash: review.textHash,
      });
      if (result.status === 'ambiguous') {
        this.set({ error: { kind: 'ambiguous', text: 'LinkedIn did not confirm the send. Do not retry this approval; check LinkedIn manually.' }, locked: true });
        return;
      }
      this.set({ review: null });
      this.onSent(review.recipient.name);
    } catch (err) {
      const described = describeActionError(err);
      if (described.kind === 'readonly') { this.set({ review: null }); this.onReadonly(); }
      else this.set({ error: described, locked: described.kind === 'ambiguous' || described.kind === 'stale' });
    } finally {
      this.inFlight = false;
      this.set({ sending: false });
    }
  }
}
