import {
  applicationHeatmap, attentionCounts, peopleNeedingAttention, campaignLeaderboard, campaignRollup, distinctPeopleWith, funnel, groupRates, jobOutreach, jobOutreachLookup, jobPipeline, pacingStatus, ratesOverTime, scoreDistribution, sendHeatmap, timeToAccept, timeToReply, todayRungs,
  type AnalyticsInput, type GroupBy,
} from '../domain/analytics.js';
import { scoreJobFit } from '../domain/fit.js';
import { browserQueueCounts, type BrowserQueueSnapshot } from '../runtime/browser-mutex.js';
import { unescapeHtml } from '../shared/html.js';
import { companyMediaKey, personMediaKey } from '../media/paths.js';
import type { StateDoc } from '../store/state.js';
import type { Campaign, Job, MediaRecord } from '../types.js';

type Input = AnalyticsInput;

function mediaKeyFor(media: MediaRecord[], kind: MediaRecord['kind'], key: string): string | null {
  return media.some((record) => record.kind === kind && record.key === key) ? key : null;
}

import type {
  SummaryPayload, JobPayload, JobsPayload, PeoplePayload,
  CampaignsPayload, CampaignTargetPayload, CampaignDetailPayload, PerfPayload,
  VariantsPayload, SettingsPayload, PersonDetailPayload, JobDetailPayload, NotificationsPayload,
  ScheduledPayload,
} from '../shared/api-contract.js';

export type { SummaryPayload, JobPayload, JobsPayload, PersonPayload, PeoplePayload,
  CampaignsPayload, CampaignTargetPayload, CampaignDetailPayload, PerfPayload,
  VariantsPayload, SettingsPayload, PersonDetailPayload, JobDetailPayload, NotificationsPayload,
  ScheduledPayload,
} from '../shared/api-contract.js';

/** The calendar day of an instant in a timezone, as YYYY-MM-DD. A bad zone falls back to UTC. */
function dayIn(at: string | Date, timeZone: string): string {
  const date = typeof at === 'string' ? new Date(at) : at;
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'UTC' }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }).format(date);
  }
}

function goalsFor(state: StateDoc, now: Date): SummaryPayload['goals'] {
  const zone = state.settings.timezone;
  const today = dayIn(now, zone);
  const isToday = (at: string): boolean => dayIn(at, zone) === today;
  const sentToday = (type: 'invite_sent' | 'message_sent'): number =>
    state.interactions.filter((i) => i.outcome === 'ok' && i.type === type && isToday(i.at)).length;
  // A job counts toward "applied today" once, on the day it first reached Applied. Later entries (a
  // restore from the archive, a move back from Phone screen) are the same application, not a new one.
  const appliedToday = state.jobs.filter((job) => {
    const first = (job.history ?? []).find((entry) => entry.status === 'applied');
    return first !== undefined && isToday(first.at);
  }).length;
  return {
    applied: { value: appliedToday, goal: state.settings.dailyGoalApplied },
    invites: { value: sentToday('invite_sent'), goal: state.settings.dailyGoalInvites },
    messages: { value: sentToday('message_sent'), goal: state.settings.dailyGoalMessages },
  };
}

function nextInterviewFor(state: StateDoc, now: Date): SummaryPayload['nextInterview'] {
  const upcoming = state.jobs
    .filter((job) => job.interviewAt !== undefined && job.status !== 'skipped' && job.status !== 'rejected' && Date.parse(job.interviewAt) >= now.getTime())
    .sort((a, b) => Date.parse(a.interviewAt as string) - Date.parse(b.interviewAt as string))[0];
  if (upcoming === undefined) return null;
  return { jobId: upcoming.id, title: unescapeHtml(upcoming.title), company: unescapeHtml(upcoming.company), at: upcoming.interviewAt as string };
}

