import fs from 'node:fs';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { AppError } from '../errors.js';
import { scoreJobFit } from '../domain/fit.js';
import { jobDetailPayload } from '../dashboard/api.js';
import { DEFAULT_POSTED_WITHIN_DAYS } from '../domain/jobs.js';
import { DAY_MS } from '../config.js';
import { companyMediaKey } from '../media/paths.js';

async function captureCompanyLogoFromUrl(deps: Deps, company: string, url: string | undefined): Promise<import('../types.js').MediaRecord | undefined> {
  const logoUrl = (url ?? '').trim();
  if (!logoUrl || !/^https?:\/\//i.test(logoUrl)) return undefined;
  const key = companyMediaKey(company);
  if (!key) return undefined;
  const existing = deps.store.getMedia('company', key);
  if (existing) return existing;
  try {
    const res = await fetch(logoUrl, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return undefined;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) return undefined;
    const record = await deps.media.capture({ kind: 'company', key, source: 'search' }, async (absPath) => {
      await fs.promises.writeFile(absPath, buf);
    });
    return record;
  } catch {
    // Best-effort: logo capture must never fail search.
    return undefined;
  }
}

export async function searchJobs(deps: Deps, input: { keywords: string; location: string; limit?: number; postedWithinDays?: number }) {
  const keywords = input.keywords.trim();
  const location = input.location.trim();
  if (!keywords) {
    throw new AppError('INVALID_INPUT', 'keywords are required', 'Pass the role you are looking for, for example "product manager".');
  }
  if (!location) {
    throw new AppError('INVALID_INPUT', 'location is required', 'Pass a city or region; fully-remote postings are hidden, so a real place is needed.');
  }
  const found = await deps.browser.searchJobs({
    keywords,
    location,
    postedWithinDays: input.postedWithinDays ?? DEFAULT_POSTED_WITHIN_DAYS,
    ...(input.limit !== undefined ? { limit: input.limit } : {}),
  });
  let discovered = 0;
  const jobs: typeof found.jobs = [];
  for (const job of found.jobs) {
    const { job: stored, created } = deps.store.upsertJob(job);
    if (created) discovered += 1;
    jobs.push(stored);
    await captureCompanyLogoFromUrl(deps, stored.company, (job as { companyLogoUrl?: string }).companyLogoUrl);
  }
  return {
    jobs,
    discovered,
    hiddenRemote: found.hiddenRemote,
    // Postings dropped for being older than the window, and kept ones whose age could not be read.
    droppedStale: found.droppedStale,
    undated: found.undated,
    // The place LinkedIn actually searched; show it, so a place that was resolved differently than meant is noticed.
    ...(found.searchedLocation !== undefined ? { searchedLocation: found.searchedLocation } : {}),
  };
}

const JOB_STATUSES = ['new', 'campaign_started', 'applied', 'phone_screen', 'onsite', 'offer', 'rejected', 'skipped'] as const;
type JobStatusInput = (typeof JOB_STATUSES)[number];

/** Default page size. Full job records run to tens of kilobytes each, so an unbounded list can overflow a context window. */
export const LIST_JOBS_DEFAULT_LIMIT = 50;

interface ListJobsInput {
  status?: JobStatusInput | JobStatusInput[];
  company?: string;
  query?: string;
  workplaceType?: (typeof WORKPLACE_TYPES)[number];
  postedWithinDays?: number;
  postedAfter?: string;
  postedBefore?: string;
  addedWithinDays?: number;
  addedAfter?: string;
  addedBefore?: string;
  limit?: number;
  offset?: number;
  detail?: 'summary' | 'full';
}

function isoInstant(name: string, value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    throw new AppError('INVALID_INPUT', `${name} is not a date: ${value}`, 'Pass an ISO date such as 2026-12-01 or 2026-12-01T09:00:00Z.');
  }
  return new Date(ms).toISOString();
}

/** The later of an explicit lower bound and "N days ago". */
function lowerBound(name: string, after: string | undefined, withinDays: number | undefined, now: Date): string | undefined {
  const explicit = isoInstant(name, after);
  const rolling = withinDays === undefined ? undefined : new Date(now.getTime() - withinDays * DAY_MS).toISOString();
  return explicit !== undefined && rolling !== undefined ? (explicit > rolling ? explicit : rolling) : explicit ?? rolling;
}

