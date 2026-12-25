import fs from 'node:fs';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { AppError } from '../errors.js';
import { scoreJobFit } from '../domain/fit.js';
import { jobDetailPayload } from '../dashboard/api.js';
import { DEFAULT_POSTED_WITHIN_DAYS } from '../domain/jobs.js';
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

export async function listJobs(deps: Deps, input: { status?: JobStatusInput; company?: string; limit?: number }) {
  const jobs = deps.store.listJobs({
    ...(input.status ? { status: input.status } : {}),
    ...(input.company ? { company: input.company } : {}),
    ...(input.limit !== undefined ? { limit: input.limit } : {}),
  });
  const profile = deps.store.getProfile();
  if (!profile) return jobs;
  return jobs.map((job) => {
    const campaign = job.campaignId ? deps.store.listCampaigns().find((candidate) => candidate.id === job.campaignId) : undefined;
    return { ...job, fit: scoreJobFit(profile, job, campaign?.jobDescription?.trim() ? campaign.jobDescription : job.description) };
  });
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
  registerTool(server, deps, 'search_jobs', 'Search LinkedIn job postings by role and location. The location is resolved to LinkedIn\'s own place (e.g. "Edmonton, Alberta" becomes "Edmonton, Alberta, Canada") and the place actually searched is returned as searchedLocation; check it is the place meant, and retry with a fuller name if not. An unknown place is an error, never a silent fallback to another city. Only postings from the last postedWithinDays days (default 7) are returned, newest first; older ones are counted in droppedStale and postings whose age could not be read are kept and counted in undated. Fully-remote postings are hidden. Read-only on LinkedIn.', z.object({
    keywords: z.string(), location: z.string(), limit: z.number().int().min(1).max(100).optional(),
    postedWithinDays: z.number().int().min(1).max(30).optional(),
  }), searchJobs);
  registerTool(server, deps, 'list_jobs', 'List stored job records, newest first.', z.object({
    status: z.enum(JOB_STATUSES).optional(),
    company: z.string().optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }), listJobs);
  registerTool(server, deps, 'queue_for_apply', 'Push jobs the user wants to apply to into the Apply Queue. The Jobhunt Chrome extension opens the next queued job after the user submits the current application, so the user never has to ask for each one. Pass jobs in the order they should be opened. applyUrl is the application page when it differs from the stored job url (for example the Greenhouse or Lever link behind a LinkedIn listing); it must be http(s). Only jobs still new or campaign_started can be queued; a job already queued keeps its place. Never submits anything. Returns { queued, alreadyQueued, refused }.', z.object({
    jobs: z.array(z.object({ jobId: z.string(), applyUrl: z.string().max(2000).optional() })).min(1).max(100),
  }), queueForApply);
  registerTool(server, deps, 'list_apply_queue', 'List the Apply Queue, next job first: jobId, company, title, location, applyUrl, queuedAt.', z.object({}), listApplyQueue);
  registerTool(server, deps, 'remove_from_apply_queue', 'Take a job out of the Apply Queue (not a status change; the job record stays). Safe to call for a job that is not queued.', z.object({ jobId: z.string() }), removeFromApplyQueue);
  registerTool(server, deps, 'set_job_status', "Set a stored job record's status and optional note, including an interview-pipeline stage (campaign_started, phone_screen, onsite, offer, rejected). jobId is the internal job_... id from search_jobs or list_jobs, not LinkedIn's posting id.", z.object({
    jobId: z.string(), status: z.enum(JOB_STATUSES), note: z.string().optional(),
  }), setJobStatus);
  registerTool(server, deps, 'restore_job', 'Undo a clear or a rejection: put a skipped or rejected job back in the stage it was in (the dashboard\'s Restore). A job that is not cleared is returned unchanged with restored false. Prefer this to set_job_status back to new, which forgets the earlier stage. Returns { job, restored }.', z.object({ jobId: z.string() }), restoreJob);
  registerTool(server, deps, 'get_job', 'Read one stored job by its internal job_... id: status, stage history, fit against your profile, the campaign description, linked campaign, and its top contacts. Reads stored data only and never opens LinkedIn.', z.object({ jobId: z.string() }), getJob);
  registerTool(server, deps, 'add_job_for_campaign', 'Create a job record for a campaign that has none — e.g. one applied to directly, never found through search_jobs — so set_job_status and the dashboard work the same way for it as for any discovered posting. Fields default from the campaign (title from roleTitle, status "applied" if the campaign has appliedAt, else "campaign_started"); override any of them. Calling it again for the same campaign returns the existing job unchanged.', z.object({
    campaignId: z.string(), title: z.string().optional(), location: z.string().optional(),
    workplaceType: z.enum(WORKPLACE_TYPES).optional(), url: z.string().optional(), postedAt: z.string().optional(),
  }), addJobForCampaign);
  registerTool(server, deps, 'add_applied_job', 'DEPRECATED: use save_discovered_job followed by record_submission, which are idempotent. Record a job you already applied to outside search_jobs — e.g. applied directly on a company\'s own site — as a stored job with status "applied", so it shows up in list_jobs, the Applied tab, and set_job_status like any discovered posting. It has no campaign yet; follow up with add_campaign_for_job or create_campaign_from_job to track outreach against it. Each call creates a new job record — there\'s no posting id to dedupe on, so don\'t call it twice for the same application.', z.object({
    company: z.string(), title: z.string(), location: z.string().optional(),
    workplaceType: z.enum(WORKPLACE_TYPES).optional(), url: z.string().optional(), postedAt: z.string().optional(),
    note: z.string().optional(),
  }), addAppliedJob);
  registerTool(server, deps, 'save_discovered_job', 'Save a job found outside search_jobs (on Indeed, hiring.cafe, or anywhere else) as a stored job with status "new", so score_job_fit and the other job tools can use its jobId. Safe to call repeatedly: a job already stored (matched on company, title, and city, or on the same url, including one from search_jobs) is returned with created false and its status is never changed. Pass description when you have read the posting, so it is saved with the job (it fills a job that has none, and never overwrites one). Returns { job, created }.', z.object({
    source: z.enum(DISCOVERY_SOURCES), title: z.string(), company: z.string(), location: z.string().optional(),
    workplaceType: z.enum(WORKPLACE_TYPES).optional(), url: z.string().optional(), postedAt: z.string().optional(),
    description: z.string().optional(),
  }), saveDiscoveredJob);
  registerTool(server, deps, 'save_job_description', 'Save the posting text on a stored job so the dashboard shows it and score_job_fit can read skills from it. Pass description with the text you read; omit it to fetch the posting from the job\'s LinkedIn URL (opens the page in the browser). Replaces any description already saved on the job. Returns { job, fetched }.', z.object({
    jobId: z.string(), description: z.string().optional(),
  }), saveJobDescription);
  registerTool(server, deps, 'record_submission', 'Record that the user submitted an application for a stored job (sets the job to "applied" and records appliedAt; defaults to now, pass appliedAt for another date). Gated: the job must already have a saved posting description. If it does not, navigate to the job posting (use the job URL / saved job data) and call save_job_description first, then retry. Does NOT create a campaign; start outreach explicitly with create_campaign_from_job or add_campaign_for_job. Safe to call twice: an already-recorded job is returned with alreadyRecorded true. A cleared (skipped) job is refused until it is restored. Returns { job, campaign, alreadyRecorded } (campaign is the existing linked campaign, or undefined).', z.object({
    jobId: z.string(), appliedAt: z.string().optional(),
  }), recordSubmission);
  registerTool(server, deps, 'add_campaign_for_job', 'Create a campaign for a stored job that has none and link the two — the lean counterpart to create_campaign_from_job for a job with no description to fetch, such as one from add_applied_job. Unlike create_campaign_from_job, it never fetches the posting; company, roleTitle, and appliedAt default from the job and can be overridden. Calling it again for the same job returns the existing campaign unchanged.', z.object({
    jobId: z.string(), company: z.string().optional(), roleTitle: z.string().optional(), appliedAt: z.string().optional(),
  }), addCampaignForJob);
  registerTool(server, deps, 'create_campaign_from_job', 'Create a campaign from a stored job and link the two. Fetches the posting description unless jobDescription is passed. Nothing is sent.', z.object({
    jobId: z.string(), fetchDescription: z.boolean().optional(), jobDescription: z.string().optional(),
  }), createCampaignFromJob);
  registerTool(server, deps, 'score_job_fit', 'Score a stored job against the saved candidate profile (title, skills, location).', z.object({
    jobId: z.string(), description: z.string().optional(),
  }), scoreJobFitTool);
}
