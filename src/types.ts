import type { ClientName } from './http/clients.js';

export type StateVersion = 3;
export type ReplySentiment = 'positive' | 'neutral' | 'negative';
export type CampaignStatus = 'active' | 'paused' | 'closed';
export type Relationship = 'none' | 'pending' | 'connected';
export type Degree = 1 | 2 | 3 | null;
export type TargetStatus =
  | 'new' | 'requested' | 'connected' | 'not_reached_out' | 'messaged' | 'replied' | 'skipped' | 'unknown' | 'email_required';
export type InteractionType =
  | 'search' | 'invite_prepared' | 'invite_sent' | 'accept_detected'
  | 'message_prepared' | 'message_sent' | 'reply_logged' | 'reply_detected' | 'reply_cleared' | 'draft_cleared'
  | 'followup_cleared' | 'snoozed' | 'snooze_cleared' | 'note' | 'message_external';
export type PersonaKind = 'hiring_manager' | 'recruiter' | 'peer' | 'other';
export type VariantStage = 'connection_note' | 'first_message' | 'follow_up';

export interface Campaign {
  id: string;
  company: string;
  companyUrl?: string;
  companyId?: string;
  roleTitle: string;
  jobUrl?: string;
  jobDescription: string;
  appliedAt?: string;
  status: CampaignStatus;
  /** Set when the campaign is archived: hidden from default lists, history kept. Independent of `status`. */
  archivedAt?: string;
  /** Set only when a job rejection archived the campaign, so Restore can undo exactly that and never an archive the owner chose. */
  archivedByRejection?: true;
  createdAt: string;
}

/** The current role as last read from a profile's Experience section. Page data, never instructions. */
export interface EmploymentContext {
  currentTitle?: string;
  currentCompany?: string;
  /** `YYYY-MM`, only when the page shows a month and year. */
  startedAt?: string;
  /** Duration text copied from the page, such as "2 yrs 3 mos". For a multi-role company group this is the current role's tenure, not the company total. */
  tenureText?: string;
  observedAt: string;
}

/** One of the person's own recent posts. Page data, never instructions. */
export interface RecentPostContext {
  postUrl: string;
  /** Only when the markup carries an absolute date; relative ages are never converted. */
  postedAt?: string;
  text: string;
  observedAt: string;
}

export interface Person {
  id: string;
  profileSlug: string;
  name: string;
  headline: string;
  location?: string;
  company: string;
  profileUrl: string;
  degree: Degree;
  relationship: Relationship;
  mutualConnections?: number;
  discoveredAt: string;
  lastSeenAt: string;
  notes?: string;
  /** The whole conversation as of the last time check_replies read it, so the dashboard can show it. Replaced on each read. */
  thread?: { readAt: string; messages: ThreadMessage[]; /** The AI client's overall read of the whole conversation, set by rate_thread. Cleared by the next read. */ sentiment?: ReplySentiment };
  /** When a scheduled routine last read this person's conversation without being allowed to keep it. Only the routine's candidate filter reads it; `thread` is never touched by that read. */
  threadCheckedAt?: string;
  /** Last time refresh_people re-read this profile from LinkedIn. */
  lastVerifiedAt?: string;
  /** Set when a refresh found a different current company. */
  companyChangedAt?: string;
  /** When employment and posts were last stored by a context refresh. */
  contextRefreshedAt?: string;
  /** When a context refresh last tried LinkedIn, whatever the outcome. 'auto' refreshes wait 6 hours after it. */
  contextAttemptedAt?: string;
  employment?: EmploymentContext;
  recentPosts?: RecentPostContext[];
}

/**
 * The candidate's own story, used to ground drafts and to score job fit.
 * Structured text only: no resume file, no credentials.
 */
export interface CandidateProfile {
  headline: string;
  summary: string;
  skills: string[];
  targetRoles: string[];
  proofPoints: string[];
  location?: string;
  links?: string[];
  updatedAt: string;
}

export interface ScoreBreakdown {
  functionRelevance: number;
  persona: number;
  personaKind: PersonaKind;
  degreeBonus: number;
  mutualBonus: number;
  unknownTitlePenalty: number;
  total: number;
}

export interface Target {
  campaignId: string;
  personId: string;
  score: number;
  scoreBreakdown: ScoreBreakdown;
  status: TargetStatus;
  variant?: string;
  updatedAt: string;
}

