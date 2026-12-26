import type http from 'node:http';
import path from 'node:path';
import { z } from 'zod';
import type { Config } from '../config.js';
import { AppError } from '../errors.js';
import { readApplyArtifact, readResumeBullets, readResumeData, resolveApplyArtifacts } from '../apply/artifacts.js';
import { isNarrativeField } from '../apply/classify.js';
import { buildDraftRequestPayload } from '../apply/drafts.js';
import type { ApplyApplication, ApplyDraftRequest, ApplyDraftStatus, ApplyProfile } from '../apply/types.js';
import { normalizeUrl, type Store } from '../store/repository.js';
import type { Job } from '../types.js';
import {
  applyProfileSchema, MAX_LABEL, MAX_PAGE_TEXT, MAX_URL, saveApplicationSchema, saveApplyApplicationInStore, upsertApplyProfileInStore,
} from '../tools/apply.js';

/**
 * The dashboard apply API (`/api/apply/*`), reached by the Chrome extension through the native-messaging
 * bridge. The server passes its helpers in, so this file never imports server.ts. Token and same-origin
 * checks have already run. Nothing here submits an application, and the Apply Profile schema is strict, so
 * government ids, secrets and other unlisted fields cannot be stored.
 */
export interface ApplyRouteContext {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  store: Store;
  config: Config;
  json: (res: http.ServerResponse, status: number, body: unknown) => void;
  readJsonBody: (req: http.IncomingMessage) => Promise<unknown>;
  now: () => Date;
}

const MAX_FIELDS = 20;
const MAX_LIST = 100;
const MAX_BULLETS = 8;
const MAX_FACTS = 12;
const COVER_LETTER_EXCERPT = 800;
const DRAFT_STATUSES = ['queued', 'drafting', 'needs_review', 'failed', 'accepted', 'cancelled'] as const satisfies readonly ApplyDraftStatus[];
const CANCELLABLE: readonly ApplyDraftStatus[] = ['queued', 'drafting', 'needs_review'];

const EnqueueBody = z.object({
  applicationId: z.string().min(1).optional(),
  jobId: z.string().min(1).optional(),
  url: z.string().max(MAX_URL),
  company: z.string().max(MAX_PAGE_TEXT),
  roleTitle: z.string().max(MAX_PAGE_TEXT),
  /** The folder the user confirmed in the panel; the only way a non-exact match feeds draft context. */
  dir: z.string().optional(),
  fields: z.array(z.object({
    id: z.string().min(1).max(200),
    // Labels are page text and reach a drafting model: keep them short.
    label: z.string().max(MAX_LABEL),
    type: z.string().max(100),
    required: z.boolean(),
    maxLength: z.number().int().min(1).max(100000).optional(),
  })).min(1).max(MAX_FIELDS),
});
const QueueDoneBody = z.object({
  /** The page the user was on; matched to a queued job by posting url. */
  url: z.string().max(MAX_URL).optional(),
  jobId: z.string().min(1).optional(),
}).refine((b) => b.url !== undefined || b.jobId !== undefined, { message: 'url or jobId is required' });
const AcceptBody = z.object({ id: z.string().min(1), text: z.string().optional() });
const RejectBody = z.object({ id: z.string().min(1) });

/** What the panel sees of a queued job: enough to show and open it, no description. */
export interface ApplyQueueItemView { jobId: string; company: string; title: string; location: string; applyUrl: string }

function queueItemView(job: Job): ApplyQueueItemView {
  return { jobId: job.id, company: job.company, title: job.title, location: job.location, applyUrl: job.applyUrl ?? job.url };
}

function queuedJobFor(store: Store, jobId: string | undefined, url: string | undefined): Job | null {
  const queue = store.listApplyQueue();
  if (jobId !== undefined) return queue.find((j) => j.id === jobId) ?? null;
  const key = url ? postingKey(url) : '';
  if (key === '') return null;
  return queue.find((j) => postingKey(j.applyUrl ?? j.url) === key || postingKey(j.url) === key) ?? null;
}

/** What the panel sees of a draft request: no job description snippet and no profile or resume context. */
export interface ApplyDraftView {
  id: string; fieldId: string; fieldLabel: string; fieldType: string; maxLength?: number;
  status: ApplyDraftStatus; draft?: string; humanized?: boolean; needsReview?: boolean; edited?: boolean; error?: string; updatedAt: string;
}

function draftView(r: ApplyDraftRequest): ApplyDraftView {
  return {
    id: r.id, fieldId: r.fieldId, fieldLabel: r.fieldLabel, fieldType: r.fieldType,
    ...(r.maxLength !== undefined ? { maxLength: r.maxLength } : {}),
    status: r.status,
    ...(r.draft !== undefined ? { draft: r.draft } : {}),
    ...(r.humanized !== undefined ? { humanized: r.humanized } : {}),
    ...(r.needsReview !== undefined ? { needsReview: r.needsReview } : {}),
    ...(r.edited !== undefined ? { edited: r.edited } : {}),
    ...(r.error !== undefined ? { error: r.error } : {}),
    updatedAt: r.updatedAt,
  };
}

