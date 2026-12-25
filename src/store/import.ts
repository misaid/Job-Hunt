import { z } from 'zod';
import { DEFAULT_SETTINGS } from '../config.js';
import { applySettingsPatch } from '../domain/settings.js';
import { AppError } from '../errors.js';
import { mediaFileFor } from '../media/paths.js';
import type { Settings } from '../types.js';
import { defaultState } from './migrate.js';
import type { StateDoc } from './state.js';

/**
 * `import_data` takes a document from outside the process, so it is hostile input:
 * the state file is trusted (this server wrote it), an import is not. Every
 * collection is parsed against a schema that strips unknown keys; a record that
 * does not fit is dropped (and counted) rather than carried into state. Media
 * paths are re-derived from kind and key, settings go through the same validator
 * as `update_settings`, and no imported approval stays usable.
 */

const ts = z.string().max(64).refine((value) => !Number.isNaN(Date.parse(value)), 'not a timestamp');
const id = z.string().min(1).max(200);
const short = z.string().max(500);
const text = z.string().max(50_000);
const url = z.string().max(2_000);

const campaign = z.object({
  id,
  company: short,
  companyUrl: url.optional(),
  companyId: short.optional(),
  roleTitle: short,
  jobUrl: url.optional(),
  jobDescription: text,
  appliedAt: ts.optional(),
  status: z.enum(['active', 'paused', 'closed']),
  archivedAt: ts.optional(),
  createdAt: ts,
});

const threadMessage = z.object({
  direction: z.enum(['in', 'out']),
  text,
  atText: short.optional(),
  id: short.optional(),
  source: z.enum(['app', 'linkedin']).optional(),
  interactionId: id.optional(),
  dayLabel: short.optional(),
  at: ts.optional(),
  attachments: z.array(z.object({ name: short })).max(100).optional(),
  gapBefore: z.literal(true).optional(),
});

const sentiment = z.enum(['positive', 'neutral', 'negative']);

const employmentSchema = z.object({
  currentTitle: short.optional(),
  currentCompany: short.optional(),
  startedAt: z.string().max(10).optional(),
  tenureText: short.optional(),
  observedAt: ts,
});

const recentPostSchema = z.object({
  postUrl: url,
  postedAt: ts.optional(),
  text: z.string().max(2_000),
  observedAt: ts,
});

const person = z.object({
  id,
  profileSlug: z.string().min(1).max(200),
  name: short,
  headline: text,
  location: short.optional(),
  company: short,
  profileUrl: url,
  degree: z.union([z.literal(1), z.literal(2), z.literal(3), z.null()]),
  relationship: z.enum(['none', 'pending', 'connected']),
  mutualConnections: z.number().int().min(0).optional(),
  discoveredAt: ts,
  lastSeenAt: ts,
  notes: text.optional(),
  thread: z.object({
    readAt: ts,
    messages: z.array(threadMessage).max(5_000),
    sentiment: sentiment.optional(),
  }).optional(),
  threadCheckedAt: ts.optional(),
  lastVerifiedAt: ts.optional(),
  companyChangedAt: ts.optional(),
  contextRefreshedAt: ts.optional().catch(undefined),
  contextAttemptedAt: ts.optional().catch(undefined),
  // Optional context is never worth losing the person over: a bad value is stripped, the record stays.
  employment: employmentSchema.optional().catch(undefined),
  recentPosts: z.array(z.unknown()).max(500).optional().catch(undefined).transform((items) => {
    const valid = (items ?? []).flatMap((item) => {
      const parsed = recentPostSchema.safeParse(item);
      return parsed.success ? [parsed.data] : [];
    }).slice(0, 50);
    return valid.length > 0 ? valid : undefined;
  }),
});

const scoreBreakdown = z.object({
  functionRelevance: z.number(),
  persona: z.number(),
  personaKind: z.enum(['hiring_manager', 'recruiter', 'peer', 'other']),
  degreeBonus: z.number(),
  mutualBonus: z.number(),
  unknownTitlePenalty: z.number(),
  total: z.number(),
});

const target = z.object({
  campaignId: id,
  personId: id,
  score: z.number(),
  scoreBreakdown,
  status: z.enum(['new', 'requested', 'connected', 'not_reached_out', 'messaged', 'replied', 'skipped', 'unknown', 'email_required']),
  variant: short.optional(),
  updatedAt: ts,
});

const interaction = z.object({
  id,
  type: z.enum([
    'search', 'invite_prepared', 'invite_sent', 'accept_detected', 'message_prepared', 'message_sent',
    'reply_logged', 'reply_detected', 'reply_cleared', 'draft_cleared', 'followup_cleared', 'snoozed', 'snooze_cleared', 'note',
    'message_external',
  ]),
  campaignId: id.optional(),
  personId: id.optional(),
  variant: short.optional(),
  text: text.optional(),
  approvalId: id.optional(),
  at: ts,
  outcome: z.enum(['ok', 'error']),
  error: text.optional(),
  sentiment: sentiment.optional(),
  stage: z.literal('follow_up').optional(),
  dateLabel: short.optional(),
  threadKey: short.optional(),
  dateKnown: z.boolean().optional(),
  until: ts.optional(),
});