export function summaryPayload(
  state: StateDoc,
  now: Date,
  browserQueue: BrowserQueueSnapshot = { holding: null, waiting: [] },
  usageToday: SummaryPayload['usageToday'] = null,
): SummaryPayload {
  const input: Input = state;
  const { steps } = funnel(input);
  const byKey = new Map(steps.map((step) => [step.key, step.count]));
  const rungs = todayRungs(input, now);
  const jobsNew = state.jobs.filter((job) => job.status === 'new').length;
  const paced = pacingStatus(input, now);
  // The top strip's accepted/replied/accept-rate come from the same distinct-people
  // funnel the Funnel card renders, so the two can never disagree. "sent" stays a raw
  // count of send actions (an activity total, not a people count); the rates below are
  // each divided by the people they actually apply to, not by that activity total.
  const invited = byKey.get('invited') ?? 0;
  const accepted = byKey.get('accepted') ?? 0;
  const replied = byKey.get('replied') ?? 0;
  const messaged = byKey.get('messaged') ?? 0;
  const reached = distinctPeopleWith(input, ['invite_sent', 'message_sent']);
  // Only delivered sends count as "sent": a failed attempt is not outreach.
  // The label is "sends" in the UI because this is an action total, while the
  // rates beside it divide by the people each one actually applies to.
  const sent = state.interactions.filter((i) =>
    i.outcome === 'ok' && (i.type === 'invite_sent' || i.type === 'message_sent')).length;
  return {
    generatedAt: now.toISOString(),
    counts: {
      people: state.people.length,
      campaigns: state.campaigns.length,
      jobsNew,
      targets: state.targets.length,
      sent,
      reached,
      invited,
      messaged,
      accepted,
      replied,
      acceptRate: invited === 0 ? 0 : Math.round((accepted / invited) * 100),
      replyRate: messaged === 0 ? 0 : Math.round((replied / messaged) * 100),
      pendingApprovals: rungs.pendingApprovals,
    },
    funnel: { steps },
    rungs,
    pacing: { rows: paced.rows },
    scores: scoreDistribution(input),
    goals: goalsFor(state, now),
    nextInterview: nextInterviewFor(state, now),
    browserQueue: browserQueueCounts(browserQueue),
    usageToday,
  };
}

function campaignIdsByCompany(state: StateDoc): Map<string, string> {
  const byCompany = new Map<string, string>();
  for (const campaign of state.campaigns) {
    // Matches Today: an archived campaign is not offered as a company's campaign.
    if (campaign.archivedAt !== undefined) continue;
    const key = companyMediaKey(campaign.company);
    if (!byCompany.has(key) || campaign.status === 'active') byCompany.set(key, campaign.id);
  }
  return byCompany;
}

/** Stages a job can bounce through and come back from (Mark rejected, Archive, each with an Undo). */
const BOUNCE_STAGES: readonly string[] = ['rejected', 'skipped'];

/**
 * When a job entered the stage it is in. A trip out through rejected or archived and straight back (A, B, A)
 * is an Undo, so it counts as never having left A. For Applied the application date wins when it is earlier.
 */
function stageEnteredAt(job: Job, appliedAt: string | undefined): string | null {
  const history = job.history ?? [];
  let index = -1;
  for (let i = history.length - 1; i >= 0; i -= 1) if (history[i]?.status === job.status) { index = i; break; }
  while (index >= 2 && history[index - 2]?.status === job.status && BOUNCE_STAGES.includes(history[index - 1]?.status ?? '')) index -= 2;
  const entered = index >= 0 ? history[index]?.at ?? null : null;
  if (job.status !== 'applied') return entered;
  if (entered === null) return appliedAt ?? null;
  if (appliedAt !== undefined && Date.parse(appliedAt) < Date.parse(entered)) return appliedAt;
  return entered;
}

