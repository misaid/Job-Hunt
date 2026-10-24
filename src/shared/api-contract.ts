import type { FunnelStep, RatePoint, PacingRow, ScoreHistogram, RungsPayload, CampaignRollup, RateGroup, RateTotals, GroupBy, DurationHistogram } from './analytics-contract.js';
import type { InteractionType, ScoreBreakdown, Settings, TargetStatus, VariantStage } from '../types.js';

export interface SummaryPayload {
  generatedAt: string;
  counts: {
    people: number;
    campaigns: number;
    jobsNew: number;
    targets: number;
    sent: number;
    accepted: number;
    replied: number;
    acceptRate: number;
    replyRate: number;
    pendingApprovals: number;
  };
  funnel: { steps: FunnelStep[] };
  rungs: RungsPayload;
  pacing: { rows: PacingRow[] };
  scores: ScoreHistogram;
}

export interface JobPayload {
  id: string;
  title: string;
  company: string;
  location: string;
  workplaceType: string;
  url: string;
  postedText: string;
  postedAt: string | null;
  status: string;
  mediaKey: string | null;
  /** Outreach at this job's company, summed across every campaign there (joined by company name). */
  contacted: number;
  accepted: number;
  replied: number;
}

export interface JobsPayload {
  jobs: JobPayload[];
}

export interface PersonPayload {
  id: string;
  name: string;
  headline: string;
  company: string;
  profileSlug: string;
  profileUrl: string;
  degree: number | null;
  relationship: string;
  location: string | null;
  score: number | null;
  status: string | null;
  campaignId: string | null;
  mediaKey: string | null;
}

export interface PeoplePayload {
  people: PersonPayload[];
}

export type CampaignRow = Omit<CampaignRollup, 'companyMediaKey'> & { companyMediaKey: string | null };

export interface CampaignsPayload {
  campaigns: CampaignRow[];
}

export interface CampaignTargetPayload extends PersonPayload {
  personId: string;
  targetUpdatedAt: string;
}

export interface CampaignDetailPayload {
  campaign: {
    id: string;
    company: string;
    roleTitle: string;
    status: string;
    companyMediaKey: string | null;
    targets: number;
    contacted: number;
    accepted: number;
    replied: number;
    topScore: number | null;
    jobDescription: string;
    jobUrl: string | null;
    companyUrl: string | null;
  };
  targets: CampaignTargetPayload[];
}

export interface PerfPayload {
  funnel: FunnelStep[];
  overTime: RatePoint[];
  groups: { groupBy: GroupBy; groups: RateGroup[]; totals: RateTotals };
  scores: ScoreHistogram;
  pacing: { rows: PacingRow[] };
  timeToAccept: DurationHistogram;
  timeToReply: DurationHistogram;
}

export interface VariantPayload {
  id: string;
  name: string;
  stage: VariantStage;
  template: string;
  /** Null when the variant has never been sent, so there is nothing to roll up. */
  stats: RateGroup | null;
}

export interface VariantsPayload {
  variants: VariantPayload[];
}

export interface SettingsPayload {
  settings: Settings;
  pacing: { rows: PacingRow[] };
}

export interface PersonCampaignRow {
  campaignId: string;
  company: string;
  roleTitle: string;
  status: TargetStatus;
  score: number;
  variant: string | null;
}

export interface PersonInteractionRow {
  id: string;
  type: InteractionType;
  at: string;
  text: string | null;
  outcome: 'ok' | 'error';
  campaignId: string | null;
}

export interface PersonDetailPayload {
  person: PersonPayload;
  scoreBreakdown: ScoreBreakdown | null;
  notes: string | null;
  campaigns: PersonCampaignRow[];
  interactions: PersonInteractionRow[];
}