const jobStatus = z.enum(['new', 'campaign_started', 'applied', 'phone_screen', 'onsite', 'offer', 'rejected', 'skipped']);

const job = z.object({
  id,
  postingId: short,
  title: short,
  company: short,
  location: short,
  workplaceType: z.enum(['on_site', 'remote', 'hybrid', 'unknown']),
  url,
  postedText: short,
  postedAt: ts.nullable(),
  status: jobStatus,
  previousStatus: jobStatus.optional(),
  history: z.array(z.object({ status: jobStatus, at: ts })).max(200).optional(),
  interviewAt: ts.optional(),
  firstSeenAt: ts,
  lastSeenAt: ts,
  notes: text.optional(),
  description: text.optional(),
  campaignId: id.optional(),
  applyQueuedAt: ts.optional(),
  applyUrl: url.optional(),
});

const variant = z.object({
  id,
  code: z.string().regex(/^[NMF]\d+$/),
  name: short,
  stage: z.enum(['connection_note', 'first_message', 'follow_up']),
  template: text,
});

const media = z.object({
  id,
  kind: z.enum(['person', 'company']),
  key: z.string().min(1).max(200),
  file: z.string().max(500),
  capturedAt: ts,
  source: z.enum(['search', 'profile', 'company_page', 'backfill']),
});

const approval = z.object({
  id,
  kind: z.enum(['invite', 'message']),
  payload: z.object({
    personId: id,
    profileSlug: z.string().max(200),
    campaignId: id.optional(),
    note: text.optional(),
    text: text.optional(),
    stage: z.literal('follow_up').optional(),
  }),
  preview: text,
  createdAt: ts,
  expiresAt: ts.optional(),
  usedAt: ts.optional(),
  sendStartedAt: ts.optional(),
  settledAt: ts.optional(),
  settledAs: z.enum(['sent', 'not_sent', 'unconfirmed']).optional(),
  canceledAt: ts.optional(),
});

const profile = z.object({
  headline: text,
  summary: text,
  skills: z.array(short).max(500),
  targetRoles: z.array(short).max(500),
  proofPoints: z.array(text).max(500),
  location: short.optional(),
  links: z.array(url).max(100).optional(),
  updatedAt: ts,
});

const routine = z.enum(['connection_review', 'reply_review', 'follow_up_review', 'daily_briefing', 'draft_generation']);
const sideEffect = z.literal('marks_thread_read');

const scheduledTask = z.object({
  id,
  routine,
  schedule: z.object({
    kind: z.literal('daily'),
    hour: z.number().int().min(0).max(23),
    minute: z.number().int().min(0).max(59),
    weekdaysOnly: z.boolean().optional(),
  }),
  enabled: z.boolean(),
  sideEffects: z.array(sideEffect).max(10),
  acknowledgedSideEffects: z.array(sideEffect).max(10),
  createdBy: z.enum(['claude', 'codex', 'muse', 'dashboard']),
  lastRunAt: ts.optional(),
  nextRunAt: ts,
});

const taskRun = z.object({
  id,
  taskId: id,
  idempotencyKey: short,
  startedAt: ts,
  endedAt: ts.optional(),
  status: z.enum(['running', 'ok', 'failed', 'delayed']),
  summary: text.optional(),
  error: text.optional(),
  attempt: z.number().int().min(1),
  retryAt: ts.optional(),
  resumeKeepsAttempt: z.boolean().optional(),
  personIds: z.array(id).max(5_000),
  draftIds: z.array(id).max(5_000),
});

const notification = z.object({
  id,
  message: text,
  createdAt: ts,
  taskRunId: id.optional(),
  readAt: ts.optional(),
  dismissedAt: ts.optional(),
  delivery: z.object({ channel: short, ok: z.boolean(), at: ts }).optional(),
});

const draftContext = z.object({
  id,
  personId: id,
  draftApprovalId: id.optional(),
  createdAt: ts,
  facts: z.array(z.object({
    label: short,
    value: text,
    observedAt: ts,
    source: z.enum(['profile', 'post', 'person', 'campaign']),
    usedFor: short.optional(),
  })).max(500),
});

