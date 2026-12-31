export interface ScoreBreakdown {
  functionRelevance: number;
  persona: number;
  personaKind: string;
  degreeBonus: number;
  mutualBonus: number;
  unknownTitlePenalty: number;
  total: number;
}

export type RateConfidence = 'low' | 'medium' | 'good';

export interface RateGroup {
  key: string;
  /** Display name when the key is not readable: a variant group reads "M1 · advice-first". */
  label?: string;
  sent: number;
  accepted: number;
  replied: number;
  acceptRate: number;
  replyRate: number;
  /** Sample-size hint: <5 sends is low, <20 is medium, otherwise good. */
  confidence: RateConfidence;
  positive: number;
  neutral: number;
  negative: number;
  positiveRate: number;
}

export interface RateTotals {
  sent: number;
  accepted: number;
  replied: number;
  acceptRate: number;
  replyRate: number;
}

export type GroupBy = 'variant' | 'company' | 'day';

export type FunnelKey = 'discovered' | 'invited' | 'accepted' | 'messaged' | 'replied';

export interface FunnelStep {
  key: FunnelKey;
  label: string;
  count: number;
  /** Percent of everyone discovered (not of the previous step — later stages are not strict subsets). Null on the first step and when nobody is discovered. */
  percentOfDiscovered: number | null;
}

export interface RatePoint extends RateTotals {
  bucket: string;
  /** People invited that day. The accept rate's denominator: 0 means the day has no accept rate, not a 0% one. */
  invited: number;
  /** People messaged that day. The reply rate's denominator: 0 means the day has no reply rate, not a 0% one. */
  messaged: number;
}

export interface PacingRow {
  kind: 'invite' | 'message';
  label: string;
  today: number;
  week: number;
  dailyCap: number;
  weeklyCap: number | null;
}

export type ScoreParts = Pick<
  ScoreBreakdown,
  'functionRelevance' | 'persona' | 'degreeBonus' | 'mutualBonus' | 'unknownTitlePenalty'
>;

export interface ScoreBucket {
  min: number;
  max: number;
  count: number;
  parts: ScoreParts;
}

export interface ScoreHistogram {
  buckets: ScoreBucket[];
  total: number;
  min: number;
  max: number;
}

export type RungKey = 'accepted_not_messaged' | 'replied_awaiting' | 'drafted_unsent' | 'new_jobs' | 'high_score_uncontacted' | 'followups_due';

/** The rungs the dashboard can clear. `new_jobs` and `high_score_uncontacted` are pools, not to-dos. */
export type ClearableRung = 'accepted_not_messaged' | 'replied_awaiting' | 'drafted_unsent' | 'followups_due';

export interface RungEntry {
  rung: RungKey;
  personId?: string;
  jobId?: string;
  campaignId?: string;
  title: string;
  subtitle: string;
  score?: number;
  status?: string;
  at: string;
  mediaKey: string | null;
  detail?: string;
  /** Set when a snooze on this person has run out: when they were snoozed (ISO). */
  snoozedAt?: string;
  /** Set only when an `accept_detected` interaction exists for the person: when the accept was seen (ISO). */
  acceptedAt?: string;
}

export interface RungGroup {
  rung: RungKey;
  label: string;
  entries: RungEntry[];
}

/** Someone hidden from the queue by a snooze that has not run out, and who can be woken now. */
export interface SnoozedEntry {
  personId: string;
  title: string;
  subtitle: string;
  rung: RungKey;
  /** When they come back (ISO). */
  until: string;
  /** When they were snoozed (ISO). */
  at: string;
}

/** One row of Outreach's All directory: the person and their company, independent of the to-do rung their subtitle describes. */
export interface ConversationDirectoryEntry {
  personId: string;
  title: string;
  subtitle: string;
  company: string | null;
  at: string;
  mediaKey: string | null;
}

export interface RungsPayload {
  groups: RungGroup[];
  /** People hidden by a snooze right now, soonest to return first. Absent from older payloads. */
  snoozed?: SnoozedEntry[];
  /** Every visible tracked person, newest activity first, for Outreach's All view. Absent from older payloads. */
  directory?: ConversationDirectoryEntry[];
  pendingApprovals: number;
}

export interface DurationBucket {
  min: number;
  max: number;
  count: number;
}

export interface DurationHistogram {
  buckets: DurationBucket[];
  total: number;
  min: number;
  max: number;
  unit: 'days';
}

export interface CampaignRollup {
  campaignId: string;
  company: string;
  roleTitle: string;
  status: string;
  /** ISO time the campaign was archived; null while it is live. */
  archivedAt: string | null;
  companyMediaKey: string;
  targets: number;
  contacted: number;
  accepted: number;
  /** Accepted and not messaged yet. */
  toGreet: number;
  replied: number;
  topScore: number | null;
  createdAt: string;
}

/** Monday-first weekday rows against four trailing-week columns, shared by sends and applications. */
export interface WeekdayHeatmap {
  weeks: readonly string[];
  /** Monday first; `counts` lines up with `weeks`. */
  rows: { day: string; counts: number[] }[];
  max: number;
}

export type SendHeatmap = WeekdayHeatmap;
export type ApplicationHeatmap = WeekdayHeatmap;

export interface PipelineRow {
  stage: 'applied' | 'phone_screen' | 'onsite' | 'offer';
  label: string;
  count: number;
}

export interface AttentionRow {
  rung: RungKey;
  label: string;
  count: number;
}
