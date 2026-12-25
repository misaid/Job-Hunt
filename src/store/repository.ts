import { randomUUID } from 'node:crypto';
import { AppError } from '../errors.js';
import { isDatedContact } from '../domain/contact.js';
import { countsTowardPacing } from '../domain/pacing.js';
import type { SyncMerge } from '../domain/conversation.js';
import { applySettingsPatch } from '../domain/settings.js';
import { nextVariantCode } from '../domain/variants.js';
import type { StateStore, StateDoc } from './state.js';
import type {
  ApplyApplication, ApplyDraftRequest, ApplyDraftStatus, ApplyProfile,
} from '../apply/types.js';
import * as tasks from './tasks.js';

export type ApplyDraftPatch = Partial<Omit<ApplyDraftRequest, 'id' | 'createdAt' | 'updatedAt'>>;
import type {
  DraftContextSnapshot, Notification, ScheduledTask, TaskRun,
  ReplySentiment,
  Approval,
  ApprovalPayload,
  Campaign,
  CampaignStatus,
  CandidateProfile,
  Degree,
  Interaction,
  InteractionType,
  Job,
  JobStatus,
  MediaKind,
  MediaRecord,
  MediaSource,
  Person,
  RawPerson,
  RawProfile,
  Relationship,
  ScoreBreakdown,
  Settings,
  Target,
  TargetStatus,
  Variant,
  VariantStage,
  RawJob,
  WorkplaceType,
  DiscoverySource,
  EmploymentContext, RecentPostContext,
} from '../types.js';