export async function listJobs(deps: Deps, input: ListJobsInput) {
  const limit = input.limit ?? LIST_JOBS_DEFAULT_LIMIT;
  const offset = input.offset ?? 0;
  const now = deps.now();
  const postedAfter = lowerBound('postedAfter', input.postedAfter, input.postedWithinDays, now);
  const addedAfter = lowerBound('addedAfter', input.addedAfter, input.addedWithinDays, now);
  const postedBefore = isoInstant('postedBefore', input.postedBefore);
  const addedBefore = isoInstant('addedBefore', input.addedBefore);
  const { jobs, total } = deps.store.queryJobs({
    ...(input.status ? { status: input.status } : {}),
    ...(input.company ? { company: input.company } : {}),
    ...(input.query ? { query: input.query } : {}),
    ...(input.workplaceType ? { workplaceType: input.workplaceType } : {}),
    ...(postedAfter ? { postedAfter } : {}),
    ...(postedBefore ? { postedBefore } : {}),
    ...(addedAfter ? { addedAfter } : {}),
    ...(addedBefore ? { addedBefore } : {}),
    offset,
    limit,
  });
  const profile = deps.store.getProfile();
  const campaigns = profile ? new Map(deps.store.listCampaigns().map((campaign) => [campaign.id, campaign])) : undefined;
  const full = input.detail === 'full';
  const rows = jobs.map((job) => {
    const campaign = job.campaignId ? campaigns?.get(job.campaignId) : undefined;
    const fit = profile
      ? { fit: scoreJobFit(profile, job, campaign?.jobDescription?.trim() ? campaign.jobDescription : job.description) }
      : {};
    if (full) return { ...job, ...fit };
    const { description, history: _history, companyLogoUrl: _logo, ...rest } = job;
    return { ...rest, hasDescription: (description ?? '').trim() !== '', ...fit };
  });
  return {
    jobs: rows,
    total,
    returned: rows.length,
    offset,
    ...(offset + rows.length < total ? { nextOffset: offset + rows.length } : {}),
  };
}

export async function createCampaignFromJob(deps: Deps, input: {
  jobId: string; fetchDescription?: boolean; jobDescription?: string;
}) {
  const job = deps.store.getJob(input.jobId);
  if (job.campaignId) {
    return {
      campaign: deps.store.getCampaign(job.campaignId),
      job,
      descriptionFetched: false,
      existing: true,
    };
  }
  let description = (input.jobDescription ?? '').trim() || (job.description ?? '').trim();
  let descriptionFetched = false;
  if (description === '' && input.fetchDescription !== false) {
    if (job.url.trim() === '') {
      throw new AppError('INVALID_INPUT', 'this job has no URL to fetch a description from', 'Pass jobDescription, or add a job with a URL.');
    }
    // A fetch failure must not create a campaign with an empty JD: the campaign
    // is the input to drafting, and a blank JD silently weakens every draft.
    const fetched = await deps.browser.getJobDescription(job.url);
    description = fetched.description;
    descriptionFetched = true;
    deps.store.setJobDescription(job.id, description);
  }
  const campaign = deps.store.createCampaign({
    company: job.company,
    roleTitle: job.title,
    jobDescription: description,
    ...(job.url ? { jobUrl: job.url } : {}),
  });
  const linked = deps.store.setJobCampaign(job.id, campaign.id);
  return { campaign, job: linked, descriptionFetched, existing: false };
}

export async function scoreJobFitTool(deps: Deps, input: { jobId: string; description?: string }) {
  const profile = deps.store.getProfile();
  if (!profile) {
    throw new AppError('PROFILE_MISSING', 'no candidate profile is saved', 'Run save_my_profile first so fit can compare your skills and target roles.');
  }
  const job = deps.store.getJob(input.jobId);
  const campaign = job.campaignId ? deps.store.listCampaigns().find((candidate) => candidate.id === job.campaignId) : undefined;
  const description = input.description ?? (campaign?.jobDescription?.trim() ? campaign.jobDescription : job.description);
  return { job, fit: scoreJobFit(profile, job, description) };
}