const applyProfile = z.object({
  id: z.literal('default'),
  fullName: short.optional(),
  firstName: short.optional(),
  lastName: short.optional(),
  email: short.optional(),
  phone: short.optional(),
  city: short.optional(),
  state: short.optional(),
  country: short.optional(),
  address: short.optional(),
  postal: short.optional(),
  linkedinUrl: url.optional(),
  githubUrl: url.optional(),
  portfolioUrl: url.optional(),
  workAuthorization: text.optional(),
  sponsorship: text.optional(),
  availability: short.optional(),
  desiredComp: short.optional(),
  yoe: short.optional(),
  degree: short.optional(),
  workMode: short.optional(),
  preferredName: short.optional(),
  school: short.optional(),
  fieldOfStudy: short.optional(),
  graduationDate: short.optional(),
  gpa: short.optional(),
  currentEmployer: short.optional(),
  currentTitle: short.optional(),
  howHeard: short.optional(),
  legalAge: short.optional(),
  willingToRelocate: short.optional(),
  willingToTravel: short.optional(),
  officeDays: short.optional(),
  salaryRange: short.optional(),
  timezone: short.optional(),
  englishLevel: short.optional(),
  driversLicense: short.optional(),
  backgroundCheck: short.optional(),
  citizenship: short.optional(),
  nationality: short.optional(),
  securityClearance: short.optional(),
  gender: short.optional(),
  race: short.optional(),
  veteran: short.optional(),
  disability: short.optional(),
  sexualOrientation: short.optional(),
  transgender: short.optional(),
  pronouns: short.optional(),
  updatedAt: ts,
});

const applyAnswer = z.object({
  fieldId: id,
  label: short,
  value: text,
  source: z.enum(['deterministic', 'draft', 'manual', 'existing_cover_letter']),
  needsReview: z.boolean(),
});

const applyApplication = z.object({
  id,
  jobId: id.optional(),
  company: short,
  roleTitle: short,
  url,
  status: z.enum(['drafting', 'ready_to_review', 'submitted_manual', 'skipped']),
  resumePath: text.optional(),
  coverLetterPath: text.optional(),
  answers: z.array(applyAnswer).max(1_000),
  knockoutWarnings: z.array(short).max(500),
  createdAt: ts,
  updatedAt: ts,
});

const applyDraftRequest = z.object({
  id,
  jobId: id.optional(),
  applicationId: id.optional(),
  fieldId: id,
  fieldLabel: short,
  fieldType: short,
  required: z.boolean(),
  maxLength: z.number().int().min(0).optional(),
  job: z.object({ title: short, company: short, url, jdSnippet: text }),
  context: z.object({
    profileFacts: z.array(text).max(100),
    resumeBullets: z.array(text).max(100),
    coverLetterExcerpt: text.optional(),
  }),
  constraints: z.object({
    factualOnly: z.literal(true),
    noInvention: z.literal(true),
    humanizeRequired: z.literal(true),
    tone: z.literal('concise_human'),
  }),
  status: z.enum(['queued', 'drafting', 'needs_review', 'failed', 'accepted', 'cancelled']),
  draft: text.optional(),
  humanized: z.boolean().optional(),
  needsReview: z.boolean().optional(),
  edited: z.boolean().optional(),
  error: text.optional(),
  createdAt: ts,
  updatedAt: ts,
});

export type ImportDropped = Partial<Record<
  'campaigns' | 'jobs' | 'people' | 'targets' | 'interactions' | 'approvals' | 'variants' | 'media'
  | 'scheduledTasks' | 'taskRuns' | 'notifications' | 'draftContexts'
  | 'applyProfiles' | 'applyApplications' | 'applyDraftRequests', number
>>;

/** Records kept but changed to be safe, by collection. */
export type ImportNormalized = Partial<Record<'scheduledTasks', number>>;

function keep<T>(schema: z.ZodType<T>, items: unknown, label: keyof ImportDropped, dropped: ImportDropped): T[] {
  const out: T[] = [];
  let bad = 0;
  const seen = new Set<string>();
  for (const item of Array.isArray(items) ? items : []) {
    const parsed = schema.safeParse(item);
    const itemId = parsed.success ? (parsed.data as { id?: string }).id : undefined;
    if (!parsed.success || (itemId !== undefined && seen.has(itemId))) { bad += 1; continue; }
    if (itemId !== undefined) seen.add(itemId);
    out.push(parsed.data);
  }
  if (bad > 0) dropped[label] = bad;
  return out;
}

/** Checks that must run on the raw bundle, before migrateState spreads it (a string would spread into character keys). */
export function assertImportShape(raw: unknown): void {
  const settings = raw !== null && typeof raw === 'object' ? (raw as { settings?: unknown }).settings : undefined;
  if (settings !== undefined && settings !== null && (typeof settings !== 'object' || Array.isArray(settings))) {
    throw new AppError('INVALID_INPUT', 'The imported settings are not an object.', 'Fix or remove the settings in the bundle, then retry.');
  }
}