/** Lowercase, strip punctuation, collapse spaces: the shape two sources' spellings of a name agree on. */
function normalizeKey(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

/** Query params that identify who linked to a posting, not which posting it is. */
const TRACKING_PARAM = /^(utm_.*|from|vjk|tk|fbclid|gclid|ref|refid|source|src|trk|trackingid|mc_.*)$/i;

/**
 * Host without www, path without trailing slash, and the query kept minus tracking params and
 * sorted, so one posting's link variants compare equal while ?jk=a and ?jk=b stay different.
 */
export function normalizeUrl(raw: string): string {
  const text = raw.trim();
  if (!text) return '';
  let parsed: URL;
  try {
    parsed = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return text.toLowerCase();
  }
  const query = [...parsed.searchParams]
    .filter(([key]) => !TRACKING_PARAM.test(key))
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join('&');
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  return `${host}${parsed.pathname.replace(/\/+$/, '')}${query ? `?${query}` : ''}`;
}

function cityKey(location: string): string {
  return normalizeKey(location.split(',')[0] ?? '');
}

/**
 * Finds the stored job a posting already is: same normalized url, else same normalized company and
 * title with a compatible city. A blank city on either side is compatible with anything, but a blank
 * probe that fits jobs in several different cities matches none rather than guess.
 */
function findSameJob(
  jobs: Job[],
  probe: { company: string; title: string; location: string; url: string },
  accept: (job: Job) => boolean = () => true,
): Job | undefined {
  const pool = jobs.filter(accept);
  const urlKey = normalizeUrl(probe.url);
  if (urlKey !== '') {
    const byUrl = pool.find((job) => normalizeUrl(job.url) === urlKey);
    if (byUrl) return byUrl;
  }
  const companyKey = normalizeKey(probe.company);
  const titleKey = normalizeKey(probe.title);
  const sameRole = pool.filter((job) => normalizeKey(job.company) === companyKey && normalizeKey(job.title) === titleKey);
  const city = cityKey(probe.location);
  if (city !== '') {
    return sameRole.find((job) => cityKey(job.location) === city) ?? sameRole.find((job) => cityKey(job.location) === '');
  }
  const cities = new Set(sameRole.map((job) => cityKey(job.location)).filter((key) => key !== ''));
  return cities.size > 1 ? undefined : sameRole[0];
}

export interface CreateCampaignInput {
  company: string;
  roleTitle: string;
  jobDescription: string;
  companyUrl?: string;
  jobUrl?: string;
  appliedAt?: string;
  companyId?: string;
}

export interface UpdateCampaignPatch {
  company?: string;
  roleTitle?: string;
  jobDescription?: string;
  jobUrl?: string;
  /** `null` or a blank string clears the saved value so the next search resolves it again. */
  companyUrl?: string | null;
  companyId?: string | null;
  status?: CampaignStatus;
  appliedAt?: string;
}

export interface StoreDeps {
  stateFile: StateStore;
  now: () => Date;
}

export interface AppendInteractionInput {
  type: InteractionType;
  campaignId?: string;
  personId?: string;
  variant?: string;
  text?: string;
  approvalId?: string;
  outcome?: 'ok' | 'error';
  error?: string;
  sentiment?: 'positive' | 'neutral' | 'negative';
  stage?: 'follow_up';
  dateLabel?: string;
  threadKey?: string;
  until?: string;
  at?: Date;
}

export interface ListInteractionsFilter {
  campaignId?: string;
  personId?: string;
  type?: InteractionType | InteractionType[];
}

export interface ListTargetsFilter {
  campaignId?: string;
  status?: TargetStatus | TargetStatus[];
  minScore?: number;
  limit?: number;
}

export interface ListJobsFilter {
  status?: JobStatus | JobStatus[];
  /** Case-insensitive substring of the company name. */
  company?: string;
  /** Case-insensitive substring of the title, company or location. */
  query?: string;
  workplaceType?: WorkplaceType;
  /** ISO instants. Posting date is `postedAt`, or `firstSeenAt` when LinkedIn gave no readable age. Inclusive. */
  postedAfter?: string;
  postedBefore?: string;
  /** ISO instants on `firstSeenAt`, when the job was first stored. Inclusive. */
  addedAfter?: string;
  addedBefore?: string;
  offset?: number;
  limit?: number;
}

export interface SaveVariantInput {
  id?: string;
  name: string;
  stage: VariantStage;
  template: string;
}

export interface CreateApprovalInput {
  kind: 'invite' | 'message';
  payload: ApprovalPayload;
  preview: string;
}

export interface TargetRow {
  target: Target;
  person: Person;
}

/** A canceled approval this old has nothing left to say. Drafts never expire, so only canceled ones are dropped. */
const APPROVAL_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Drop approvals that were never used and are long dead, so the list (and the state file) do not grow
 * with every draft forever. Used approvals stay: they are the audit trail for what was sent.
 */
function pruneApprovals(doc: StateDoc, now: Date): void {
  const cutoff = now.getTime() - APPROVAL_RETENTION_MS;
  doc.approvals = doc.approvals.filter((approval) => {
    if (approval.canceledAt === undefined) return true;
    const deadAt = Date.parse(approval.canceledAt);
    return Number.isNaN(deadAt) || deadAt > cutoff;
  });
}
/** Cap on a job's stage history (see setJobStatus). */
const MAX_JOB_HISTORY = 200;

/** Posting text is stored as given, trimmed, and bounded to what an import accepts. */
const MAX_JOB_DESCRIPTION = 50_000;
function clampDescription(value: string | undefined): string {
  return (value ?? '').trim().slice(0, MAX_JOB_DESCRIPTION);
}

export class Store {
  private readonly stateFile: StateStore;
  private readonly clock: () => Date;

  /**
   * Whether this store keeps a conversation sync (`applyConversationSync`). Always true here; a scheduled routine's guarded store answers false
   * from the same list of refused methods, so a caller can skip work whose only purpose is a sync that would be refused.
   */
  get canSyncThread(): boolean {
    return true;
  }

  constructor(deps: StoreDeps) {
    this.stateFile = deps.stateFile;
    this.clock = deps.now;
  }

  raw(): StateDoc {
    return this.stateFile.doc();
  }

  /**
   * Low-level locked mutation. Public for domain helpers that need to validate
   * and write in one critical section (see `consumeApproval`).
   */
  update<T>(fn: (doc: StateDoc) => T): T {
    return this.stateFile.update(fn);
  }

  /**
   * Replace every collection with a validated document. Used by import_data.
   * The current file is copied first so an import can always be undone.
   */
  replaceAll(next: StateDoc): StateDoc {
    this.stateFile.backup(`bak-${this.clock().toISOString().replace(/[:.]/g, '-')}`);
    return this.update((doc) => {
      doc.version = next.version;
      doc.profile = next.profile;
      doc.campaigns = next.campaigns;
      doc.jobs = next.jobs;
      doc.people = next.people;
      doc.targets = next.targets;
      doc.interactions = next.interactions;
      doc.approvals = next.approvals;
      doc.variants = next.variants;
      doc.media = next.media;
      doc.scheduledTasks = next.scheduledTasks;
      doc.taskRuns = next.taskRuns;
      doc.notifications = next.notifications;
      doc.draftContexts = next.draftContexts;
      doc.applyProfiles = next.applyProfiles;
      doc.applyApplications = next.applyApplications;
      doc.applyDraftRequests = next.applyDraftRequests;
      doc.settings = next.settings;
      return doc;
    });
  }

  getApplyProfile(): ApplyProfile | null {
    return this.raw().applyProfiles.find((p) => p.id === 'default') ?? null;
  }

  upsertApplyProfile(patch: Partial<Omit<ApplyProfile, 'id' | 'updatedAt'>>): ApplyProfile {
    return this.update((doc) => {
      const current = doc.applyProfiles.find((p) => p.id === 'default');
      const next: ApplyProfile = { ...current, ...patch, id: 'default', updatedAt: this.clock().toISOString() };
      doc.applyProfiles = [next, ...doc.applyProfiles.filter((p) => p.id !== 'default')];
      return next;
    });
  }

  createApplyApplication(
    input: Pick<ApplyApplication, 'company' | 'roleTitle' | 'url'>
      & Partial<Pick<ApplyApplication, 'jobId' | 'status' | 'resumePath' | 'coverLetterPath' | 'answers' | 'knockoutWarnings'>>,
  ): ApplyApplication {
    return this.update((doc) => {
      const at = this.clock().toISOString();
      const app: ApplyApplication = {
        ...input,
        id: `app_${randomUUID()}`,
        status: input.status ?? 'drafting',
        answers: input.answers ?? [],
        knockoutWarnings: input.knockoutWarnings ?? [],
        createdAt: at,
        updatedAt: at,
      };
      doc.applyApplications.push(app);
      return app;
    });
  }

  updateApplyApplication(id: string, patch: Partial<Omit<ApplyApplication, 'id' | 'createdAt' | 'updatedAt'>>): ApplyApplication {
    return this.update((doc) => {
      const app = doc.applyApplications.find((a) => a.id === id);
      if (!app) throw new AppError('NOT_FOUND', `No apply application with id ${id}`, 'Call list_apply_applications for valid ids.');
      Object.assign(app, patch, { id: app.id, createdAt: app.createdAt, updatedAt: this.clock().toISOString() });
      return app;
    });
  }

  getApplyApplication(id: string): ApplyApplication {
    const found = this.raw().applyApplications.find((a) => a.id === id);
    if (!found) throw new AppError('NOT_FOUND', `No apply application with id ${id}`, 'Call list_apply_applications for valid ids.');
    return found;
  }

  /** Newest first. */
  listApplyApplications(filter: { status?: ApplyApplication['status']; jobId?: string; limit?: number } = {}): ApplyApplication[] {
    const rows = this.raw().applyApplications
      .filter((a) => (filter.status === undefined || a.status === filter.status)
        && (filter.jobId === undefined || a.jobId === filter.jobId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return filter.limit === undefined ? rows : rows.slice(0, filter.limit);
  }

  /**
   * Queue a narrative field for drafting. A request for the same field of the same application (or, with no
   * application, the same posting url) that is still queued, drafting or waiting for review is returned instead
   * of queuing a second one. Accepted, failed and cancelled requests do not block a fresh one.
   */
  enqueueApplyDraftRequest(
    input: Omit<ApplyDraftRequest, 'id' | 'status' | 'createdAt' | 'updatedAt' | 'draft' | 'humanized' | 'needsReview' | 'error'>,
  ): ApplyDraftRequest {
    return this.update((doc) => {
      const live: ApplyDraftStatus[] = ['queued', 'drafting', 'needs_review'];
      const existing = doc.applyDraftRequests.find((r) => live.includes(r.status)
        && r.fieldId === input.fieldId
        && (input.applicationId !== undefined
          ? r.applicationId === input.applicationId
          : r.applicationId === undefined && r.job.url === input.job.url));
      if (existing) return existing;
      const at = this.clock().toISOString();
      const req: ApplyDraftRequest = { ...input, id: `drf_${randomUUID()}`, status: 'queued', createdAt: at, updatedAt: at };
      doc.applyDraftRequests.push(req);
      return req;
    });
  }

  /** Oldest first, so the worker drafts in the order fields were queued. */
  listApplyDraftRequests(filter: { status?: ApplyDraftStatus; applicationId?: string; limit?: number } = {}): ApplyDraftRequest[] {
    const rows = this.raw().applyDraftRequests
      .filter((r) => (filter.status === undefined || r.status === filter.status)
        && (filter.applicationId === undefined || r.applicationId === filter.applicationId))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return filter.limit === undefined ? rows : rows.slice(0, filter.limit);
  }

  getApplyDraftRequest(id: string): ApplyDraftRequest {
    const found = this.raw().applyDraftRequests.find((r) => r.id === id);
    if (!found) throw new AppError('NOT_FOUND', `No apply draft request with id ${id}`, 'Call list_apply_draft_requests for valid ids.');
    return found;
  }

  /**
   * Check the status and apply the patch in one critical section, so a request settled by someone else
   * between a read and this write is refused instead of overwritten. A refusal is INVALID_INPUT with
   * `details.conflict: true` and leaves the document unchanged. `patch` may be a function of the current
   * row; it can throw to refuse, also leaving the document unchanged.
   */
  resolveApplyDraftRequestIf(
    id: string,
    allowed: readonly ApplyDraftStatus[],
    patch: ApplyDraftPatch | ((row: ApplyDraftRequest) => ApplyDraftPatch),
    refusal?: (row: ApplyDraftRequest) => { message: string; remedy: string },
  ): ApplyDraftRequest {
    return this.update((doc) => {
      const row = doc.applyDraftRequests.find((r) => r.id === id);
      if (!row) throw new AppError('NOT_FOUND', `No apply draft request with id ${id}`, 'Call list_apply_draft_requests for valid ids.');
      if (!allowed.includes(row.status)) {
        const r = refusal?.(row) ?? {
          message: `Draft request ${row.id} is ${row.status}.`,
          remedy: `Only ${allowed.join(', ')} requests can be changed.`,
        };
        throw new AppError('INVALID_INPUT', r.message, r.remedy, { status: row.status, conflict: true });
      }
      const next = typeof patch === 'function' ? patch({ ...row }) : patch;
      Object.assign(row, next, { id: row.id, createdAt: row.createdAt, updatedAt: this.clock().toISOString() });
      return row;
    });
  }

  // Scheduled tasks, runs, notifications and draft context (logic in tasks.ts).
  createTask(input: tasks.CreateTaskInput): ScheduledTask {
    return this.update((doc) => tasks.createTask(doc, input, this.clock()));
  }

  listTasks(): ScheduledTask[] {
    return this.stateFile.doc().scheduledTasks;
  }

  updateTask(id: string, patch: tasks.UpdateTaskPatch): ScheduledTask {
    return this.update((doc) => tasks.updateTask(doc, id, patch, this.clock()));
  }

  /** Disable a task. Its runs and notifications stay as history. */
  cancelTask(id: string): ScheduledTask {
    return this.update((doc) => tasks.updateTask(doc, id, { enabled: false }, this.clock()));
  }

  /** Remove a task and its runs for good. Use cancelTask to keep the history. */
  deleteTask(id: string): ScheduledTask {
    return this.update((doc) => tasks.deleteTask(doc, id));
  }

  startRun(input: tasks.StartRunInput): TaskRun {
    return this.update((doc) => tasks.startRun(doc, input, this.clock()));
  }

  finishRun(id: string, input: tasks.FinishRunInput): TaskRun {
    return this.update((doc) => tasks.finishRun(doc, id, input, this.clock()));
  }

  resumeRun(id: string): TaskRun {
    return this.update((doc) => tasks.resumeRun(doc, id, this.clock()));
  }

  addNotification(input: tasks.AddNotificationInput): Notification {
    return this.update((doc) => tasks.addNotification(doc, input, this.clock()));
  }

  listNotifications(opts: { unreadOnly?: boolean } = {}): Notification[] {
    const all = this.stateFile.doc().notifications;
    return opts.unreadOnly ? all.filter((n) => !n.readAt && !n.dismissedAt) : all;
  }

  markNotification(id: string, as: 'read' | 'dismissed'): Notification {
    return this.update((doc) => tasks.markNotification(doc, id, as, this.clock()));
  }

  saveContextSnapshot(input: tasks.SaveContextSnapshotInput): DraftContextSnapshot {
    return this.update((doc) => tasks.saveContextSnapshot(doc, input, this.clock()));
  }

  createApproval(input: CreateApprovalInput): Approval {
    const created = this.clock();
    const approval: Approval = {
      id: `apr_${randomUUID()}`,
      kind: input.kind,
      payload: input.payload,
      preview: input.preview,
      createdAt: created.toISOString(),
    };
    return this.update((doc) => {
      pruneApprovals(doc, created);
      doc.approvals.push(approval);
      return approval;
    });
  }

  getApproval(id: string): Approval {
    const found = this.raw().approvals.find((a) => a.id === id);
    if (!found) throw new AppError('NOT_FOUND', `No approval with id ${id}`, 'Call prepare_* again to get a fresh approval id.');
    return found;
  }

  listApprovals(): Approval[] {
    return [...this.raw().approvals];
  }

  cancelApproval(id: string): Approval {
    return this.update(() => {
      const approval = this.getApproval(id);
      if (approval.usedAt) {
        throw new AppError('APPROVAL_USED', `Approval ${approval.id} was already used at ${approval.usedAt}.`, 'Nothing was sent again. Prepare a new approval if you intend another action.', { approvalId: approval.id });
      }
      if (!approval.canceledAt) approval.canceledAt = this.clock().toISOString();
      return approval;
    });
  }

  /** Record how a started send ended. Idempotent: the first outcome wins. */
  settleApproval(id: string, as: NonNullable<Approval['settledAs']>): Approval {
    return this.update(() => {
      const approval = this.getApproval(id);
      if (approval.settledAt === undefined) {
        approval.settledAt = this.clock().toISOString();
        approval.settledAs = as;
      }
      return approval;
    });
  }

  /**
   * Repair an unconfirmed message send in place once the inbox (or a conversation sync, `source`) proves the message is there. Strict:
   * everything is checked before anything changes, and it refuses unless the row is still an
   * unconfirmed message send whose approval was settled `unconfirmed`. One record per send: the
   * error row becomes the normal ok row (pacing already counted it), the approval is settled
   * `sent`, and a note records why.
   */
  confirmUnconfirmedMessage(interactionId: string, source: 'inbox' | 'conversation' = 'inbox'): Interaction {
    return this.update((doc) => {
      const refuse = (why: string): never => {
        throw new AppError('INVALID_INPUT', `Cannot confirm ${interactionId}: ${why}`, 'Only an unconfirmed message send can be confirmed.');
      };
      const interaction = doc.interactions.find((i) => i.id === interactionId);
      if (!interaction) return refuse('no such interaction');
      if (interaction.type !== 'message_sent') return refuse('it is not a message send');
      if (interaction.outcome !== 'error' || (interaction.error !== 'ambiguous' && interaction.error !== 'unconfirmed')) {
        return refuse('it is not an unconfirmed send');
      }
      const approval = interaction.approvalId ? doc.approvals.find((a) => a.id === interaction.approvalId) : undefined;
      if (!approval) return refuse('its approval is missing');
      if (approval.settledAs !== 'unconfirmed') return refuse('its approval was not settled as unconfirmed');
      const prepared = doc.interactions.find((i) => i.type === 'message_prepared' && i.approvalId === approval.id);
      const stage = approval.payload.stage;

      interaction.outcome = 'ok';
      delete interaction.error;
      if (prepared?.variant) interaction.variant = prepared.variant;
      if (stage) interaction.stage = stage;
      approval.settledAs = 'sent';
      doc.interactions.push({
        id: `int_${randomUUID()}`,
        type: 'note',
        at: this.clock().toISOString(),
        outcome: 'ok',
        text: `Confirmed from the ${source === 'conversation' ? 'conversation sync' : 'inbox'}: the message is in the conversation.`,
        ...(interaction.personId !== undefined ? { personId: interaction.personId } : {}),
        ...(interaction.campaignId !== undefined ? { campaignId: interaction.campaignId } : {}),
      });
      return interaction;
    });
  }

  getProfile(): CandidateProfile | null {
    return this.raw().profile;
  }

  saveProfile(input: Omit<CandidateProfile, 'updatedAt'>): CandidateProfile {
    const clean = (values: string[]): string[] => [...new Set(values.map((value) => value.trim()).filter(Boolean))];
    const profile: CandidateProfile = {
      headline: input.headline.trim(),
      summary: input.summary.trim(),
      skills: clean(input.skills),
      targetRoles: clean(input.targetRoles),
      proofPoints: clean(input.proofPoints),
      updatedAt: this.clock().toISOString(),
      ...(input.location?.trim() ? { location: input.location.trim() } : {}),
      ...(input.links ? { links: clean(input.links) } : {}),
    };
    return this.update((doc) => {
      doc.profile = profile;
      return profile;
    });
  }

  /**
   * `appliedAt` is shown as the date you applied, so text that is not a date must not be stored as one.
   * Normalised to an ISO timestamp.
   */
  private normalizeAppliedAt(value: string | undefined): string | undefined {
    if (value === undefined || value.trim() === '') return undefined;
    const ms = Date.parse(value);
    if (Number.isNaN(ms)) {
      throw new AppError('INVALID_INPUT', `appliedAt "${value}" is not a date`, 'Pass an ISO date such as 2026-10-19 or 2026-10-19T14:00:00-06:00.');
    }
    return new Date(ms).toISOString();
  }

  createCampaign(input: CreateCampaignInput): Campaign {
    const appliedAt = this.normalizeAppliedAt(input.appliedAt);
    const company = input.company?.trim();
    const roleTitle = input.roleTitle?.trim();
    if (!company) throw new AppError('INVALID_INPUT', 'company is required', 'Pass the company name.');
    if (!roleTitle) throw new AppError('INVALID_INPUT', 'role title is required', 'Pass the role title you applied for.');
    const campaign: Campaign = {
      id: `cmp_${randomUUID()}`,
      company,
      roleTitle,
      jobDescription: input.jobDescription ?? '',
      status: 'active',
      createdAt: this.clock().toISOString(),
      ...(input.companyUrl ? { companyUrl: input.companyUrl } : {}),
      ...(input.companyId?.trim() ? { companyId: input.companyId.trim() } : {}),
      ...(input.jobUrl ? { jobUrl: input.jobUrl } : {}),
      ...(appliedAt ? { appliedAt } : {}),
    };
    return this.update((doc) => {
      doc.campaigns.push(campaign);
      if (appliedAt) {
        const existingJob = doc.jobs.find((j) => j.campaignId === campaign.id);
        if (!existingJob) {
          const at = this.clock().toISOString();
          doc.jobs.push({
            id: `job_${randomUUID()}`,
            postingId: `campaign:${campaign.id}`,
            title: campaign.roleTitle,
            company: campaign.company,
            location: '',
            workplaceType: 'unknown',
            url: campaign.jobUrl ?? '',
            postedText: '',
            postedAt: campaign.appliedAt ?? null,
            status: 'applied',
            history: [{ status: 'applied', at }],
            campaignId: campaign.id,
            firstSeenAt: at,
            lastSeenAt: at,
          } as import('../types.js').Job);
        }
      }
      return campaign;
    });
  }

  /**
   * The campaign for a company and role, whichever way it was asked for. An unarchived campaign with the same
   * company and role title (case, spacing and punctuation ignored) is returned as it is, with existing true;
   * otherwise one is created. Either way the campaign ends up with a job record (the Board's row for it).
   */
  createOrFindCampaign(input: CreateCampaignInput): { campaign: Campaign; job: Job; existing: boolean } {
    return this.update(() => {
      const companyKey = normalizeKey(input.company ?? '');
      const roleKey = normalizeKey(input.roleTitle ?? '');
      const found = companyKey !== '' && roleKey !== ''
        ? this.raw().campaigns.find((c) => c.archivedAt === undefined && normalizeKey(c.company) === companyKey && normalizeKey(c.roleTitle) === roleKey)
        : undefined;
      const campaign = found ?? this.createCampaign(input);
      const { job } = this.addJobForCampaign(campaign.id);
      return { campaign: this.getCampaign(campaign.id), job: this.getJob(job.id), existing: found !== undefined };
    });
  }

  /** Archive hides a campaign from default lists and Today without touching its status or history. Idempotent. */
  archiveCampaign(id: string): Campaign {
    return this.update(() => {
      const campaign = this.getCampaign(id);
      if (campaign.archivedAt === undefined) campaign.archivedAt = this.clock().toISOString();
      // An archive the owner asks for is theirs: a later Restore of the job must not undo it.
      delete campaign.archivedByRejection;
      return campaign;
    });
  }

  unarchiveCampaign(id: string): Campaign {
    return this.update(() => {
      const campaign = this.getCampaign(id);
      delete campaign.archivedAt;
      delete campaign.archivedByRejection;
      return campaign;
    });
  }

  getCampaign(id: string): Campaign {
    const found = this.raw().campaigns.find((c) => c.id === id);
    if (!found) throw new AppError('NOT_FOUND', `No campaign with id ${id}`, 'Call list_campaigns to see valid ids.');
    return found;
  }

  listCampaigns(): Campaign[] {
    return [...this.raw().campaigns];
  }

  updateCampaign(id: string, patch: UpdateCampaignPatch): Campaign {
    return this.update(() => {
      const campaign = this.getCampaign(id);
      if (patch.company !== undefined) campaign.company = patch.company;
      if (patch.roleTitle !== undefined) campaign.roleTitle = patch.roleTitle;
      if (patch.jobDescription !== undefined) campaign.jobDescription = patch.jobDescription;
      if (patch.jobUrl !== undefined) campaign.jobUrl = patch.jobUrl;
      if (patch.companyUrl !== undefined) {
        const url = patch.companyUrl?.trim() ?? '';
        if (url === '') delete campaign.companyUrl;
        else campaign.companyUrl = url;
      }
      if (patch.companyId !== undefined) {
        const id = patch.companyId?.trim() ?? '';
        if (id === '') delete campaign.companyId;
        else campaign.companyId = id;
      }
      if (patch.status !== undefined) campaign.status = patch.status;
      const appliedAt = this.normalizeAppliedAt(patch.appliedAt);
      if (appliedAt !== undefined) campaign.appliedAt = appliedAt;
      return campaign;
    });
  }

  upsertPerson(input: RawPerson, opts: { mutualConnections?: number } = {}): Person {
    const slug = input.profileSlug?.trim();
    if (!slug) throw new AppError('INVALID_INPUT', 'profileSlug is required', 'Search results must include a profile slug.');
    const at = this.clock().toISOString();
    return this.update((doc) => {
      const existing = doc.people.find((p) => p.profileSlug === slug);
      if (existing) {
        existing.name = input.name || existing.name;
        existing.headline = input.headline ?? existing.headline;
        existing.company = input.company || existing.company;
        existing.profileUrl = input.profileUrl || existing.profileUrl;
        existing.degree = input.degree ?? existing.degree;
        // A 1st-degree search result IS a connection. Deriving it here keeps
        // `prepare_connection_request` from offering to connect someone who already is.
        if (input.degree === 1 && existing.relationship === 'none') existing.relationship = 'connected';
        if (input.location !== undefined) existing.location = input.location;
        if (opts.mutualConnections !== undefined) existing.mutualConnections = opts.mutualConnections;
        existing.lastSeenAt = at;
        return existing;
      }
      const person: Person = {
        id: `per_${randomUUID()}`,
        profileSlug: slug,
        name: input.name,
        headline: input.headline ?? '',
        company: input.company,
        profileUrl: input.profileUrl,
        degree: input.degree ?? null,
        relationship: (input.degree ?? null) === 1 ? 'connected' : 'none',
        discoveredAt: at,
        lastSeenAt: at,
        ...(input.location !== undefined ? { location: input.location } : {}),
        ...(opts.mutualConnections !== undefined ? { mutualConnections: opts.mutualConnections } : {}),
      };
      doc.people.push(person);
      return person;
    });
  }

  getPerson(id: string): Person {
    const found = this.raw().people.find((p) => p.id === id);
    if (!found) throw new AppError('NOT_FOUND', `No person with id ${id}`, 'Search for people first, or call list_targets.');
    return found;
  }

  setPersonRelationship(personId: string, relationship: Relationship, degree?: Degree): Person {
    return this.update(() => {
      const person = this.getPerson(personId);
      person.relationship = relationship;
      if (degree !== undefined) person.degree = degree;
      return person;
    });
  }

  /** Stamp lastVerifiedAt on people whose relationship was just checked on LinkedIn, so batched checks rotate. */
  markPeopleVerified(personIds: string[], at: Date): void {
    if (personIds.length === 0) return;
    this.update(() => {
      for (const id of personIds) this.getPerson(id).lastVerifiedAt = at.toISOString();
    });
  }

  /**
   * Keep the merged conversation mirror for one person and record each message they sent outside the app as a `message_external`.
   * LinkedIn is the source: the mirror is replaced by `merge.messages`. App sends (`message_sent`) are never created, edited or deleted here.
   * A new outside message also moves the person's `connected`/`unknown` targets to `messaged` (never any other status).
   * Idempotent: an outside message already recorded (by its id as `threadKey`) is skipped, and so is one whose text is already recorded
   * while its id was in the stored mirror before this sync (ids can shift after a capped first sync, so a re-record would be false).
   */
  applyConversationSync(personId: string, merge: SyncMerge): { recorded: number } {
    return this.update((doc) => {
      const person = doc.people.find((p) => p.id === personId);
      if (!person) throw new AppError('INVALID_INPUT', `No person with id ${personId}`, 'Sync a conversation for a person the app already knows.');

      const existing = doc.interactions.filter((i) => i.type === 'message_external' && i.personId === personId);
      const recordedKeys = new Set(existing.flatMap((i) => (i.threadKey !== undefined ? [i.threadKey] : [])));
      const recordedTexts = new Set(existing.flatMap((i) => (i.text !== undefined ? [i.text] : [])));
      const mirrorIds = new Set((person.thread?.messages ?? []).flatMap((m) => (m.id !== undefined ? [m.id] : [])));
      const priorLastId = person.thread?.messages.at(-1)?.id;
      const priorSentiment = person.thread?.sentiment;

      const now = this.clock().toISOString();
      // A message can be called recent only on evidence. A real date on the message is one. The other is that it is new relative to a
      // mirror read before this sync: the stored mirror was non-empty with a `readAt`, and the merge anchored to it (so not a first sync,
      // a gap or a whole replacement). Such a message was sent between that read and now. Which end to stamp matters: `now` is the latest
      // it can be, and would wrongly "answer" a reply that came after it and was logged meanwhile (a routine can log a reply without
      // updating the mirror). So when any incoming message follows it in the thread, it is stamped with the earlier read's time (the true
      // lower bound); only when nothing from them follows it, so that any logged reply is older, is it stamped `now`. If the lower bound is
      // earlier than the person's latest accept, the message might predate the accept and is left undated (the fail-safe choice).
      // Anything not on this evidence may be years old and is recorded undated.
      const stored = person.thread?.messages ?? [];
      const priorReadAt = person.thread?.readAt;
      const anchoredToEarlierRead = merge.anchor.found && stored.length > 0 && priorReadAt !== undefined;
      const newCount = Math.max(0, merge.messages.length - (stored.length - merge.removed.length));
      const firstNew = merge.messages.length - newCount;
      const latestAccept = doc.interactions
        .filter((i) => i.type === 'accept_detected' && i.personId === personId)
        .reduce<string | undefined>((latest, i) => (latest === undefined || i.at > latest ? i.at : latest), undefined);
      const windowStamp = new Map<string, string | undefined>();
      if (anchoredToEarlierRead && newCount > 0) {
        merge.messages.forEach((m, index) => {
          if (index < firstNew || m.id === undefined) return;
          if (!merge.messages.slice(index + 1).some((later) => later.direction === 'in')) { windowStamp.set(m.id, now); return; }
          const lowerBound = new Date(priorReadAt as string).toISOString();
          windowStamp.set(m.id, latestAccept !== undefined && lowerBound < latestAccept ? undefined : lowerBound);
        });
      }
      const fresh: Interaction[] = [];
      for (const message of merge.external) {
        const id = message.id;
        if (id === undefined || recordedKeys.has(id)) continue;
        const names = (message.attachments ?? []).map((a) => a.name);
        // Nothing to say (no text, no file): an empty record would be a false claim, so record nothing.
        if (message.text.trim() === '' && names.length === 0) continue;
        const text = message.text.trim() !== '' ? message.text : `[Attachment: ${names.join(', ')}]`;
        if (recordedTexts.has(text) && mirrorIds.has(id)) continue;
        recordedKeys.add(id);
        const dated = message.at !== undefined && !Number.isNaN(Date.parse(message.at));
        const stamp = windowStamp.get(id);
        const at = dated ? new Date(message.at as string).toISOString() : stamp ?? now;
        const dateKnown = dated || stamp !== undefined;
        fresh.push({ id: `int_${randomUUID()}`, type: 'message_external', personId, at, outcome: 'ok', text, threadKey: id, dateKnown });
      }

      const messages = merge.messages.map((message) => ({ ...message }));
      const keepSentiment = priorSentiment !== undefined && priorLastId !== undefined && messages.at(-1)?.id === priorLastId;
      // A failed (empty) read is not a read: the earlier `readAt` stays, because the next sync uses it as the lower bound for what is new.
      const readAt = merge.emptyRead === true && priorReadAt !== undefined ? priorReadAt : now;
      person.thread = { readAt, messages, ...(keepSentiment ? { sentiment: priorSentiment } : {}) };
      doc.interactions.push(...fresh);
      // An outside message is contact, so a target that was only `connected` (or left `unknown` by an unconfirmed invite) has now been messaged.
      // It has no campaign, so this moves every one of the person's targets; any other status is left alone, so it never goes backwards or
      // overrides a decision. Done here so the status and the record that explains it are saved in one write.
      // The first sync records the whole visible history, so an old chat must not count: like the "accepted, not messaged" rung, only a message
      // dated at or after the person's latest `accept_detected` counts (falling back to the target's own `updatedAt`, when it reached its
      // current status, rather than the rung's `lastSeenAt`, which every search bumps). A message whose date is not known (see `isDatedContact`) is never
      // used: it may be old, and leaving the person in the first-message queue is the benign direction.
      const contactAts = fresh.filter(isDatedContact).map((i) => i.at);
      if (contactAts.length > 0) {
        const latestOutside = contactAts.reduce((a, b) => (a > b ? a : b));
        const acceptedAt = doc.interactions
          .filter((i) => i.type === 'accept_detected' && i.personId === personId)
          .reduce<string | undefined>((latest, i) => (latest === undefined || i.at > latest ? i.at : latest), undefined);
        // An unconfirmed *invite* leaves `unknown` targets movable by an outside message (resolve_unknown then refuses them); that is fine,
        // because messaging someone proves the contact. Only an `unknown` target with its own message send still unconfirmed is held back:
        // the outside copy of that very text may be the unconfirmed send, and only the confirm or resolve_unknown path may settle it.
        const unconfirmedIn = new Set(doc.interactions
          .filter((i) => i.type === 'message_sent' && i.personId === personId && i.outcome === 'error' && (i.error === 'ambiguous' || i.error === 'unconfirmed'))
          .map((i) => i.campaignId));
        for (const target of doc.targets) {
          if (target.personId !== personId) continue;
          if (target.status === 'unknown' && unconfirmedIn.has(target.campaignId)) continue;
          if (target.status !== 'connected' && target.status !== 'unknown') continue;
          if (latestOutside < (acceptedAt ?? target.updatedAt)) continue;
          target.status = 'messaged';
          target.updatedAt = now;
        }
      }
      return { recorded: fresh.length };
    });
  }

  /**
   * Note that a scheduled routine read this person's conversation but was not allowed to keep it. It writes neither `thread` nor an interaction,
   * so it is not a send path and stays available to a guarded store; its only reader is the routine's own candidate filter.
   */
  markThreadChecked(personId: string): Person {
    return this.update(() => {
      const person = this.getPerson(personId);
      person.threadCheckedAt = this.clock().toISOString();
      return person;
    });
  }

  /** Record the overall sentiment of the conversation that was last read. A new read clears it. */
  setThreadSentiment(personId: string, sentiment: ReplySentiment): Person {
    return this.update(() => {
      const person = this.getPerson(personId);
      if (person.thread === undefined) {
        throw new AppError('NO_THREAD', 'no conversation has been read for this person yet', 'Run check_replies for this person first, then rate the thread.');
      }
      person.thread.sentiment = sentiment;
      return person;
    });
  }

  setPersonNote(personId: string, note: string): Person {
    return this.update(() => {
      const person = this.getPerson(personId);
      person.notes = note;
      return person;
    });
  }

  /** Record that a context refresh tried LinkedIn for this person, whatever the outcome. */
  markContextAttempt(personId: string, at: Date): Person {
    return this.update(() => {
      const person = this.getPerson(personId);
      person.contextAttemptedAt = at.toISOString();
      return person;
    });
  }

  /**
   * Store collected context. An empty read (no employment, no posts) changes nothing, so a failed or
   * unrecognised page never erases good data. Employment is replaced when present; posts only when non-empty.
   */
  setPersonContext(personId: string, ctx: { employment: EmploymentContext | null; posts: RecentPostContext[] }): Person {
    return this.update(() => {
      const person = this.getPerson(personId);
      if (ctx.employment === null && ctx.posts.length === 0) return person;
      if (ctx.employment !== null) person.employment = { ...ctx.employment };
      if (ctx.posts.length > 0) {
        const posts = ctx.posts.map((p) => ({ ...p }));
        if (posts.every((p) => p.postedAt !== undefined && !Number.isNaN(Date.parse(p.postedAt)))) {
          posts.sort((a, b) => Date.parse(b.postedAt as string) - Date.parse(a.postedAt as string));
        }
        person.recentPosts = posts.slice(0, 5);
      }
      person.contextRefreshedAt = this.clock().toISOString();
      return person;
    });
  }

  /**
   * Record a fresh profile read. A changed company is the interesting event:
   * it means an old target may no longer work where the campaign is aimed, so
   * the timestamp preserves that finding for the UI and later decisions.
   */
  applyProfileRefresh(personId: string, raw: RawProfile, at: Date): { person: Person; companyChangedFrom: string | null } {
    return this.update(() => {
      const person = this.getPerson(personId);
      const before = person.company;
      person.headline = raw.headline || person.headline;
      if (raw.company) person.company = raw.company;
      if (raw.location !== undefined) person.location = raw.location;
      if (raw.degree !== null) person.degree = raw.degree;
      if (raw.relationship !== 'none') person.relationship = raw.relationship;
      if (raw.mutualConnections !== undefined) person.mutualConnections = raw.mutualConnections;
      person.lastVerifiedAt = at.toISOString();
      const changed = before !== person.company;
      if (changed) person.companyChangedAt = at.toISOString();
      return { person, companyChangedFrom: changed ? before : null };
    });
  }

  upsertJob(input: RawJob): { job: Job; created: boolean } {
    const postingId = String(input.postingId ?? '').trim();
    if (!postingId) {
      throw new AppError('INVALID_INPUT', 'postingId is required', 'Job results must include a LinkedIn posting id.');
    }
    const at = this.clock().toISOString();
    return this.update((doc) => {
      // A job saved earlier by save_discovered_job (or add_applied_job) becomes this LinkedIn posting.
      const existing = doc.jobs.find((job) => job.postingId === postingId)
        ?? findSameJob(
          doc.jobs,
          { company: input.company ?? '', title: input.title ?? '', location: input.location ?? '', url: input.url ?? '' },
          (job) => job.postingId.startsWith('discovered:') || job.postingId.startsWith('applied:'),
        );
      if (existing) {
        // Refresh the posting facts; the user's own status, note, and first sighting survive.
        existing.postingId = postingId;
        existing.title = input.title || existing.title;
        existing.company = input.company || existing.company;
        existing.location = input.location || existing.location;
        existing.workplaceType = input.workplaceType;
        existing.url = input.url || existing.url;
        existing.postedText = input.postedText || existing.postedText;
        existing.postedAt = input.postedAt ?? existing.postedAt;
        existing.lastSeenAt = at;
        return { job: existing, created: false };
      }
      const job: Job = {
        id: `job_${randomUUID()}`,
        postingId,
        title: input.title,
        company: input.company,
        location: input.location,
        workplaceType: input.workplaceType,
        url: input.url,
        postedText: input.postedText,
        postedAt: input.postedAt,
        status: 'new',
        firstSeenAt: at,
        lastSeenAt: at,
      };
      doc.jobs.push(job);
      return { job, created: true };
    });
  }

  getJob(id: string): Job {
    const found = this.raw().jobs.find((job) => job.id === id);
    if (!found) {
      throw new AppError('NOT_FOUND', `No job with id ${id}`, 'Call list_jobs for valid ids.');
    }
    return found;
  }

  /** Matching jobs, newest posting first, before `offset` and `limit` are applied; `total` is that full match count. */
  listJobs(filter: ListJobsFilter = {}): Job[] {
    return this.queryJobs(filter).jobs;
  }

  queryJobs(filter: ListJobsFilter = {}): { jobs: Job[]; total: number } {
    const statuses = filter.status === undefined
      ? undefined
      : Array.isArray(filter.status) ? filter.status : [filter.status];
    const company = filter.company?.trim().toLowerCase();
    const query = filter.query?.trim().toLowerCase();
    const at = (value: string): number => {
      const ms = Date.parse(value);
      return Number.isNaN(ms) ? Number.NaN : ms;
    };
    const within = (value: string, after?: string, before?: string): boolean =>
      (after === undefined || at(value) >= at(after)) && (before === undefined || at(value) <= at(before));
    const posted = (job: Job): string => job.postedAt ?? job.firstSeenAt;
    const matches = this.raw().jobs
      .filter((job) => company === undefined || company === '' || job.company.toLowerCase() === company)
      .filter((job) => query === undefined || query === '' || `${job.title}\n${job.company}\n${job.location}`.toLowerCase().includes(query))
      .filter((job) => statuses === undefined || statuses.includes(job.status))
      .filter((job) => filter.workplaceType === undefined || job.workplaceType === filter.workplaceType)
      .filter((job) => within(posted(job), filter.postedAfter, filter.postedBefore))
      .filter((job) => within(job.firstSeenAt, filter.addedAfter, filter.addedBefore))
      .sort((a, b) => {
        if (a.postedAt && b.postedAt) {
          if (a.postedAt !== b.postedAt) return a.postedAt < b.postedAt ? 1 : -1;
        } else if (a.postedAt) {
          return -1;
        } else if (b.postedAt) {
          return 1;
        }
        if (a.lastSeenAt === b.lastSeenAt) return 0;
        return a.lastSeenAt < b.lastSeenAt ? 1 : -1;
      });
    const start = filter.offset ?? 0;
    return { jobs: filter.limit === undefined ? matches.slice(start) : matches.slice(start, start + filter.limit), total: matches.length };
  }

  /**
   * Bridges a campaign that has no backing job record — e.g. one applied to
   * directly, never found through search_jobs — so set_job_status and the
   * dashboard's interview-pipeline tracking work the same way for it as for
   * any discovered posting. `postingId` is synthesized from the campaign id
   * (never a real LinkedIn posting id), so it can never collide with one.
   * Idempotent: calling it again for the same campaign returns the existing
   * job, preserving whatever status and notes it has gathered since.
   */
  addJobForCampaign(campaignId: string, input: {
    title?: string; location?: string; workplaceType?: WorkplaceType; url?: string; postedAt?: string;
  } = {}): { job: Job; created: boolean } {
    return this.update((doc) => {
      const campaign = this.getCampaign(campaignId);
      const existing = doc.jobs.find((job) => job.campaignId === campaignId);
      if (existing) return { job: existing, created: false };
      const at = this.clock().toISOString();
      const job: Job = {
        id: `job_${randomUUID()}`,
        postingId: `campaign:${campaign.id}`,
        title: input.title ?? campaign.roleTitle,
        company: campaign.company,
        location: input.location ?? '',
        workplaceType: input.workplaceType ?? 'unknown',
        url: input.url ?? campaign.jobUrl ?? '',
        postedText: '',
        postedAt: input.postedAt ?? campaign.appliedAt ?? null,
        status: campaign.appliedAt ? 'applied' : 'new',
        ...(campaign.appliedAt ? { history: [{ status: 'applied' as const, at }] } : {}),
        campaignId: campaign.id,
        firstSeenAt: at,
        lastSeenAt: at,
      };
      this.startCampaignStage(job, campaign);
      doc.jobs.push(job);
      return { job, created: true };
    });
  }

  /**
   * The lean counterpart to a full campaign scrape: a job applied to directly
   * rarely has a description to fetch, so this skips that and only carries
   * over company, title, and the applied date. Idempotent: calling it again
   * for the same job returns the campaign it already made.
   */
  addCampaignForJob(jobId: string, input?: { company?: string; roleTitle?: string; appliedAt?: string }): Campaign {
    const job = this.getJob(jobId);
    const existingCampaign = this.raw().campaigns.find((c) => c.id === job.campaignId);
    if (existingCampaign) return existingCampaign;
    const company = input?.company ?? job.company ?? 'Unknown';
    const roleTitle = input?.roleTitle ?? job.title ?? 'Unknown';
    // When the posting went up is not when you applied: only an explicit date, or the moment the job
    // was recorded as applied, counts. Otherwise the campaign has no applied date yet.
    const recordedApplied = job.status === 'applied' ? (job.history ?? []).find((entry) => entry.status === 'applied')?.at : undefined;
    const appliedAt = this.normalizeAppliedAt(input?.appliedAt) ?? recordedApplied ?? null;
    const campaign: Campaign = {
      id: `cmp_${randomUUID()}`,
      company,
      roleTitle,
      jobDescription: '',
      status: 'active',
      createdAt: this.clock().toISOString(),
      jobUrl: job.url,
      appliedAt: appliedAt ?? undefined,
      companyId: '',
    };
    return this.update((doc) => {
      doc.campaigns.push(campaign);
      const existingJob = doc.jobs.find((j) => j.id === jobId);
      if (existingJob) {
        existingJob.campaignId = campaign.id;
        this.startCampaignStage(existingJob, campaign);
      }
      return campaign;
    });
  }

  /**
   * Registers a job applied to outside search_jobs — e.g. directly on a
   * company site — with no campaign yet. Each call creates a new record;
   * there is no natural key to dedupe on, unlike upsertJob's postingId.
   */
  addAppliedJob(input: {
    company: string; title: string; location?: string; workplaceType?: WorkplaceType; url?: string; postedAt?: string; note?: string;
  }): Job {
    const company = input.company.trim();
    const title = input.title.trim();
    if (!company) throw new AppError('INVALID_INPUT', 'company is required', 'Pass the company name.');
    if (!title) throw new AppError('INVALID_INPUT', 'title is required', 'Pass the role title you applied for.');
    return this.update((doc) => {
      const at = this.clock().toISOString();
      const job: Job = {
        id: `job_${randomUUID()}`,
        postingId: `applied:${randomUUID()}`,
        title,
        company,
        location: input.location ?? '',
        workplaceType: input.workplaceType ?? 'unknown',
        url: input.url ?? '',
        postedText: '',
        postedAt: input.postedAt ?? at,
        status: 'applied',
        history: [{ status: 'applied', at }],
        firstSeenAt: at,
        lastSeenAt: at,
        ...(input.note !== undefined ? { notes: input.note } : {}),
      };
      doc.jobs.push(job);
      return job;
    });
  }

  /**
   * Saves a job found outside LinkedIn's search_jobs (Indeed, hiring.cafe, ...) as a `new` job
   * so it can be scored and tracked. The same job seen again, from any source including a
   * LinkedIn search, resolves to the stored one and keeps its status and history untouched.
   */
  upsertDiscoveredJob(input: {
    source: DiscoverySource; title: string; company: string; location?: string; workplaceType?: WorkplaceType; url?: string; postedAt?: string; description?: string;
  }): { job: Job; created: boolean } {
    const company = input.company.trim();
    const title = input.title.trim();
    if (!company) throw new AppError('INVALID_INPUT', 'company is required', 'Pass the company name.');
    if (!title) throw new AppError('INVALID_INPUT', 'title is required', 'Pass the role title.');
    const location = (input.location ?? '').trim();
    const url = (input.url ?? '').trim();
    const description = clampDescription(input.description);
    return this.update((doc) => {
      const at = this.clock().toISOString();
      const existing = findSameJob(doc.jobs, { company, title, location, url });
      if (existing) {
        // Only gaps are filled; whatever the stored job already says, and its status, stay.
        if (!existing.url && url) existing.url = url;
        if (!existing.location && location) existing.location = location;
        if (existing.workplaceType === 'unknown' && input.workplaceType) existing.workplaceType = input.workplaceType;
        if (!existing.description && description) existing.description = description;
        existing.lastSeenAt = at;
        return { job: existing, created: false };
      }
      const job: Job = {
        id: `job_${randomUUID()}`,
        postingId: `discovered:${input.source}:${randomUUID()}`,
        title,
        company,
        location,
        workplaceType: input.workplaceType ?? 'unknown',
        url,
        postedText: '',
        postedAt: input.postedAt ?? at,
        status: 'new',
        firstSeenAt: at,
        lastSeenAt: at,
        ...(description ? { description } : {}),
      };
      doc.jobs.push(job);
      return { job, created: true };
    });
  }

  /** A new job that gains a campaign nobody has applied through yet moves to Campaign started. */
  private startCampaignStage(job: Job, campaign: Campaign): void {
    if (job.status !== 'new' || campaign.appliedAt) return;
    (job.history ??= []).push({ status: 'campaign_started', at: this.clock().toISOString() });
    job.status = 'campaign_started';
  }

  /** Append a stage; bounded so an export/import round-trip stays valid (keeps the first entry and the newest). */
  private pushJobHistory(job: Job, status: JobStatus): void {
    const history = (job.history ??= []);
    history.push({ status, at: this.clock().toISOString() });
    if (history.length > MAX_JOB_HISTORY) history.splice(1, history.length - MAX_JOB_HISTORY);
  }

  setJobStatus(id: string, status: JobStatus, note?: string): Job {
    return this.update(() => {
      const job = this.getJob(id);
      if (job.status !== status) {
        this.pushJobHistory(job, status);
      }
      if (status === 'skipped' || status === 'rejected') {
        // Clearing or rejecting remembers where the job was so Restore can put it back; doing either twice keeps the first stage.
        if (job.status !== 'skipped' && job.status !== 'rejected') job.previousStatus = job.status;
      } else {
        delete job.previousStatus;
      }
      job.status = status;
      // A job that has moved past "not yet applied" no longer belongs in the Apply Queue.
      if (status !== 'new' && status !== 'campaign_started') { delete job.applyQueuedAt; delete job.applyUrl; }
      if (note !== undefined) job.notes = note;
      if (status === 'rejected') this.archiveCampaignForRejection(job);
      return job;
    });
  }

  /**
   * A rejected job ends its campaign's outreach, so the campaign is archived with it (hidden, nothing deleted).
   * A campaign that still has another live job, or that was already archived, is left alone.
   */
  private archiveCampaignForRejection(job: Job): void {
    if (job.campaignId === undefined) return;
    const campaign = this.raw().campaigns.find((c) => c.id === job.campaignId);
    if (campaign === undefined || campaign.archivedAt !== undefined) return;
    const stillLive = this.raw().jobs.some((other) => other.id !== job.id && other.campaignId === campaign.id && other.status !== 'rejected' && other.status !== 'skipped');
    if (stillLive) return;
    campaign.archivedAt = this.clock().toISOString();
    campaign.archivedByRejection = true;
  }

  /**
   * The user says they submitted an application. Moves a new or campaign_started job to applied.
   * Gated: the job must already have a saved posting description. Does NOT create/link a campaign;
   * campaigns are started explicitly. Safe to repeat: a job already applied or further along is
   * returned untouched with alreadyRecorded true.
   */
  recordSubmission(jobId: string, opts: { appliedAt?: string } = {}): { job: Job; campaign: Campaign | undefined; alreadyRecorded: boolean } {
    const explicitAppliedAt = this.normalizeAppliedAt(opts.appliedAt);
    return this.update(() => {
      const job = this.getJob(jobId);
      if (job.status === 'skipped') {
        throw new AppError('INVALID_INPUT', `Job ${jobId} is cleared`, 'Restore the job first (restore_job), then record the submission.');
      }
      const alreadyRecorded = job.status !== 'new' && job.status !== 'campaign_started';
      const existing = this.raw().campaigns.find((c) => c.id === job.campaignId);
      if (alreadyRecorded) {
        return { job, campaign: existing, alreadyRecorded };
      }
      const description = (job.description ?? '').trim();
      if (description === '') {
        const url = (job.url ?? '').trim();
        const where = url ? `Navigate to ${url} to read the posting` : 'Navigate to the job posting';
        throw new AppError(
          'INVALID_INPUT',
          `Job ${jobId} has no saved description`,
          `${where}, then call save_job_description with jobId "${jobId}" and the posting text (or call save_job_description with just jobId to fetch a LinkedIn posting URL). Then retry record_submission. Use the job's existing saved data if it already contains the posting text.`,
        );
      }
      const appliedAt = explicitAppliedAt ?? this.clock().toISOString();
      const campaign = existing && !existing.appliedAt
        ? this.updateCampaign(existing.id, { appliedAt })
        : existing;
      // Do not create a campaign here; campaigns are started explicitly (create_campaign_from_job / add_campaign_for_job).
      const updated = this.setJobStatus(jobId, 'applied');
      return { job: updated, campaign, alreadyRecorded };
    });
  }

  /**
   * Put jobs in the Apply Queue the Chrome extension works through. A job is queued once (queuing it again
   * keeps its place), needs an http(s) page to open, and must not be applied, cleared or further along.
   * Order follows the list passed in, after anything already queued. Unknown or ineligible jobs are reported,
   * not thrown, so one bad id never drops the rest of a batch.
   */
  queueForApply(items: Array<{ jobId: string; applyUrl?: string }>): {
    queued: Job[]; alreadyQueued: Job[]; refused: Array<{ jobId: string; reason: string }>;
  } {
    return this.update((doc) => {
      const base = this.clock().getTime();
      const queued: Job[] = [];
      const alreadyQueued: Job[] = [];
      const refused: Array<{ jobId: string; reason: string }> = [];
      items.forEach((item, index) => {
        const job = doc.jobs.find((j) => j.id === item.jobId);
        if (!job) { refused.push({ jobId: item.jobId, reason: 'no such job' }); return; }
        if (job.status !== 'new' && job.status !== 'campaign_started') {
          refused.push({ jobId: job.id, reason: `already ${job.status}` });
          return;
        }
        const target = (item.applyUrl ?? job.applyUrl ?? job.url ?? '').trim();
        if (!/^https?:\/\/\S+$/i.test(target)) { refused.push({ jobId: job.id, reason: 'no http(s) application url' }); return; }
        if (item.applyUrl !== undefined) job.applyUrl = target;
        if (job.applyQueuedAt !== undefined) { alreadyQueued.push(job); return; }
        // Milliseconds apart, so a batch keeps the order it was pushed in.
        job.applyQueuedAt = new Date(base + index).toISOString();
        queued.push(job);
      });
      return { queued, alreadyQueued, refused };
    });
  }

  /** The Apply Queue, next job first. */
  listApplyQueue(): Job[] {
    return this.raw().jobs
      .filter((j) => j.applyQueuedAt !== undefined)
      .sort((a, b) => (a.applyQueuedAt ?? '').localeCompare(b.applyQueuedAt ?? ''));
  }

  /** Take a job out of the Apply Queue (done, skipped or changed your mind). Not an error when it was not queued. */
  dequeueApply(jobId: string): { job: Job; removed: boolean } {
    return this.update((doc) => {
      const job = doc.jobs.find((j) => j.id === jobId);
      if (!job) throw new AppError('NOT_FOUND', `No job with id ${jobId}`, 'Call list_jobs for valid ids.');
      const removed = job.applyQueuedAt !== undefined;
      delete job.applyQueuedAt;
      delete job.applyUrl;
      return { job, removed };
    });
  }

  /** Undo a clear or a rejection: back to the stage the job was in, or applied when none was recorded. */
  restoreJob(id: string): Job {
    return this.update(() => {
      const job = this.getJob(id);
      // A stale Undo or a double click must not demote a job that has since moved on.
      if (job.status !== 'skipped' && job.status !== 'rejected') throw new AppError('INVALID_INPUT', `Job ${id} is not cleared`, 'Only a cleared or rejected job can be restored.');
      // Jobs rejected before previousStatus existed: fall back to the last stage before the clear or rejection.
      const lastLive = [...(job.history ?? [])].reverse().find((h) => h.status !== 'skipped' && h.status !== 'rejected')?.status;
      const restored = job.previousStatus ?? lastLive ?? 'applied';
      this.pushJobHistory(job, restored);
      job.status = restored;
      delete job.previousStatus;
      // Undo only an archive the rejection made; one the owner chose by hand stays.
      const campaign = job.campaignId === undefined ? undefined : this.raw().campaigns.find((c) => c.id === job.campaignId);
      if (campaign?.archivedByRejection === true) { delete campaign.archivedAt; delete campaign.archivedByRejection; }
      return job;
    });
  }

  /** Set or clear (null) the time of a job's next interview. */
  setJobInterview(id: string, at: string | null): Job {
    if (at !== null && Number.isNaN(Date.parse(at))) {
      throw new AppError('INVALID_INPUT', 'interview time is not a valid date', 'Pass an ISO date-time such as 2026-10-22T14:00:00-06:00, or null to clear it.');
    }
    return this.update(() => {
      const job = this.getJob(id);
      if (at === null) delete job.interviewAt;
      else job.interviewAt = new Date(at).toISOString();
      return job;
    });
  }

  /** Saves or replaces a job's posting text; an empty string removes it. */
  setJobDescription(id: string, description: string): Job {
    const value = clampDescription(description);
    return this.update(() => {
      const job = this.getJob(id);
      if (value) job.description = value;
      else delete job.description;
      return job;
    });
  }

  setJobCampaign(jobId: string, campaignId: string): Job {
    return this.update(() => {
      const campaign = this.getCampaign(campaignId);
      const job = this.getJob(jobId);
      job.campaignId = campaignId;
      this.startCampaignStage(job, campaign);
      return job;
    });
  }

  upsertTarget(campaignId: string, personId: string, score: number, scoreBreakdown: ScoreBreakdown): Target {
    return this.update(() => {
      this.getCampaign(campaignId);
      this.getPerson(personId);
      const existing = this.getTarget(campaignId, personId);
      if (existing) {
        existing.score = score;
        existing.scoreBreakdown = scoreBreakdown;
        existing.updatedAt = this.clock().toISOString();
        return existing;
      }
      const target: Target = {
        campaignId, personId, score, scoreBreakdown,
        status: 'new',
        updatedAt: this.clock().toISOString(),
      };
      this.raw().targets.push(target);
      return target;
    });
  }

  getTarget(campaignId: string, personId: string): Target | undefined {
    return this.raw().targets.find((t) => t.campaignId === campaignId && t.personId === personId);
  }

  listTargets(filter: ListTargetsFilter = {}): TargetRow[] {
    const statuses = filter.status === undefined
      ? undefined
      : Array.isArray(filter.status) ? filter.status : [filter.status];
    const rows = this.raw().targets
      .filter((t) => filter.campaignId === undefined || t.campaignId === filter.campaignId)
      .filter((t) => statuses === undefined || statuses.includes(t.status))
      .filter((t) => filter.minScore === undefined || t.score >= filter.minScore)
      .map((t) => ({ target: t, person: this.getPerson(t.personId) }))
      .sort((a, b) => b.target.score - a.target.score);
    return filter.limit === undefined ? rows : rows.slice(0, filter.limit);
  }

  updateTargetStatus(campaignId: string, personId: string, status: TargetStatus, variant?: string): Target {
    return this.update(() => {
      const target = this.getTarget(campaignId, personId);
      if (!target) {
        throw new AppError('NOT_FOUND', `No target for person ${personId} in campaign ${campaignId}`, 'Run search_people for this campaign first.');
      }
      target.status = status;
      if (variant !== undefined) target.variant = variant;
      target.updatedAt = this.clock().toISOString();
      return target;
    });
  }

  listVariants(): Variant[] {
    return [...this.raw().variants];
  }

  saveVariant(input: SaveVariantInput): Variant {
    const name = input.name?.trim();
    if (!name) throw new AppError('INVALID_INPUT', 'variant name is required', 'Give the variant a short label.');
    if (input.id !== undefined) {
      return this.update((doc) => {
        const existing = doc.variants.find((v) => v.id === input.id);
        if (!existing) throw new AppError('NOT_FOUND', `No variant with id ${input.id}`, 'Call list_variants for valid ids.');
        existing.name = name;
        existing.stage = input.stage;
        existing.template = input.template ?? '';
        return existing;
      });
    }
    const variant: Variant = {
      id: `var_${randomUUID()}`,
      code: '',
      name,
      stage: input.stage,
      template: input.template ?? '',
    };
    return this.update((doc) => {
      variant.code = nextVariantCode(doc.variants, input.stage);
      doc.variants.push(variant);
      return variant;
    });
  }

  getSettings(): Settings {
    return { ...this.raw().settings };
  }

  updateSettings(patch: Partial<Settings>): Settings {
    return this.update((doc) => {
      doc.settings = applySettingsPatch(doc.settings, patch);
      return { ...doc.settings };
    });
  }

  appendInteraction(input: AppendInteractionInput): Interaction {
    const interaction: Interaction = {
      id: `int_${randomUUID()}`,
      type: input.type,
      at: (input.at ?? this.clock()).toISOString(),
      outcome: input.outcome ?? 'ok',
      ...(input.campaignId !== undefined ? { campaignId: input.campaignId } : {}),
      ...(input.personId !== undefined ? { personId: input.personId } : {}),
      ...(input.variant !== undefined ? { variant: input.variant } : {}),
      ...(input.text !== undefined ? { text: input.text } : {}),
      ...(input.approvalId !== undefined ? { approvalId: input.approvalId } : {}),
      ...(input.error !== undefined ? { error: input.error } : {}),
      ...(input.sentiment !== undefined ? { sentiment: input.sentiment } : {}),
      ...(input.stage !== undefined ? { stage: input.stage } : {}),
      ...(input.dateLabel !== undefined ? { dateLabel: input.dateLabel } : {}),
      ...(input.threadKey !== undefined ? { threadKey: input.threadKey } : {}),
      ...(input.until !== undefined ? { until: input.until } : {}),
    };
    return this.update((doc) => {
      doc.interactions.push(interaction);
      return interaction;
    });
  }

  listInteractions(filter: ListInteractionsFilter = {}): Interaction[] {
    const types = filter.type === undefined
      ? undefined
      : Array.isArray(filter.type) ? filter.type : [filter.type];
    return this.raw().interactions.filter(
      (i) =>
        (filter.campaignId === undefined || i.campaignId === filter.campaignId) &&
        (filter.personId === undefined || i.personId === filter.personId) &&
        (types === undefined || types.includes(i.type)),
    );
  }

  listPeople(): Person[] {
    return [...this.raw().people];
  }

  getMedia(kind: MediaKind, key: string): MediaRecord | undefined {
    return this.raw().media.find((record) => record.kind === kind && record.key === key);
  }

  upsertMedia(input: { kind: MediaKind; key: string; file: string; source: MediaSource }): MediaRecord {
    const at = this.clock().toISOString();
    return this.update((doc) => {
      const existing = doc.media.find((record) => record.kind === input.kind && record.key === input.key);
      if (existing) {
        existing.file = input.file;
        existing.source = input.source;
        existing.capturedAt = at;
        return existing;
      }
      const record: MediaRecord = {
        id: `med_${randomUUID()}`,
        kind: input.kind,
        key: input.key,
        file: input.file,
        capturedAt: at,
        source: input.source,
      };
      doc.media.push(record);
      return record;
    });
  }

  countInteractions(type: InteractionType, since: Date): number {
    const sinceIso = since.toISOString();
    return this.raw().interactions.filter(
      (i) => i.type === type && countsTowardPacing(i) && i.at >= sinceIso,
    ).length;
  }

  countCampaignInteractions(type: InteractionType, since: Date, campaignId: string): number {
    const sinceIso = since.toISOString();
    return this.raw().interactions.filter(
      (i) => i.type === type && countsTowardPacing(i) && i.campaignId === campaignId && i.at >= sinceIso,
    ).length;
  }

  oldestInteractionSince(type: InteractionType, since: Date): Interaction | undefined {
    const sinceIso = since.toISOString();
    let oldest: Interaction | undefined;
    for (const i of this.raw().interactions) {
      if (i.type === type && countsTowardPacing(i) && i.at >= sinceIso && (oldest === undefined || i.at < oldest.at)) {
        oldest = i;
      }
    }
    return oldest;
  }

  messagesTo(personId: string): Interaction[] {
    return this.listInteractions({ personId, type: 'message_sent' });
  }

  lastInteractionFor(personId: string, types?: InteractionType[]): Interaction | undefined {
    let last: Interaction | undefined;
    for (const i of this.listInteractions(types ? { personId, type: types } : { personId })) {
      if (last === undefined || i.at >= last.at) last = i;
    }
    return last;
  }

  inviteStateFor(personId: string): 'none' | 'pending' | 'accepted' {
    if (this.listInteractions({ personId, type: 'accept_detected' }).length > 0) return 'accepted';
    if (this.listInteractions({ personId, type: 'invite_sent' }).length > 0) return 'pending';
    return 'none';
  }
}