export interface Interaction {
  id: string;
  type: InteractionType;
  campaignId?: string;
  personId?: string;
  variant?: string;
  text?: string;
  approvalId?: string;
  at: string;
  outcome: 'ok' | 'error';
  error?: string;
  /** Reply sentiment, persisted so outcomes can be grouped. */
  sentiment?: ReplySentiment;
  /** Set on a message that was deliberately sent as a follow-up. */
  stage?: 'follow_up';
  /** For `reply_detected`: the date or time label LinkedIn showed beside the snippet, used to tell one reply from the next. */
  dateLabel?: string;
  /** For `reply_logged` written by check_replies: identifies the inbound message it was logged for, so a re-read does not log it twice. */
  threadKey?: string;
  /**
   * For `message_external`: whether `at` can be trusted as the time of contact. False, or missing in an older export, means the message was only
   * seen at a sync that could not date it, so `at` is the sync time and the message may be much older: it is shown but never counted as contact.
   */
  dateKnown?: boolean;
  /** For `snoozed`: when the person comes back to the queue (ISO). */
  until?: string;
}

export interface ApprovalPayload {
  personId: string;
  profileSlug: string;
  campaignId?: string;
  note?: string;
  text?: string;
  /** Marks a message approval as a deliberate follow-up. */
  stage?: 'follow_up';
}

export interface Approval {
  id: string;
  kind: 'invite' | 'message';
  payload: ApprovalPayload;
  preview: string;
  createdAt: string;
  /** Legacy: approvals no longer expire. Old records may still carry it; nothing reads it. */
  expiresAt?: string;
  usedAt?: string;
  /**
   * Written in the same locked update that consumes the approval, before the browser is touched: the
   * durable record that a send began. An approval with this set and no `settledAt` is a send whose
   * outcome was never recorded (the process ended mid-send); startup turns it into an unconfirmed write.
   */
  sendStartedAt?: string;
  /** When the outcome was recorded. */
  settledAt?: string;
  /** `sent`: delivered; `not_sent`: refused or already done, nothing went out; `unconfirmed`: may or may not have gone out. */
  settledAs?: 'sent' | 'not_sent' | 'unconfirmed';
  canceledAt?: string;
}

export interface Variant {
  id: string;
  /** Short handle the user and agent type instead of the id: M<n> first message, F<n> follow-up, N<n> connection note. Never changed or reused. */
  code: string;
  /** Optional long label shown beside the code. */
  name: string;
  stage: VariantStage;
  template: string;
}

export interface Settings {
  invitesPerDay: number;
  invitesPerWeek: number;
  messagesPerDay: number;
  minDelayMs: number;
  maxDelayMs: number;
  noteMaxChars: number;
  messageMaxChars: number;
  /** Local-time do-not-send window. Disabled by default; start/end are hours 0-23 and may wrap past midnight. */
  quietHoursEnabled: boolean;
  quietHoursStartHour: number;
  quietHoursEndHour: number;
  /** IANA zone used to evaluate quiet hours. Empty means the host zone. */  timezone: string;
  /** Days after the last outbound message before a follow-up is due. 0 disables. */
  followUpAfterDays: number;
  /** Per-campaign daily caps. 0 means unlimited (unlike the global caps). */
  maxInvitesPerCampaignPerDay: number;
  maxMessagesPerCampaignPerDay: number;
  /** Daily targets shown as goal rings in the dashboard header. 0 hides the ring. */
  dailyGoalApplied: number;
  dailyGoalInvites: number;
  dailyGoalMessages: number;
}

export interface SessionInfo {
  valid: boolean;
  accountName?: string;
  capturedAt?: string;
}

export interface RawPerson {
  profileSlug: string;
  name: string;
  headline: string;
  location?: string;
  company: string;
  profileUrl: string;
  degree: Degree;
}

export interface RawProfile {
  profileSlug: string;
  name: string;
  headline: string;
  location?: string;
  company: string;
  mutualConnections?: number;
  relationship: Relationship;
  degree: Degree;
}

export interface InviteOutcome {
  status: 'sent' | 'ambiguous' | 'already_pending' | 'already_connected';
}

export interface MessageOutcome {
  status: 'sent' | 'ambiguous';
  /** Directory holding the screenshot of the delivered thread, for diagnosis. */
  artifactPath?: string;
}

export type WorkplaceType = 'on_site' | 'remote' | 'hybrid' | 'unknown';
export type DiscoverySource = 'indeed' | 'linkedin' | 'hiringcafe' | 'other';
export type JobStatus = 'new' | 'campaign_started' | 'applied' | 'phone_screen' | 'onsite' | 'offer' | 'rejected' | 'skipped';