function importedSettings(raw: unknown): Settings {
  if (raw === undefined || raw === null) return { ...DEFAULT_SETTINGS };
  // Same validator as update_settings; it reads only known keys, so extras never land. The write-time ceilings
  // are skipped: a backup made before they existed must still restore.
  return applySettingsPatch({ ...DEFAULT_SETTINGS }, raw as Partial<Settings>, { enforceCeilings: false });
}

/**
 * Turn a migrated document into one that is safe to adopt. Throws only for what
 * cannot be repaired (non-object settings, an out-of-range setting); everything
 * else that is malformed is dropped and reported in `dropped`.
 */
export function sanitizeImport(source: StateDoc, now: Date): { state: StateDoc; dropped: ImportDropped; normalized: ImportNormalized } {
  const dropped: ImportDropped = {};
  const normalized: ImportNormalized = {};
  const base = defaultState();

  // migrateState has already turned a null or empty archivedAt into "live".
  const campaigns = keep(campaign, source.campaigns, 'campaigns', dropped);
  const campaignIds = new Set(campaigns.map((c) => c.id));

  const people = keep(person, source.people, 'people', dropped);
  const personIds = new Set(people.map((p) => p.id));

  const targets = keep(target, source.targets, 'targets', dropped).filter((t) => {
    const ok = campaignIds.has(t.campaignId) && personIds.has(t.personId);
    if (!ok) dropped.targets = (dropped.targets ?? 0) + 1;
    return ok;
  });
  const targetKeys = new Set<string>();
  const uniqueTargets = targets.filter((t) => {
    const key = `${t.campaignId}:${t.personId}`;
    if (targetKeys.has(key)) { dropped.targets = (dropped.targets ?? 0) + 1; return false; }
    targetKeys.add(key);
    return true;
  });

  const interactions = keep(interaction, source.interactions, 'interactions', dropped);

  const jobs = keep(job, source.jobs, 'jobs', dropped).filter((j) => {
    const ok = j.campaignId === undefined || campaignIds.has(j.campaignId);
    if (!ok) dropped.jobs = (dropped.jobs ?? 0) + 1;
    return ok;
  });

  const variants = keep(variant, source.variants, 'variants', dropped);

  // The file is a function of kind and key, never of the bundle: a record that
  // points anywhere else (../../.ssh/id_rsa, an absolute path) is dropped.
  const mediaRecords = keep(media, source.media, 'media', dropped).filter((m) => {
    const ok = m.file === mediaFileFor(m.kind, m.key) && /^[A-Za-z0-9._-]+$/.test(m.key);
    if (!ok) dropped.media = (dropped.media ?? 0) + 1;
    return ok;
  });

  // An imported approval is never live: a bundle must not be able to hand the next
  // send_* call a pre-approved payload. Unused ones are closed at import time.
  const stamp = now.toISOString();
  const approvals = keep(approval, source.approvals, 'approvals', dropped).map((a) => (
    a.usedAt || a.canceledAt ? a : { ...a, canceledAt: stamp }
  ));

  const enabledRoutines = new Set<string>();
  const scheduledTasks = keep(scheduledTask, source.scheduledTasks, 'scheduledTasks', dropped).map((t) => (
    // An imported task never gains an unacknowledged side effect: reply_review stays disabled until acknowledged.
    t.routine === 'reply_review' && !t.acknowledgedSideEffects.includes('marks_thread_read') ? { ...t, enabled: false } : t
  )).map((t) => {
    // One enabled task per routine, as createTask enforces: the first stays enabled, later ones are disabled.
    if (!t.enabled) return t;
    if (!enabledRoutines.has(t.routine)) { enabledRoutines.add(t.routine); return t; }
    normalized.scheduledTasks = (normalized.scheduledTasks ?? 0) + 1;
    return { ...t, enabled: false };
  });
  const taskRuns = keep(taskRun, source.taskRuns, 'taskRuns', dropped);
  const notifications = keep(notification, source.notifications, 'notifications', dropped);
  const draftContexts = keep(draftContext, source.draftContexts, 'draftContexts', dropped);

  const applyProfiles = keep(applyProfile, source.applyProfiles, 'applyProfiles', dropped);
  const applyApplications = keep(applyApplication, source.applyApplications, 'applyApplications', dropped);
  const applyDraftRequests = keep(applyDraftRequest, source.applyDraftRequests, 'applyDraftRequests', dropped);

  const parsedProfile = source.profile === null ? null : profile.safeParse(source.profile);

  return {
    state: {
      ...base,
      profile: parsedProfile && parsedProfile.success ? parsedProfile.data : null,
      campaigns,
      jobs,
      people,
      targets: uniqueTargets,
      interactions,
      approvals,
      variants,
      media: mediaRecords,
      scheduledTasks,
      taskRuns,
      notifications,
      draftContexts,
      applyProfiles,
      applyApplications,
      applyDraftRequests,
      settings: importedSettings(source.settings),
    },
    dropped,
    normalized,
  };
}
