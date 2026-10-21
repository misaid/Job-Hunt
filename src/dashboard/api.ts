import {
  campaignRollup, funnel, groupRates, pacingStatus, ratesOverTime, scoreDistribution, todayRungs,
  type AnalyticsInput, type CampaignRollup, type FunnelStep, type GroupBy, type PacingRow,
  type RatePoint, type RungsPayload, type ScoreHistogram,
} from '../domain/analytics.js';
import { companyMediaKey, personMediaKey } from '../media/paths.js';
import type { StateDoc } from '../store/state.js';
import type { MediaRecord } from '../types.js';

type Input = AnalyticsInput;

function mediaKeyFor(media: MediaRecord[], kind: MediaRecord['kind'], key: string): string | null {
  return media.some((record) => record.kind === kind && record.key === key) ? key : null;
}

export interface SummaryPayload {
  generatedAt: string;
  counts: {
    people: number; campaigns: number; jobsNew: number; targets: number;
    sent: number; accepted: number; replied: number; acceptRate: number; replyRate: number;
    pendingApprovals: number;
  };
  funnel: { steps: FunnelStep[] };
  rungs: RungsPayload;
  pacing: { rows: PacingRow[] };
  scores: ScoreHistogram;
}

export interface JobPayload {
  id: string; title: string; company: string; location: string; workplaceType: string;
  url: string; postedText: string; postedAt: string | null; status: string; mediaKey: string | null;
}

export interface JobsPayload { jobs: JobPayload[] }

export interface PersonPayload {
  id: string; name: string; headline: string; company: string; profileSlug: string; profileUrl: string;
  degree: number | null; relationship: string; location: string | null;
  score: number | null; status: string | null; campaignId: string | null; mediaKey: string | null;
}

export interface PeoplePayload { people: PersonPayload[] }

export interface CampaignsPayload { campaigns: CampaignRollup[] }

// `personId` is the row key (campaign + person) alongside the inherited `id` from PersonPayload.
export interface CampaignTargetPayload extends PersonPayload { personId: string; targetUpdatedAt: string }

export interface CampaignDetailPayload {
  campaign: { id: string; company: string; roleTitle: string; status: string; companyMediaKey: string; targets: number; contacted: number; accepted: number; replied: number; topScore: number | null; jobDescription: string; jobUrl: string | null; companyUrl: string | null };
  targets: CampaignTargetPayload[];
}

export interface PerfPayload {
  funnel: FunnelStep[];
  overTime: RatePoint[];
  groups: ReturnType<typeof groupRates>;
  scores: ScoreHistogram;
  pacing: { rows: PacingRow[] };
}

export function summaryPayload(state: StateDoc, now: Date): SummaryPayload {
  const input: Input = state;
  const stats = groupRates(input, 'variant');
  const rungs = todayRungs(input, now);
  const jobsNew = state.jobs.filter((job) => job.status === 'new').length;
  const paced = pacingStatus(input, now);
  return {
    generatedAt: now.toISOString(),
    counts: {
      people: state.people.length,
      campaigns: state.campaigns.length,
      jobsNew,
      targets: state.targets.length,
      sent: stats.totals.sent,
      accepted: stats.totals.accepted,
      replied: stats.totals.replied,
      acceptRate: stats.totals.acceptRate,
      replyRate: stats.totals.replyRate,
      pendingApprovals: rungs.pendingApprovals,
    },
    funnel: { steps: funnel(input).steps },
    rungs,
    pacing: { rows: paced.rows },
    scores: scoreDistribution(input),
  };
}

export function jobsPayload(state: StateDoc): JobsPayload {
  return {
    jobs: state.jobs.map((job) => ({
      id: job.id, title: job.title, company: job.company, location: job.location,
      workplaceType: job.workplaceType, url: job.url, postedText: job.postedText,
      postedAt: job.postedAt, status: job.status,
      mediaKey: mediaKeyFor(state.media, 'company', companyMediaKey(job.company)),
    })),
  };
}

export function peoplePayload(state: StateDoc): PeoplePayload {
  return {
    people: state.people.map((person) => {
      // A person can be a target in several campaigns; the best-scoring one wins
      // so the roster shows the strongest reason this person matters.
      const targets = state.targets.filter((target) => target.personId === person.id);
      const best = targets.slice().sort((a, b) => b.score - a.score)[0];
      return {
        id: person.id,
        name: person.name,
        headline: person.headline,
        company: person.company,
        profileSlug: person.profileSlug,
        profileUrl: person.profileUrl,
        degree: person.degree,
        relationship: person.relationship,
        location: person.location ?? null,
        score: best?.score ?? null,
        status: best?.status ?? null,
        campaignId: best?.campaignId ?? null,
        mediaKey: mediaKeyFor(state.media, 'person', personMediaKey(person.profileSlug)),
      };
    }),
  };
}

export function campaignsPayload(state: StateDoc): CampaignsPayload {
  return { campaigns: campaignRollup(state) };
}

export function campaignPayload(state: StateDoc, campaignId: string): CampaignDetailPayload | null {
  const rollup = campaignRollup(state).find((candidate) => candidate.campaignId === campaignId);
  if (!rollup) return null;
  const campaign = state.campaigns.find((candidate) => candidate.id === campaignId);
  if (!campaign) return null;
  const people = peoplePayload(state).people;
  const targets = state.targets
    .filter((target) => target.campaignId === campaignId)
    .sort((a, b) => b.score - a.score)
    .flatMap((target) => {
      const person = people.find((candidate) => candidate.id === target.personId);
      if (!person) return [];
      return [{ ...person, personId: target.personId, score: target.score, status: target.status, targetUpdatedAt: target.updatedAt }];
    });
  return {
    campaign: {
      id: rollup.campaignId,
      company: rollup.company,
      roleTitle: rollup.roleTitle,
      status: rollup.status,
      companyMediaKey: rollup.companyMediaKey,
      targets: rollup.targets,
      contacted: rollup.contacted,
      accepted: rollup.accepted,
      replied: rollup.replied,
      topScore: rollup.topScore,
      jobDescription: campaign.jobDescription,
      jobUrl: campaign.jobUrl ?? null,
      companyUrl: campaign.companyUrl ?? null,
    },
    targets,
  };
}

export function perfPayload(state: StateDoc, groupBy: GroupBy, now: Date): PerfPayload {
  const input: Input = state;
  return {
    funnel: funnel(input).steps,
    overTime: ratesOverTime(input, { bucket: 'day' }),
    groups: groupRates(input, groupBy),
    scores: scoreDistribution(input),
    pacing: { rows: pacingStatus(input, now).rows },
  };
}