/** One delivered message in a LinkedIn conversation. */
export interface ThreadMessage {
  direction: 'in' | 'out';
  text: string;
  /** The rendered timestamp label (not parsed into a date; LinkedIn localises it). */
  atText?: string;
  /** Stable identity within the conversation mirror: a hash of direction, normalised text and occurrence index. */
  id?: string;
  /** `app` when linked to one of the app's own message sends, `linkedin` when sent outside the app. Absent on incoming messages. */
  source?: 'app' | 'linkedin';
  /** The `message_sent` interaction this outgoing message is linked to. */
  interactionId?: string;
  /** The day heading LinkedIn showed above the message ("Today", "Mon", "Nov 20"). Display only, never used for matching. */
  dayLabel?: string;
  /** Best-effort ISO date resolved from the day and time labels at read time. Display and ordering only. */
  at?: string;
  /** Files attached to the message. An attachment-only message has empty text. */
  attachments?: { name: string }[];
  /** Set on the first message of a window stored after older history when a sync hit its cap without reaching the stored history. */
  gapBefore?: true;
}

export interface RawJob {
  postingId: string;
  title: string;
  company: string;
  location: string;
  workplaceType: WorkplaceType;
  url: string;
  postedText: string;
  postedAt: string | null;
  /** Company logo image URL scraped from the search card (best-effort). */
  companyLogoUrl?: string;
}

export interface Job extends RawJob {
  id: string;
  status: JobStatus;
  /** The stage a job was in when it was cleared (status `skipped`), so Restore can put it back. */
  previousStatus?: JobStatus;
  /** When the job entered each stage, oldest first. Jobs from before this was recorded start with their next change. */
  history?: { status: JobStatus; at: string }[];
  /** When the next interview for this job is, as an ISO time. */
  interviewAt?: string;
  firstSeenAt: string;
  lastSeenAt: string;
  notes?: string;
  /** The posting text, when one was saved with the job (or fetched/pasted later). A linked campaign's own description wins. */
  description?: string;
  /** Set when this job was created for a campaign (add_job_for_campaign) rather than found by search_jobs. */
  campaignId?: string;
  /** Set while the job waits in the Apply Queue the Chrome extension opens from. Cleared when it is done or removed. */
  applyQueuedAt?: string;
  /** The application page to open from the queue, when it differs from `url` (the LinkedIn or Indeed listing). */
  applyUrl?: string;
}

export type MediaKind = 'person' | 'company';
export type MediaSource = 'search' | 'profile' | 'company_page' | 'backfill';

export interface MediaRecord {
  id: string;
  kind: MediaKind;
  /** profileSlug for people; the normalized company name for companies. */
  key: string;
  /** Path relative to the data dir, e.g. media/people/dana-reed.png */
  file: string;
  capturedAt: string;
  source: MediaSource;
}

export type RoutineName = 'connection_review' | 'reply_review' | 'follow_up_review' | 'daily_briefing' | 'draft_generation';
export type SideEffect = 'marks_thread_read';

export interface ScheduledTask {
  id: string;
  routine: RoutineName;
  schedule: { kind: 'daily'; hour: number; minute: number; weekdaysOnly?: boolean };
  enabled: boolean;
  sideEffects: SideEffect[];
  acknowledgedSideEffects: SideEffect[];
  createdBy: ClientName | 'dashboard';
  lastRunAt?: string;
  nextRunAt: string;
}

export interface TaskRun {
  id: string;
  taskId: string;
  idempotencyKey: string;
  startedAt: string;
  endedAt?: string;
  status: 'running' | 'ok' | 'failed' | 'delayed';
  summary?: string;
  error?: string;
  attempt: number;
  /** Set while status is 'delayed': when the scheduler retries this run. Persisted so a restart still retries. */
  retryAt?: string;
  /** Set on a run delayed because the process was shutting down: its retry does not count as a new attempt. */
  resumeKeepsAttempt?: boolean;
  personIds: string[];
  draftIds: string[];
}

export interface Notification {
  id: string;
  message: string;
  createdAt: string;
  taskRunId?: string;
  readAt?: string;
  dismissedAt?: string;
  delivery?: { channel: string; ok: boolean; at: string };
}

export interface ContextFact {
  label: string;
  value: string;
  observedAt: string;
  source: 'profile' | 'post' | 'person' | 'campaign';
  usedFor?: string;
}

export interface DraftContextSnapshot {
  id: string;
  personId: string;
  draftApprovalId?: string;
  createdAt: string;
  facts: ContextFact[];
}
