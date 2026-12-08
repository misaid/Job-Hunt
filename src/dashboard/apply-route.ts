import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { z } from 'zod';
import type { Config } from '../config.js';
import { AppError } from '../errors.js';
import { readApplyArtifact, resolveApplyArtifacts } from '../apply/artifacts.js';
import { isNarrativeField } from '../apply/classify.js';
import { buildDraftRequestPayload } from '../apply/drafts.js';
import type { ApplyApplication, ApplyDraftRequest, ApplyDraftStatus, ApplyProfile } from '../apply/types.js';
import { normalizeUrl, type Store } from '../store/repository.js';
import type { Job } from '../types.js';
import { applyProfileSchema, saveApplicationSchema, saveApplyApplicationInStore, upsertApplyProfileInStore } from '../tools/apply.js';

/**
 * The dashboard apply API (`/api/apply/*`), reached by the Chrome extension through the native-messaging
 * bridge. The server passes its helpers in, so this file never imports server.ts. Token and same-origin
 * checks have already run. Nothing here submits an application, and the Apply Profile schema is strict, so
 * EEO answers and other unlisted fields cannot be stored.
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
const MAX_TEXT_BYTES = 1024 * 1024;
const COVER_LETTER_EXCERPT = 800;
const DRAFT_STATUSES = ['queued', 'drafting', 'needs_review', 'failed', 'accepted', 'cancelled'] as const satisfies readonly ApplyDraftStatus[];
const CANCELLABLE: readonly ApplyDraftStatus[] = ['queued', 'drafting', 'needs_review'];

const EnqueueBody = z.object({
  applicationId: z.string().min(1).optional(),
  jobId: z.string().min(1).optional(),
  url: z.string(),
  company: z.string(),
  roleTitle: z.string(),
  fields: z.array(z.object({
    id: z.string().min(1).max(200),
    label: z.string().max(1000),
    type: z.string().max(100),
    required: z.boolean(),
    maxLength: z.number().int().min(1).max(100000).optional(),
  })).min(1).max(MAX_FIELDS),
});
const AcceptBody = z.object({ id: z.string().min(1), text: z.string().optional() });
const RejectBody = z.object({ id: z.string().min(1) });

/** What the panel sees of a draft request: no job description snippet and no profile or resume context. */
export interface ApplyDraftView {
  id: string; fieldId: string; fieldLabel: string; fieldType: string; maxLength?: number;
  status: ApplyDraftStatus; draft?: string; humanized?: boolean; needsReview?: boolean; error?: string; updatedAt: string;
}

function draftView(r: ApplyDraftRequest): ApplyDraftView {
  return {
    id: r.id, fieldId: r.fieldId, fieldLabel: r.fieldLabel, fieldType: r.fieldType,
    ...(r.maxLength !== undefined ? { maxLength: r.maxLength } : {}),
    status: r.status,
    ...(r.draft !== undefined ? { draft: r.draft } : {}),
    ...(r.humanized !== undefined ? { humanized: r.humanized } : {}),
    ...(r.needsReview !== undefined ? { needsReview: r.needsReview } : {}),
    ...(r.error !== undefined ? { error: r.error } : {}),
    updatedAt: r.updatedAt,
  };
}

function errorStatus(err: AppError): number {
  if (err.code === 'INVALID_INPUT') return 400;
  if (err.code === 'NOT_FOUND') return 404;
  return 500;
}

function badRequest(res: http.ServerResponse, json: ApplyRouteContext['json'], message: string): void {
  json(res, 400, { error: message, code: 'INVALID_INPUT' });
}

function findJob(store: Store, jobId: string | undefined, url: string | undefined): Job | null {
  const jobs = store.raw().jobs;
  if (jobId) {
    const byId = jobs.find((j) => j.id === jobId);
    if (byId) return byId;
  }
  const key = url ? normalizeUrl(url) : '';
  if (key === '') return null;
  const hits = jobs.filter((j) => normalizeUrl(j.url) === key);
  return hits.length === 1 ? (hits[0] as Job) : null;
}

function latestApplication(store: Store, jobId: string | undefined, url: string | undefined): ApplyApplication | null {
  const key = url ? normalizeUrl(url) : '';
  const rows = store.listApplyApplications();
  return rows.find((a) => (jobId !== undefined && a.jobId === jobId) || (key !== '' && normalizeUrl(a.url) === key)) ?? null;
}

function readCappedText(file: string): string | undefined {
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.size > MAX_TEXT_BYTES) return undefined;
    return fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}

function resumeBullets(jobsDir: string, dir: string | undefined): string[] {
  if (!dir) return [];
  const text = readCappedText(path.join(jobsDir, dir, 'resume.md'));
  if (text === undefined) return [];
  return text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('-') || l.startsWith('*')).slice(0, MAX_BULLETS);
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
        const company = q('company') ?? job?.company;
        const artifacts = resolveApplyArtifacts({
          jobsDir,
          ...(jobId !== undefined ? { jobId } : {}),
          ...(company !== undefined ? { company } : {}),
          ...(dir !== undefined ? { dirOverride: dir } : {}),
        });
        const application = latestApplication(store, job?.id ?? jobIdParam, urlParam ?? job?.url);
        json(res, 200, {
          profile: store.getApplyProfile(),
          artifacts,
          job: job ? { id: job.id, title: job.title, company: job.company, url: job.url, hasDescription: (job.description ?? '').trim() !== '' } : null,
          application,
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
        const artifacts = resolveApplyArtifacts({
          jobsDir,
          ...(jobId !== undefined ? { jobId } : {}),
          company: body.company || job?.company || '',
        });
        const matchedDir = artifacts.status === 'matched' ? artifacts.dir : undefined;
        const facts = profileFacts(store.getApplyProfile());
        const bullets = resumeBullets(jobsDir, matchedDir);
        const excerpt = artifacts.status === 'matched' ? (artifacts.coverLetterText ?? '').slice(0, COVER_LETTER_EXCERPT) : '';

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
        const request = store.getApplyDraftRequest(parsed.data.id);
        if (request.status !== 'needs_review') {
          json(res, 409, { error: `Draft ${request.id} is ${request.status}; only a draft awaiting review can be accepted.`, code: 'INVALID_INPUT' });
          return true;
        }
        const text = parsed.data.text !== undefined ? parsed.data.text.trim() : request.draft;
        if (!text) { badRequest(res, json, 'There is no draft text to accept.'); return true; }
        if (request.maxLength !== undefined && text.length > request.maxLength) {
          badRequest(res, json, `Text is ${text.length} characters, over the ${request.maxLength} character limit.`);
          return true;
        }
        json(res, 200, draftView(store.resolveApplyDraftRequest(request.id, { status: 'accepted', draft: text, needsReview: false })));
        return true;
      }

      case 'drafts/reject': {
        if (!need('POST')) return true;
        const parsed = RejectBody.safeParse(await readJsonBody(req));
        if (!parsed.success) { badRequest(res, json, 'id is required'); return true; }
        const request = store.getApplyDraftRequest(parsed.data.id);
        if (!CANCELLABLE.includes(request.status)) {
          json(res, 409, { error: `Draft ${request.id} is ${request.status} and can no longer be cancelled.`, code: 'INVALID_INPUT' });
          return true;
        }
        json(res, 200, draftView(store.resolveApplyDraftRequest(request.id, { status: 'cancelled' })));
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
