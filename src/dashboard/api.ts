import {
  campaignRollup, distinctPeopleWith, funnel, groupRates, jobOutreach, pacingStatus, ratesOverTime, scoreDistribution, timeToAccept, timeToReply, todayRungs,
  type AnalyticsInput, type CampaignRollup, type FunnelStep, type GroupBy, type PacingRow,
  type RatePoint, type RungsPayload, type ScoreHistogram,
} from '../domain/analytics.js';
import { unescapeHtml } from '../shared/html.js';
import { companyMediaKey, personMediaKey } from '../media/paths.js';
import type { StateDoc } from '../store/state.js';
import type { MediaRecord } from '../types.js';

type Input = AnalyticsInput;

function mediaKeyFor(media: MediaRecord[], kind: MediaRecord['kind'], key: string): string | null {
  return media.some((record) => record.kind === kind && record.key === key) ? key : null;
}

import type {
  SummaryPayload, JobPayload, JobsPayload, PersonPayload, PeoplePayload,
  CampaignsPayload, CampaignTargetPayload, CampaignDetailPayload, PerfPayload,
  VariantsPayload, SettingsPayload, PersonDetailPayload,
} from '../shared/api-contract.js';

export type { SummaryPayload, JobPayload, JobsPayload, PersonPayload, PeoplePayload,
  CampaignsPayload, CampaignTargetPayload, CampaignDetailPayload, PerfPayload,
  VariantsPayload, SettingsPayload, PersonDetailPayload,
} from '../shared/api-contract.js';

export function summaryPayload(state: StateDoc, now: Date): SummaryPayload {
  const input: Input = state;
  const { steps } = funnel(input);
  const byKey = new Map(steps.map((step) => [step.key, step.count]));
  const rungs = todayRungs(input, now);
  const jobsNew = state.jobs.filter((job) => job.status === 'new').length;
  const paced = pacingStatus(input, now);
  // The top strip's accepted/replied/accept-rate come from the same distinct-people
  // funnel the Funnel card renders, so the two can never disagree (that disagreement —
  // "4 replied" up top against "Replied 2" in the funnel — was the bug). "sent" stays a
  // raw count of send actions (an activity total, not a people count); the rates below
  // are each divided by the people they actually apply to, not by that activity total.
  const invited = byKey.get('invited') ?? 0;
  const accepted = byKey.get('accepted') ?? 0;
  const replied = byKey.get('replied') ?? 0;
  const reached = distinctPeopleWith(input, ['invite_sent', 'message_sent']);
  const sentEvents = state.interactions.filter((i) => i.type === 'invite_sent' || i.type === 'message_sent').length;
  return {
    generatedAt: now.toISOString(),
    counts: {
      people: state.people.length,
      campaigns: state.campaigns.length,
      jobsNew,
      targets: state.targets.length,
      sent: sentEvents,
      accepted,
      replied,
      acceptRate: invited === 0 ? 0 : Math.round((accepted / invited) * 100),
      replyRate: reached === 0 ? 0 : Math.round((replied / reached) * 100),
      pendingApprovals: rungs.pendingApprovals,
    },
    funnel: { steps },
    rungs,
    pacing: { rows: paced.rows },
    scores: scoreDistribution(input),
  };
}

export function jobsPayload(state: StateDoc): JobsPayload {
  const input: Input = state;
  return {
    jobs: state.jobs.map((job) => ({
      id: job.id, title: unescapeHtml(job.title), company: unescapeHtml(job.company), location: unescapeHtml(job.location),
      workplaceType: job.workplaceType, url: job.url, postedText: job.postedText,
      postedAt: job.postedAt, status: job.status,
      mediaKey: mediaKeyFor(state.media, 'company', companyMediaKey(job.company)),
      ...jobOutreach(input, job.company),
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
  return {
    campaigns: campaignRollup(state).map((rollup) => ({
      ...rollup,
      // The rollup carries the company's derived key; whether a logo exists is a
      // separate fact, and without it the view renders a broken image.
      companyMediaKey: mediaKeyFor(state.media, 'company', rollup.companyMediaKey),
    })),
  };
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
      companyMediaKey: mediaKeyFor(state.media, 'company', rollup.companyMediaKey),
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
    timeToAccept: timeToAccept(input),
    timeToReply: timeToReply(input),
  };
}

export function variantsPayload(state: StateDoc): VariantsPayload {
  const input: Input = state;
  // A send records the variant's id (prepareMessage / prepareConnectionRequest),
  // so that id is the join key back from the rollup to the variant it belongs to.
  const byKey = new Map(groupRates(input, 'variant').groups.map((group) => [group.key, group]));
  return {
    variants: state.variants.map((variant) => ({
      id: variant.id,
      name: variant.name,
      stage: variant.stage,
      template: variant.template,
      stats: byKey.get(variant.id) ?? null,
    })),
  };
}

export function settingsPayload(state: StateDoc, now: Date): SettingsPayload {
  const input: Input = state;
  return {
    settings: { ...state.settings },
    pacing: { rows: pacingStatus(input, now).rows },
  };
}

export function personDetailPayload(state: StateDoc, personId: string): PersonDetailPayload | null {
  const person = peoplePayload(state).people.find((candidate) => candidate.id === personId);
  if (!person) return null;
  const campaignById = new Map(state.campaigns.map((campaign) => [campaign.id, campaign]));
  const targets = state.targets
    .filter((target) => target.personId === personId)
    .sort((a, b) => b.score - a.score);
  const best = targets[0];
  const original = state.people.find((candidate) => candidate.id === personId);
  return {
    person,
    scoreBreakdown: best?.scoreBreakdown ?? null,
    notes: original?.notes ?? null,
    campaigns: targets.flatMap((target) => {
      const campaign = campaignById.get(target.campaignId);
      if (!campaign) return [];
      return [{
        campaignId: target.campaignId,
        company: campaign.company,
        roleTitle: campaign.roleTitle,
        status: target.status,
        score: target.score,
        variant: target.variant ?? null,
      }];
    }),
    interactions: state.interactions
      .filter((interaction) => interaction.personId === personId)
      .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
      .map((interaction) => ({
        id: interaction.id,
        type: interaction.type,
        at: interaction.at,
        text: interaction.text ?? null,
        outcome: interaction.outcome,
        campaignId: interaction.campaignId ?? null,
      })),
  };
}