export async function setJobStatus(deps: Deps, input: { jobId: string; status: JobStatusInput; note?: string }) {
  return deps.store.setJobStatus(input.jobId, input.status, input.note);
}

/**
 * Same as the dashboard's Restore: a cleared or rejected job goes back to the stage it was in. A job that is
 * already live is returned unchanged with restored false, so a repeated call or a stale Undo is harmless.
 */
export async function restoreJob(deps: Deps, input: { jobId: string }) {
  const job = deps.store.getJob(input.jobId);
  if (job.status !== 'skipped' && job.status !== 'rejected') return { job, restored: false };
  return { job: deps.store.restoreJob(job.id), restored: true };
}

/** One stored job with its fit, description, campaign link, top contacts and stage history. Stored data only: no browser. */
export async function getJob(deps: Deps, input: { jobId: string }) {
  deps.store.getJob(input.jobId);
  return jobDetailPayload(deps.store.raw(), input.jobId);
}

const WORKPLACE_TYPES = ['on_site', 'remote', 'hybrid', 'unknown'] as const;

export async function addJobForCampaign(deps: Deps, input: {
  campaignId: string; title?: string; location?: string; workplaceType?: (typeof WORKPLACE_TYPES)[number]; url?: string; postedAt?: string;
}) {
  const { campaignId, ...rest } = input;
  return deps.store.addJobForCampaign(campaignId, rest);
}

export async function addAppliedJob(deps: Deps, input: {
  company: string; title: string; location?: string; workplaceType?: (typeof WORKPLACE_TYPES)[number]; url?: string; postedAt?: string; note?: string;
}) {
  return deps.store.addAppliedJob(input);
}

const DISCOVERY_SOURCES = ['indeed', 'linkedin', 'hiringcafe', 'other'] as const;

export async function saveDiscoveredJob(deps: Deps, input: {
  source: (typeof DISCOVERY_SOURCES)[number]; title: string; company: string; location?: string;
  workplaceType?: (typeof WORKPLACE_TYPES)[number]; url?: string; postedAt?: string; description?: string;
}) {
  return deps.store.upsertDiscoveredJob(input);
}

/** Saves a job's posting text: the text passed, or the posting fetched from the job's URL when none is passed. */
export async function saveJobDescription(deps: Deps, input: { jobId: string; description?: string }) {
  const job = deps.store.getJob(input.jobId);
  let description = (input.description ?? '').trim();
  let fetched = false;
  if (description === '') {
    if (job.url.trim() === '') {
      throw new AppError('INVALID_INPUT', 'this job has no URL to fetch a description from', 'Pass description with the posting text.');
    }
    description = (await deps.browser.getJobDescription(job.url)).description;
    fetched = true;
  }
  return { job: deps.store.setJobDescription(job.id, description), fetched };
}

export async function addCampaignForJob(deps: Deps, input: {
  jobId: string; company?: string; roleTitle?: string; appliedAt?: string;
}) {
  const before = deps.store.getJob(input.jobId);
  const existing = before.campaignId !== undefined;
  const { jobId, ...rest } = input;
  const campaign = deps.store.addCampaignForJob(jobId, rest);
  return { campaign, job: deps.store.getJob(jobId), existing };
}

export async function recordSubmission(deps: Deps, input: { jobId: string; appliedAt?: string }) {
  return deps.store.recordSubmission(input.jobId, input.appliedAt === undefined ? {} : { appliedAt: input.appliedAt });
}

/** Push jobs to the Apply Queue. The Chrome extension opens them one after another once the current application is submitted. */
export async function queueForApply(deps: Deps, input: { jobs: Array<{ jobId: string; applyUrl?: string }> }) {
  return deps.store.queueForApply(input.jobs);
}

export async function listApplyQueue(deps: Deps) {
  return deps.store.listApplyQueue().map((job) => ({
    jobId: job.id, company: job.company, title: job.title, location: job.location,
    applyUrl: job.applyUrl ?? job.url, queuedAt: job.applyQueuedAt,
  }));
}

