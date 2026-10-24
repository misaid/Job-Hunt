import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { AppError } from '../errors.js';

export async function searchJobs(deps: Deps, input: { keywords: string; location: string; limit?: number }) {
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
    ...(input.limit !== undefined ? { limit: input.limit } : {}),
  });
  let discovered = 0;
  const jobs = found.jobs.map((job) => {
    const { job: stored, created } = deps.store.upsertJob(job);
    if (created) discovered += 1;
    return stored;
  });
  return { jobs, discovered, hiddenRemote: found.hiddenRemote };
}

const JOB_STATUSES = ['new', 'applied', 'phone_screen', 'onsite', 'offer', 'rejected', 'skipped'] as const;
type JobStatusInput = (typeof JOB_STATUSES)[number];

export async function listJobs(deps: Deps, input: { status?: JobStatusInput; company?: string; limit?: number }) {
  return deps.store.listJobs({
    ...(input.status ? { status: input.status } : {}),
    ...(input.company ? { company: input.company } : {}),
    ...(input.limit !== undefined ? { limit: input.limit } : {}),
  });
}

export async function setJobStatus(deps: Deps, input: { jobId: string; status: JobStatusInput; note?: string }) {
  return deps.store.setJobStatus(input.jobId, input.status, input.note);
}

export function registerJobTools(server: McpServer, deps: Deps): void {
  registerTool(server, deps, 'search_jobs', 'Search LinkedIn job postings by role and location. Results are ordered most recent first and fully-remote postings are hidden. Read-only on LinkedIn.', z.object({
    keywords: z.string(), location: z.string(), limit: z.number().int().min(1).max(100).optional(),
  }), searchJobs);
  registerTool(server, deps, 'list_jobs', 'List stored job records, newest first.', z.object({
    status: z.enum(JOB_STATUSES).optional(),
    company: z.string().optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }), listJobs);
  registerTool(server, deps, 'set_job_status', "Set a stored job record's status and optional note, including an interview-pipeline stage (phone_screen, onsite, offer, rejected). jobId is the internal job_... id from search_jobs or list_jobs, not LinkedIn's posting id.", z.object({
    jobId: z.string(), status: z.enum(JOB_STATUSES), note: z.string().optional(),
  }), setJobStatus);
}