function errorStatus(err: AppError): number {
  // A status check made inside the write refused a request someone else already settled.
  if (err.code === 'INVALID_INPUT' && err.details.conflict === true) return 409;
  if (err.code === 'INVALID_INPUT') return 400;
  if (err.code === 'NOT_FOUND') return 404;
  return 500;
}

function badRequest(res: http.ServerResponse, json: ApplyRouteContext['json'], message: string): void {
  json(res, 400, { error: message, code: 'INVALID_INPUT' });
}

/** The posting page and its apply form are one job: Lever, Workday and others add /apply (or /apply/applyManually) to the same URL. */
function postingKey(raw: string): string {
  // Greenhouse serves the same board from boards.greenhouse.io and job-boards.greenhouse.io, and redirects between them.
  return normalizeUrl(raw)
    .replace(/^job-boards\./i, 'boards.')
    .replace(/\/(apply|application)(\/[^?]*)?(?=\?|$)/i, '');
}

function findJob(store: Store, jobId: string | undefined, url: string | undefined): Job | null {
  const jobs = store.raw().jobs;
  if (jobId) {
    const byId = jobs.find((j) => j.id === jobId);
    if (byId) return byId;
  }
  const key = url ? postingKey(url) : '';
  if (key === '') return null;
  const hits = jobs.filter((j) => postingKey(j.url) === key || (j.applyUrl !== undefined && postingKey(j.applyUrl) === key));
  if (hits.length === 0) {
    // A saved application ties an ATS page (often not the url the job was found at) to its job.
    const linked = new Set(store.listApplyApplications().filter((a) => a.jobId !== undefined && postingKey(a.url) === key).map((a) => a.jobId));
    const viaApplication = jobs.filter((j) => linked.has(j.id));
    return viaApplication.length === 1 ? (viaApplication[0] as Job) : null;
  }
  return hits.length === 1 ? (hits[0] as Job) : null;
}

function latestApplication(store: Store, jobId: string | undefined, url: string | undefined): ApplyApplication | null {
  const key = url ? normalizeUrl(url) : '';
  const rows = store.listApplyApplications();
  return rows.find((a) => (jobId !== undefined && a.jobId === jobId) || (key !== '' && normalizeUrl(a.url) === key)) ?? null;
}

/** Short "Label: value" facts from the few profile fields that help an answer; no name, contact or id fields. */
function profileFacts(profile: ApplyProfile | null): string[] {
  if (!profile) return [];
  const rows: Array<[string, string | undefined]> = [
    ['Years of experience', profile.yoe], ['Degree', profile.degree], ['City', profile.city], ['Country', profile.country],
    ['Work mode', profile.workMode], ['Availability', profile.availability],
  ];
  return rows.filter(([, v]) => typeof v === 'string' && v.trim() !== '').map(([k, v]) => `${k}: ${(v as string).trim()}`).slice(0, MAX_FACTS);
}