export async function removeFromApplyQueue(deps: Deps, input: { jobId: string }) {
  const { job, removed } = deps.store.dequeueApply(input.jobId);
  return { jobId: job.id, removed };
}

export function registerJobTools(server: McpServer, deps: Deps): void {
  registerTool(server, deps, 'search_jobs', 'Search LinkedIn job postings by role and location. Read-only. The location is resolved to LinkedIn\'s own place and returned as searchedLocation: check it is the place meant and retry with a fuller name if not (an unknown place is an error, never a silent fallback). Only postings from the last postedWithinDays days (default 7) are returned, newest first; droppedStale counts older ones and undated counts postings whose age could not be read (kept). Fully-remote postings are hidden.', z.object({
    keywords: z.string(), location: z.string(), limit: z.number().int().min(1).max(100).optional(),
    postedWithinDays: z.number().int().min(1).max(30).optional(),
  }), searchJobs);
  registerTool(server, deps, 'list_jobs', 'List stored jobs, newest posting first. Stored data only; never opens LinkedIn. Narrow the list with filters instead of fetching everything: status (one or several), company (exact name, case-insensitive), query (case-insensitive substring of title, company or location), workplaceType, and dates. Date filters take ISO dates (2026-12-01) or a rolling window: postedWithinDays/postedAfter/postedBefore use the posting date (falling back to the day the job was first stored when LinkedIn gave no age), addedWithinDays/addedAfter/addedBefore use the day the job was first stored. At most 50 jobs come back unless you pass limit (max 100); the result reports total matches and a nextOffset to page on. Rows are summaries (hasDescription instead of the posting text, no history): call get_job for one job in full, or pass detail "full" for small lists.', z.object({
    status: z.union([z.enum(JOB_STATUSES), z.array(z.enum(JOB_STATUSES)).min(1)]).optional(),
    company: z.string().optional(),
    query: z.string().optional(),
    workplaceType: z.enum(WORKPLACE_TYPES).optional(),
    postedWithinDays: z.number().int().min(1).max(365).optional(),
    postedAfter: z.string().optional(),
    postedBefore: z.string().optional(),
    addedWithinDays: z.number().int().min(1).max(365).optional(),
    addedAfter: z.string().optional(),
    addedBefore: z.string().optional(),
    limit: z.number().int().min(1).max(100).optional(),
    offset: z.number().int().min(0).optional(),
    detail: z.enum(['summary', 'full']).optional(),
  }), listJobs);
  registerTool(server, deps, 'queue_for_apply', 'Push jobs the user wants to apply to into the Apply Queue. The Jobhunt Chrome extension opens the next queued job after the user submits the current application, so the user never has to ask for each one. Pass jobs in the order they should be opened. applyUrl is the application page when it differs from the stored job url (for example the Greenhouse or Lever link behind a LinkedIn listing); it must be http(s). Only jobs still new or campaign_started can be queued; a job already queued keeps its place. Never submits anything. Returns { queued, alreadyQueued, refused }.', z.object({
    jobs: z.array(z.object({ jobId: z.string(), applyUrl: z.string().max(2000).optional() })).min(1).max(100),
  }), queueForApply);
  registerTool(server, deps, 'list_apply_queue', 'List the Apply Queue, next job first: jobId, company, title, location, applyUrl, queuedAt.', z.object({}), listApplyQueue);
  registerTool(server, deps, 'remove_from_apply_queue', 'Take a job out of the Apply Queue (not a status change; the job record stays). Safe to call for a job that is not queued.', z.object({ jobId: z.string() }), removeFromApplyQueue);
  registerTool(server, deps, 'set_job_status', 'Set a stored job\'s status and optional note, including the interview-pipeline stages. jobId is the internal job_... id, not LinkedIn\'s posting id.', z.object({
    jobId: z.string(), status: z.enum(JOB_STATUSES), note: z.string().optional(),
  }), setJobStatus);
  registerTool(server, deps, 'restore_job', 'Undo a clear or a rejection: put a skipped or rejected job back in the stage it was in (the dashboard\'s Restore). A job that is not cleared is returned unchanged with restored false. Prefer this to set_job_status back to new, which forgets the earlier stage.', z.object({ jobId: z.string() }), restoreJob);
  registerTool(server, deps, 'get_job', 'Read one stored job: status, stage history, fit against your profile, the campaign description, linked campaign and top contacts. Stored data only; never opens LinkedIn.', z.object({ jobId: z.string() }), getJob);
  registerTool(server, deps, 'add_job_for_campaign', 'Create the job record for a campaign that has none (for example one applied to directly), so set_job_status and the dashboard treat it like any discovered posting. Fields default from the campaign (status applied if appliedAt is set, else campaign_started). Idempotent: the existing job is returned unchanged.', z.object({
    campaignId: z.string(), title: z.string().optional(), location: z.string().optional(),
    workplaceType: z.enum(WORKPLACE_TYPES).optional(), url: z.string().optional(), postedAt: z.string().optional(),
  }), addJobForCampaign);
  registerTool(server, deps, 'add_applied_job', 'DEPRECATED. Use save_discovered_job, then record_submission (both idempotent). This creates a new applied job record on every call with no dedupe, so a repeat call duplicates the application.', z.object({
    company: z.string(), title: z.string(), location: z.string().optional(),
    workplaceType: z.enum(WORKPLACE_TYPES).optional(), url: z.string().optional(), postedAt: z.string().optional(),
    note: z.string().optional(),
  }), addAppliedJob);
  registerTool(server, deps, 'save_discovered_job', 'Save a job found outside search_jobs (Indeed, hiring.cafe, anywhere) as a stored job with status new, so score_job_fit and the other job tools can use its jobId. Idempotent: a job already stored (same company, title and city, or same url, including search_jobs results) is returned with created false and its status untouched. Pass description if you have read the posting; it fills a job that has none and never overwrites one. Returns { job, created }.', z.object({
    source: z.enum(DISCOVERY_SOURCES), title: z.string(), company: z.string(), location: z.string().optional(),
    workplaceType: z.enum(WORKPLACE_TYPES).optional(), url: z.string().optional(), postedAt: z.string().optional(),
    description: z.string().optional(),
  }), saveDiscoveredJob);
  registerTool(server, deps, 'save_job_description', 'Save the posting text on a stored job for the dashboard and score_job_fit. Pass description with the text you read, or omit it to fetch the posting from the job\'s LinkedIn URL (opens the page in the browser). Replaces any description already saved. Returns { job, fetched }.', z.object({
    jobId: z.string(), description: z.string().optional(),
  }), saveJobDescription);
  registerTool(server, deps, 'record_submission', 'Record that the user submitted an application for a stored job: sets it to applied and records appliedAt (default now). The job must already have a saved posting description; if not, call save_job_description first and retry. Creates no campaign: start outreach with create_campaign_from_job or add_campaign_for_job. Idempotent (alreadyRecorded true on a repeat). A cleared job is refused until restored. Returns { job, campaign, alreadyRecorded }.', z.object({
    jobId: z.string(), appliedAt: z.string().optional(),
  }), recordSubmission);
  registerTool(server, deps, 'add_campaign_for_job', 'Create a campaign for a stored job that has none and link the two, without fetching the posting. company, roleTitle and appliedAt default from the job. Use it when there is no description to fetch; create_campaign_from_job fetches one. Idempotent: the existing campaign is returned unchanged.', z.object({
    jobId: z.string(), company: z.string().optional(), roleTitle: z.string().optional(), appliedAt: z.string().optional(),
  }), addCampaignForJob);
  registerTool(server, deps, 'create_campaign_from_job', 'Create a campaign from a stored job and link the two. Fetches the posting description unless jobDescription is passed. Nothing is sent. Use add_campaign_for_job when there is no description to fetch.', z.object({
    jobId: z.string(), fetchDescription: z.boolean().optional(), jobDescription: z.string().optional(),
  }), createCampaignFromJob);
  registerTool(server, deps, 'score_job_fit', 'Score a stored job against the saved candidate profile (title, skills, location).', z.object({
    jobId: z.string(), description: z.string().optional(),
  }), scoreJobFitTool);
}
