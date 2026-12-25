import type {
  Degree, EmploymentContext, InviteOutcome, MessageOutcome, RawJob, RawPerson, RawProfile, RecentPostContext,
  Relationship, SessionInfo, ThreadMessage,
} from '../types.js';
import type { InboxRow } from './parsers.js';

export interface SearchInput {
  companyId: string;
  firstDegreeOnly?: boolean;
  limit?: number;
  maxPages?: number;
  /** Called before each page after the first, so callers control pacing. */
  pace?: () => Promise<void>;
}

export interface SearchJobsInput {
  keywords: string;
  location: string;
  limit?: number;
  /** Only postings from the last N days (default 7). */
  postedWithinDays?: number;
}

export interface JobSearchResult {
  jobs: RawJob[];
  hiddenRemote: number;
  /** Postings dropped for being older than the window. */
  droppedStale: number;
  /** Returned postings whose age could not be read, so the window was not checked for them. */
  undated: number;
  /** The place LinkedIn was actually asked about (its own display name), so a caller can tell if it was not the one meant. */
  searchedLocation?: string;
}

export interface ReadThreadOptions {
  /** Checked on the messages rendered so far, before every scroll; true stops the scrolling. */
  stopWhen?: (messages: ThreadMessage[]) => boolean;
  /** Stop once this many messages are loaded (default 200). */
  maxMessages?: number;
  /** Stop after this many scroll steps (default 25). */
  maxSteps?: number;
}

export interface ThreadRead {
  messages: ThreadMessage[];
  /** True only when scrolling up added nothing twice in a row. A hit cap or a satisfied `stopWhen` leaves it false. */
  reachedTop: boolean;
}

export interface Browser {
  info(): Promise<SessionInfo>;
  ensure(): Promise<SessionInfo>;
  searchPeople(input: SearchInput): Promise<RawPerson[]>;
  resolveCompanyId(input: { company: string; companyUrl?: string }): Promise<string>;
  /** Open a company page and capture its logo. Always navigates, even when the URL already carries the id. */
  captureCompanyMedia(input: { company: string; pageUrl: string }): Promise<void>;
  getProfile(slug: string): Promise<RawProfile>;
  checkRelationship(slugs: string[]): Promise<Array<{ slug: string; relationship: Relationship; degree: Degree }>>;
  searchJobs(input: SearchJobsInput): Promise<JobSearchResult>;
  sendInvite(slug: string, note?: string): Promise<InviteOutcome>;
  /**
   * `recipientName` is the person the text is meant for. The browser refuses to
   * type or send unless the open conversation identifies that person, so a
   * stale overlay can never receive someone else's message.
   */
  sendMessage(slug: string, text: string, recipientName: string): Promise<MessageOutcome>;
  /** Clear an unsent draft in this person's verified conversation. Never sends. */
  clearDraft(slug: string, recipientName: string): Promise<{ cleared: boolean; text?: string }>;
  /** Put exact text into this person's verified conversation editor. Never sends. */
  setDraft(slug: string, recipientName: string, text: string): Promise<{ ok: true; text: string }>;
  /**
   * Read the existing conversation with this person, without sending anything.
   * Returns [] when the thread has no delivered messages yet.
   */
  readThread(slug: string, recipientName: string): Promise<ThreadMessage[]>;
  /**
   * Like `readThread`, and with `opts` it also scrolls the conversation upward, re-reading after each step, until
   * `stopWhen` holds, the top is reached, or a cap is hit (defaults: 200 messages, 25 scroll steps). A hit cap
   * reports `reachedTop: false` and never fails the read. Without `opts` only the visible window is read and
   * `reachedTop` is false. Read-only: it scrolls and never types or clicks Send.
   */
  readThreadFull(slug: string, recipientName: string, opts?: ReadThreadOptions): Promise<ThreadRead>;
  /**
   * Read the Messaging dock's conversation list (who, latest snippet, who sent it) without opening any
   * thread, so nothing is marked as read. Returns every row; the caller decides which ones matter.
   */
  readInboxList(): Promise<InboxRow[]>;
  /**
   * Dismiss every visible messaging conversation, minimized ones included, so a
   * leftover overlay cannot block the next send. Never navigates and never
   * types. A conversation whose composer holds text is left open and reported
   * in `drafts` rather than discarded.
   */
  closeOverlay(): Promise<OverlayState>;
  getJobDescription(url: string): Promise<{ description: string }>;
  isReady(): Promise<{ ready: boolean; info?: SessionInfo }>;
  /**
   * Read-only context for one person: the current role from the profile page, then their recent posts from
   * the recent-activity page. Exactly two navigations. A failing activity page yields no posts; a failing
   * profile page throws.
   */
  getProfileContext(slug: string, opts: { postLimit: number }): Promise<{ employment: EmploymentContext | null; posts: RecentPostContext[] }>;
}

/** The text as LinkedIn would render it for comparison: composed, whitespace collapsed, trimmed. */
export function normalizeMessageText(value: string): string {
  return value.normalize('NFC').replace(/\s+/g, ' ').trim();
}

/**
 * How many delivered message bodies read exactly as `text`. Delivery is confirmed by this count going
 * up across the click, never by a prefix match: two messages that open the same way (a template) must
 * not confirm each other, and neither may an identical message sent earlier.
 */
export function deliveredCount(bodies: readonly string[], text: string): number {
  const wanted = normalizeMessageText(text);
  return bodies.filter((body) => normalizeMessageText(body) === wanted).length;
}

export interface OverlayState {
  /** True when no conversation remains and every frame could be inspected. */
  closed: boolean;
  /** False when a frame could not be counted, so `closed` cannot be trusted. */
  complete: boolean;
  /** Conversations still visible after the attempt (minimized ones included). */
  remaining: number;
  /** Recipient names still open; deduplicated, so not a per-bubble mapping. */
  recipients: string[];
  /** Recipients whose conversation was left open because its composer held text. */
  drafts: string[];
}