export async function handleApplyRoute(ctx: ApplyRouteContext): Promise<boolean> {
  const { req, res, url, store, config, json, readJsonBody } = ctx;
  if (!url.pathname.startsWith('/api/apply/')) return false;
  const route = url.pathname.slice('/api/apply/'.length).replace(/\/+$/, '');
  const method = req.method ?? 'GET';
  const jobsDir = path.join(config.jobhuntDir, 'jobs');
  const q = (name: string): string | undefined => {
    const v = url.searchParams.get(name);
    return v === null || v.trim() === '' ? undefined : v;
  };
  const need = (allowed: 'GET' | 'POST'): boolean => {
    if (method === allowed) return true;
    json(res, 405, { error: `use ${allowed}` });
    return false;
  };

  try {
    switch (route) {
      case 'context': {
        if (!need('GET')) return true;
        const jobIdParam = q('jobId');
        const urlParam = q('url');
        const job = findJob(store, jobIdParam, urlParam);
        const jobId = job?.id ?? jobIdParam;
        const dir = q('dir');
        // A matched job names its company; the page's guess is only a fallback when no job matched.
        const company = job ? job.company : q('company');
        const artifacts = resolveApplyArtifacts({
          jobsDir,
          ...(jobId !== undefined ? { jobId } : {}),
          ...(company !== undefined ? { company } : {}),
          ...(dir !== undefined ? { dirOverride: dir } : {}),
          ...(store.getApplyProfile()?.fullName ? { fullName: store.getApplyProfile()?.fullName } : {}),
        });
        const application = latestApplication(store, job?.id ?? jobIdParam, urlParam ?? job?.url);
        json(res, 200, {
          profile: store.getApplyProfile(),
          artifacts,
          job: job ? { id: job.id, title: job.title, company: job.company, url: job.url, hasDescription: (job.description ?? '').trim() !== '' } : null,
          application,
          // Work, education and skills come only from a folder tied to this job or confirmed by the user.
          resumeData: artifacts.status === 'matched' && artifacts.confidence === 'exact' && artifacts.dir !== undefined
            ? readResumeData(jobsDir, artifacts.dir, artifacts.resumeFile)
            : null,
        });
        return true;
      }

      case 'queue': {
        // `current` is the queued job this page belongs to, if any.
        if (!need('GET')) return true;
        const queue = store.listApplyQueue();
        const current = queuedJobFor(store, undefined, q('url'));
        const rest = queue.filter((j) => j.id !== current?.id);
        json(res, 200, {
          count: queue.length,
          current: current ? queueItemView(current) : null,
          next: rest[0] ? queueItemView(rest[0]) : null,
          items: rest.slice(0, 20).map(queueItemView),
        });
        return true;
      }

      case 'queue/done': {
        // This never marks anything submitted; record_submission does that in Claude Code.
        if (!need('POST')) return true;
        const parsed = QueueDoneBody.safeParse(await readJsonBody(req));
        if (!parsed.success) { badRequest(res, json, `Invalid queue request: ${parsed.error.issues.map((i) => i.message).join('; ')}`); return true; }
        const hit = queuedJobFor(store, parsed.data.jobId, parsed.data.url);
        const removed = hit ? store.dequeueApply(hit.id).removed : false;
        const next = store.listApplyQueue()[0];
        json(res, 200, {
          removed,
          job: hit ? queueItemView(hit) : null,
          count: store.listApplyQueue().length,
          next: next ? queueItemView(next) : null,
        });
        return true;
      }

      case 'application': {
        if (!need('POST')) return true;
        const parsed = saveApplicationSchema.safeParse(await readJsonBody(req));
        if (!parsed.success) { badRequest(res, json, `Invalid application: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'body'} ${i.message}`).join('; ')}`); return true; }
        json(res, 200, saveApplyApplicationInStore(store, parsed.data));
        return true;
      }

      case 'drafts/enqueue': {
        if (!need('POST')) return true;
        const parsed = EnqueueBody.safeParse(await readJsonBody(req));
        if (!parsed.success) { badRequest(res, json, `Invalid draft request: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'body'} ${i.message}`).join('; ')}`); return true; }
        const body = parsed.data;
        const application = body.applicationId !== undefined ? store.getApplyApplication(body.applicationId) : null;
        const job = findJob(store, body.jobId ?? application?.jobId, body.url);
        const jobId = job?.id ?? application?.jobId;
        const confirmedDir = body.dir;
        const artifacts = resolveApplyArtifacts({
          jobsDir,
          ...(jobId !== undefined ? { jobId } : {}),
          company: job ? job.company : body.company,
          ...(confirmedDir !== undefined ? { dirOverride: confirmedDir } : {}),
          ...(store.getApplyProfile()?.fullName ? { fullName: store.getApplyProfile()?.fullName } : {}),
        });
        // Resume and cover letter text feed a draft only from a folder tied to this job or confirmed by the user.
        const trusted = artifacts.status === 'matched' && (artifacts.confidence === 'exact' || confirmedDir !== undefined);
        const matchedDir = trusted ? artifacts.dir : undefined;
        const facts = profileFacts(store.getApplyProfile());
        const bullets = matchedDir ? readResumeBullets(jobsDir, matchedDir, artifacts.resumeFile, MAX_BULLETS) : [];
        const excerpt = trusted ? (artifacts.coverLetterText ?? '').slice(0, COVER_LETTER_EXCERPT) : '';

        // Hard gate: a written answer drafted without the posting text is guesswork, so nothing is queued.
        if (job === null) {
          json(res, 409, {
            error: 'No saved job matches this page, so no written answers were queued.',
            code: 'JOB_NOT_FOUND',
            hint: 'In Claude Code, save this posting (save_discovered_job, then save_job_description), then rescan this page.',
          });
          return true;
        }
        if ((job.description ?? '').trim() === '') {
          json(res, 409, {
            error: 'No job description saved for this job, so no written answers were queued.',
            code: 'JOB_DESCRIPTION_MISSING',
            hint: 'In Claude Code, save the posting first (save_job_description), then rescan this page.',
            ...(jobId !== undefined ? { jobId } : {}),
          });
          return true;
        }

        const queued: ApplyDraftRequest[] = [];
        const skipped: Array<{ id: string; reason: string }> = [];
        for (const field of body.fields) {
          if (!isNarrativeField({ label: field.label, type: field.type, ...(field.maxLength !== undefined ? { maxLength: field.maxLength } : {}) })) {
            skipped.push({ id: field.id, reason: 'not a narrative field' });
            continue;
          }
          queued.push(store.enqueueApplyDraftRequest(buildDraftRequestPayload({
            field: { id: field.id, label: field.label, type: field.type, required: field.required, ...(field.maxLength !== undefined ? { maxLength: field.maxLength } : {}) },
            job: { title: job?.title ?? body.roleTitle, company: job?.company ?? body.company, url: body.url, jd: job?.description ?? '' },
            profileFacts: facts,
            resumeBullets: bullets,
            ...(excerpt ? { coverLetterExcerpt: excerpt } : {}),
            ...(jobId !== undefined ? { jobId } : {}),
            ...(body.applicationId !== undefined ? { applicationId: body.applicationId } : {}),
          })));
        }
        json(res, 200, { queued, skipped });
        return true;
      }

      case 'drafts': {
        if (!need('GET')) return true;
        const status = q('status');
        if (status !== undefined && !(DRAFT_STATUSES as readonly string[]).includes(status)) {
          badRequest(res, json, `status must be one of ${DRAFT_STATUSES.join(', ')}`);
          return true;
        }
        const applicationId = q('applicationId');
        const rows = store.listApplyDraftRequests({
          ...(status !== undefined ? { status: status as ApplyDraftStatus } : {}),
          ...(applicationId !== undefined ? { applicationId } : {}),
          limit: MAX_LIST,
        });
        json(res, 200, rows.map(draftView));
        return true;
      }

      case 'drafts/accept': {
        if (!need('POST')) return true;
        const parsed = AcceptBody.safeParse(await readJsonBody(req));
        if (!parsed.success) { badRequest(res, json, 'id is required and text, when given, must be a string'); return true; }
        const given = parsed.data.text !== undefined ? parsed.data.text.trim() : undefined;
        // Status, text and limit are all checked against the row inside the write, so a concurrent change is refused.
        const accepted = store.resolveApplyDraftRequestIf(parsed.data.id, ['needs_review'], (row) => {
          const text = given ?? row.draft;
          if (!text) throw new AppError('INVALID_INPUT', 'There is no draft text to accept.', 'Write or keep an answer, then accept it.');
          if (row.maxLength !== undefined && text.length > row.maxLength) {
            throw new AppError('INVALID_INPUT', `Text is ${text.length} characters, over the ${row.maxLength} character limit.`, 'Shorten the answer, then accept it.');
          }
          // The humanizer passed the drafted text, not the user's rewrite: say so instead of claiming it.
          const edited = text !== (row.draft ?? '').trim();
          return { status: 'accepted', draft: text, needsReview: false, ...(edited ? { humanized: false, edited: true } : {}) };
        }, (row) => ({
          message: `Draft ${row.id} is ${row.status}; only a draft awaiting review can be accepted.`,
          remedy: 'Refresh drafts in the panel.',
        }));
        json(res, 200, draftView(accepted));
        return true;
      }

      case 'drafts/reject': {
        if (!need('POST')) return true;
        const parsed = RejectBody.safeParse(await readJsonBody(req));
        if (!parsed.success) { badRequest(res, json, 'id is required'); return true; }
        const cancelled = store.resolveApplyDraftRequestIf(parsed.data.id, CANCELLABLE, { status: 'cancelled' }, (row) => ({
          message: `Draft ${row.id} is ${row.status} and can no longer be cancelled.`,
          remedy: 'Refresh drafts in the panel.',
        }));
        json(res, 200, draftView(cancelled));
        return true;
      }

      case 'artifact': {
        if (!need('GET')) return true;
        const dir = q('dir');
        const file = q('file');
        if (dir === undefined || file === undefined) { badRequest(res, json, 'dir and file are required'); return true; }
        const artifact = readApplyArtifact(jobsDir, dir, file);
        json(res, 200, { fileName: artifact.fileName, mime: artifact.mime, base64: artifact.bytes.toString('base64'), bytes: artifact.bytes.length });
        return true;
      }

      case 'profile': {
        if (!need('POST')) return true;
        const parsed = applyProfileSchema.safeParse(await readJsonBody(req));
        if (!parsed.success) { badRequest(res, json, `Unsupported apply profile field: ${parsed.error.issues.map((i) => i.message).join('; ')}`); return true; }
        json(res, 200, upsertApplyProfileInStore(store, parsed.data));
        return true;
      }

      default:
        json(res, 404, { error: 'unknown apply route' });
        return true;
    }
  } catch (err) {
    if (err instanceof AppError) {
      json(res, errorStatus(err), { error: err.message, code: err.code, remedy: err.remedy });
      return true;
    }
    throw err;
  }
}
