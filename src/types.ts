export type CampaignStatus = 'active' | 'paused' | 'closed';
export type Relationship = 'none' | 'pending' | 'connected';
export type Degree = 1 | 2 | 3 | null;
export type TargetStatus =
  | 'new' | 'requested' | 'connected' | 'not_reached_out' | 'messaged' | 'replied' | 'skipped' | 'unknown';
export type InteractionType =
  | 'search' | 'invite_prepared' | 'invite_sent' | 'accept_detected'
  | 'message_prepared' | 'message_sent' | 'reply_logged' | 'reply_cleared' | 'draft_cleared' | 'note';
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
  createdAt: string;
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
}

export interface ApprovalPayload {
  personId: string;
  profileSlug: string;
  campaignId?: string;
  note?: string;
  text?: string;
}

export interface Approval {
  id: string;
  kind: 'invite' | 'message';
  payload: ApprovalPayload;
  preview: string;
  createdAt: string;
  expiresAt: string;
  usedAt?: string;
}

export interface Variant {
  id: string;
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
export type JobStatus = 'new' | 'applied' | 'phone_screen' | 'onsite' | 'offer' | 'rejected' | 'skipped';

export interface RawJob {
  postingId: string;
  title: string;
  company: string;
  location: string;
  workplaceType: WorkplaceType;
  url: string;
  postedText: string;
  postedAt: string | null;
}

export interface Job extends RawJob {
  id: string;
  status: JobStatus;
  firstSeenAt: string;
  lastSeenAt: string;
  notes?: string;
  /** Set when this job was created for a campaign (add_job_for_campaign) rather than found by search_jobs. */
  campaignId?: string;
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