function jobRow(state: StateDoc, job: Job, byCompany: Map<string, string>, outreachFor: (company: string) => ReturnType<typeof jobOutreach>): JobPayload {
  const campaignId = job.campaignId ?? byCompany.get(companyMediaKey(job.company)) ?? null;
  const campaign = campaignId === null ? undefined : state.campaigns.find((candidate) => candidate.id === campaignId);
  return {
    id: job.id, title: unescapeHtml(job.title), company: unescapeHtml(job.company), location: unescapeHtml(job.location),
    workplaceType: job.workplaceType, url: job.url, postedText: job.postedText,
    postedAt: job.postedAt, status: job.status,
    previousStatus: job.previousStatus ?? null,
    interviewAt: job.interviewAt ?? null,
    appliedAt: campaign?.appliedAt ?? null,
    stageAt: stageEnteredAt(job, campaign?.appliedAt),
    mediaKey: mediaKeyFor(state.media, 'company', companyMediaKey(job.company)),
    campaignId,
    // The same description the drawer scores against, so the card and its drawer never disagree.
    fit: state.profile ? scoreJobFit(state.profile, job, jobDescriptionOf(job, campaign)).total : null,
    ...outreachFor(job.company),
  };
}

/** The text fit is scored against: the linked campaign's description when it has one, else the job's own. */
function jobDescriptionOf(job: Job, campaign: Campaign | undefined): string {
  return campaign?.jobDescription?.trim() ? campaign.jobDescription : (job.description ?? '');
}

export function jobsPayload(state: StateDoc): JobsPayload {
  // Prefer the link stored on the job. Older rows have none, so fall back to
  // the campaign at the same normalized company.
  const byCompany = campaignIdsByCompany(state);
  const outreachFor = jobOutreachLookup(state);
  return { jobs: state.jobs.map((job) => jobRow(state, job, byCompany, outreachFor)) };
}

/** One job with its fit breakdown, description, and best-matching contacts, or null when the id is unknown. */
export function jobDetailPayload(state: StateDoc, jobId: string): JobDetailPayload | null {
  const job = state.jobs.find((candidate) => candidate.id === jobId);
  if (!job) return null;
  const row = jobRow(state, job, campaignIdsByCompany(state), jobOutreachLookup(state));
  const campaign = row.campaignId === null ? undefined : state.campaigns.find((candidate) => candidate.id === row.campaignId);
  const description = jobDescriptionOf(job, campaign);
  const fit = state.profile ? scoreJobFit(state.profile, job, description) : null;
  const detail = campaign === undefined ? null : campaignPayload(state, campaign.id);
  return {
    job: row,
    fit: fit === null ? null : {
      total: fit.total, partial: fit.partial, breakdown: fit.breakdown,
      matchedSkills: fit.matchedSkills, missingSkills: fit.missingSkills,
    },
    description,
    campaign: campaign === undefined ? null : { id: campaign.id, company: campaign.company, targets: detail?.targets.length ?? 0 },
    topContacts: detail?.targets.slice(0, 3) ?? [],
    history: (job.history ?? []).map((entry) => ({ status: entry.status, at: entry.at })),
  };
}

export function peoplePayload(state: StateDoc): PeoplePayload {
  return {
    people: state.people.map((person) => {
      // A person can be a target in several campaigns; the best-scoring one wins
      // so the roster shows the strongest reason this person matters.
      const targets = state.targets.filter((target) => target.personId === person.id);
      const best = targets.slice().sort((a, b) => b.score - a.score)[0];
      const bestCampaign = best === undefined ? undefined : state.campaigns.find((campaign) => campaign.id === best.campaignId);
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
        campaignRole: bestCampaign?.roleTitle ?? null,
        campaignCompany: bestCampaign?.company ?? null,
        mediaKey: mediaKeyFor(state.media, 'person', personMediaKey(person.profileSlug)),
        discoveredAt: person.discoveredAt,
      };
    }),
  };
}

export function campaignsPayload(state: StateDoc, now: Date = new Date()): CampaignsPayload {
  const rung = todayRungs(state, now).groups.find((group) => group.rung === 'accepted_not_messaged');
  const waiting = new Set((rung?.entries ?? []).map((entry) => entry.personId));
  const open = new Set(['new', 'requested', 'connected']);
  return {
    campaigns: campaignRollup(state).map((rollup) => ({
      ...rollup,
      toGreet: state.targets.filter((target) => target.campaignId === rollup.campaignId && open.has(target.status) && waiting.has(target.personId)).length,
      // The rollup carries the company's derived key; whether a logo exists is a
      // separate fact, and without it the view renders a broken image.
      companyMediaKey: mediaKeyFor(state.media, 'company', rollup.companyMediaKey),
    })),
  };
}

const words = (text: string): Set<string> => new Set(text.toLowerCase().split(/[^a-z0-9+#.]+/).filter((word) => word.length >= 3));

/**
 * The campaign job a person's headline reads closest to, by shared words with the job title. Only meaningful
 * with two or more jobs; ties and no overlap go to the first job, which keeps the answer stable.
 */
export function bestJobId(headline: string, jobs: readonly JobPayload[]): string | null {
  if (jobs.length < 2) return null;
  const have = words(headline);
  let best = jobs[0] as JobPayload;
  let bestScore = -1;
  for (const job of jobs) {
    let score = 0;
    for (const word of words(job.title)) if (have.has(word)) score += 1;
    if (score > bestScore) { best = job; bestScore = score; }
  }
  return best.id;
}

export function campaignPayload(state: StateDoc, campaignId: string): CampaignDetailPayload | null {
  const rollup = campaignRollup(state).find((candidate) => candidate.campaignId === campaignId);
  if (!rollup) return null;
  const campaign = state.campaigns.find((candidate) => candidate.id === campaignId);
  if (!campaign) return null;
  const people = peoplePayload(state).people;
  const targets: CampaignTargetPayload[] = state.targets
    .filter((target) => target.campaignId === campaignId)
    .sort((a, b) => b.score - a.score)
    .flatMap((target) => {
      const person = people.find((candidate) => candidate.id === target.personId);
      if (!person) return [];
      return [{ ...person, personId: target.personId, score: target.score, status: target.status, targetUpdatedAt: target.updatedAt, bestJobId: null }];
    });
  const byCompany = campaignIdsByCompany(state);
  // A campaign is one role at a company, so a second role there lives under its own campaign. The jobs at the
  // company are listed on each, which is what lets a person be matched to the role they fit best.
  const key = companyMediaKey(campaign.company);
  const outreachFor = jobOutreachLookup(state);
  const jobs = state.jobs
    .filter((job) => job.campaignId === campaignId || companyMediaKey(job.company) === key)
    .map((job) => jobRow(state, job, byCompany, outreachFor));
  for (const target of targets) target.bestJobId = bestJobId(target.headline, jobs);
  return {
    campaign: {
      id: rollup.campaignId,
      company: rollup.company,
      roleTitle: rollup.roleTitle,
      status: rollup.status,
      archivedAt: rollup.archivedAt,
      companyMediaKey: mediaKeyFor(state.media, 'company', rollup.companyMediaKey),
      targets: rollup.targets,
      contacted: rollup.contacted,
      accepted: rollup.accepted,
      replied: rollup.replied,
      topScore: rollup.topScore,
      jobDescription: campaign.jobDescription,
      jobUrl: campaign.jobUrl ?? null,
      companyUrl: campaign.companyUrl ?? null,
      companyId: campaign.companyId ?? null,
    },
    jobs,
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
    heatmap: sendHeatmap(input, now),
    jobHeatmap: applicationHeatmap(input, now),
    pipeline: jobPipeline(input),
    leaderboard: campaignLeaderboard(input, 5).map((row) => ({ ...row, companyMediaKey: mediaKeyFor(state.media, 'company', row.companyMediaKey) })),
    attention: attentionCounts(input, now),
    attentionPeople: peopleNeedingAttention(input, now),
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
      code: variant.code,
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
  // Old interactions stored no text on the prepared event — the draft lives on
  // the approval. Join it back so the timeline can show what was prepared
  // instead of a blank row.
  const approvalById = new Map(state.approvals.map((approval) => [approval.id, approval]));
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
      // Oldest first: the conversation chain reads top-to-bottom.
      .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
      .map((interaction) => {
        const approval = interaction.approvalId === undefined ? undefined : approvalById.get(interaction.approvalId);
        const draft = approval?.payload.text ?? approval?.payload.note ?? null;
        return {
          id: interaction.id,
          type: interaction.type,
          at: interaction.at,
          text: interaction.text ?? null,
          outcome: interaction.outcome,
          error: interaction.error ?? null,
          campaignId: interaction.campaignId ?? null,
          approvalId: interaction.approvalId ?? null,
          draftText: draft,
          variant: interaction.variant ?? null,
          sentiment: interaction.sentiment ?? null,
          // Only an outside message has a date that may be unknown: without this the page would show the sync time as when it was sent.
          ...(interaction.type === 'message_external'
            ? { dateKnown: interaction.dateKnown === true, ...(interaction.threadKey === undefined ? {} : { threadKey: interaction.threadKey }) }
            : {}),
        };
      }),
    thread: original?.thread === undefined ? null : { readAt: original.thread.readAt, messages: original.thread.messages, sentiment: original.thread.sentiment ?? null },
  };
}

const RECENT_NOTIFICATIONS = 20;

export function notificationsPayload(state: StateDoc): NotificationsPayload {
  const newestFirst = [...state.notifications].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const isUnread = (n: { readAt?: string; dismissedAt?: string }): boolean => !n.readAt && !n.dismissedAt;
  const recent = new Set(newestFirst.slice(0, RECENT_NOTIFICATIONS).map((n) => n.id));
  return {
    notifications: newestFirst.filter((n) => isUnread(n) || recent.has(n.id)),
    counts: { unread: newestFirst.filter(isUnread).length, total: newestFirst.length },
  };
}

/** How many of a task's newest runs the "ok of total" counter looks at. */
export const SCHEDULED_RECENT_RUNS = 15;
const RUN_TEXT_LIMIT = 160;

const oneLine = (text: string | undefined): string | null => {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim();
  if (flat === '') return null;
  return flat.length > RUN_TEXT_LIMIT ? `${flat.slice(0, RUN_TEXT_LIMIT - 1)}…` : flat;
};

/**
 * The scheduled tasks and how their latest runs went, for the read-only task rows. A task is `running` while its newest run
 * is, `failed` or `done` by how that run ended, and `waiting` when it is disabled, has not run yet, or its run is delayed for a retry.
 */
export function scheduledPayload(state: StateDoc, now: Date): ScheduledPayload {
  const runsByTask = new Map<string, StateDoc['taskRuns']>();
  for (const run of state.taskRuns) {
    const list = runsByTask.get(run.taskId);
    if (list === undefined) runsByTask.set(run.taskId, [run]);
    else list.push(run);
  }
  const tasks = state.scheduledTasks.map((task): ScheduledPayload['tasks'][number] => {
    const runs = [...(runsByTask.get(task.id) ?? [])].sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0));
    const newest = runs[0];
    const window = runs.slice(0, SCHEDULED_RECENT_RUNS);
    const finished = window.filter((run) => run.status === 'ok' || run.status === 'failed');
    const taskState: ScheduledPayload['tasks'][number]['state'] = newest?.status === 'running' ? 'running'
      : !task.enabled || newest === undefined ? 'waiting'
      : newest.status === 'failed' ? 'failed'
      : newest.status === 'ok' ? 'done'
      : 'waiting';
    return {
      id: task.id,
      routine: task.routine,
      schedule: { ...task.schedule },
      enabled: task.enabled,
      createdBy: task.createdBy,
      lastRunAt: task.lastRunAt ?? null,
      nextRunAt: task.nextRunAt,
      state: taskState,
      latest: newest === undefined ? null : {
        status: newest.status,
        startedAt: newest.startedAt,
        endedAt: newest.endedAt ?? null,
        summary: oneLine(newest.summary),
        error: oneLine(newest.error),
        attempt: newest.attempt,
        retryAt: newest.retryAt ?? null,
      },
      recent: { ok: finished.filter((run) => run.status === 'ok').length, total: finished.length, window: SCHEDULED_RECENT_RUNS },
    };
  });
  tasks.sort((a, b) => Number(b.enabled) - Number(a.enabled) || (a.nextRunAt < b.nextRunAt ? -1 : a.nextRunAt > b.nextRunAt ? 1 : 0));
  return { generatedAt: now.toISOString(), tasks };
}
