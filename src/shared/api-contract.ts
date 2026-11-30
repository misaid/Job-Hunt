import type { SendHeatmap, ApplicationHeatmap, PipelineRow, AttentionRow, FunnelStep, RatePoint, PacingRow, ScoreHistogram, RungsPayload, CampaignRollup, RateGroup, RateTotals, GroupBy, DurationHistogram } from './analytics-contract.js';
import type { CandidateProfile, InteractionType, ReplySentiment, RoutineName, ScheduledTask, ScoreBreakdown, Settings, TargetStatus, ThreadMessage, VariantStage } from '../types.js';

export interface SummaryPayload {
  generatedAt: string;
  counts: {
    people: number;
    campaigns: number;
    jobsNew: number;
    targets: number;
    /** Delivered send actions (successful invites + messages), not distinct people. */
    sent: number;
    /** Distinct people with at least one delivered send. */
    reached: number;
    invited: number;
    messaged: number;
    accepted: number;
    replied: number;
    acceptRate: number;
    replyRate: number;
    pendingApprovals: number;
  };
  funnel: { steps: FunnelStep[] };
  rungs: RungsPayload;
  pacing: { rows: PacingRow[] };
  scores: ScoreHistogram;
  /** Today's progress against the daily goals in Settings (a goal of 0 means hide the ring). */
  goals: Record<'applied' | 'invites' | 'messages', { value: number; goal: number }>;
  nextInterview: { jobId: string; title: string; company: string; at: string } | null;
  /** Today's estimated tokens (MCP tool traffic plus claude CLI runs) and claude cost; null when nothing was recorded today. */
  usageToday: { tokensEst: number; costUsd: number } | null;
  /** Who holds the shared browser and how many requests queue behind them. */
  browserQueue: BrowserQueueStatus;
}

export interface BrowserQueueStatus {
  holding: string | null;
  waiting: number;
}

export interface JobPayload {
  id: string;
  title: string;
  company: string;
  location: string;
  workplaceType: string;
  url: string;
  postedText: string;
  postedAt: string | null;
  status: string;
  /** The stage a cleared job came from, so the UI can say where Restore will put it. */
  previousStatus: string | null;
  /** ISO time of the next interview for this job, when one is set. */
  interviewAt: string | null;
  /** When the job entered its current stage (ISO), when that is known. */
  stageAt?: string | null;
  /** When the linked campaign says the application went in. */
  appliedAt: string | null;
  mediaKey: string | null;
  /** The campaign linked to this posting when one exists, so the row can open it. */
  campaignId: string | null;
  /** Job fit score (0-100) computed from profile match, shown in the table header. */
  fit: number | null;
  /** Outreach at this job's company, summed across every campaign there (joined by company name). */
  contacted: number;
  accepted: number;
  replied: number;
}

export interface JobDetailPayload {
  job: JobPayload;
  /** Null when no candidate profile is saved. `partial` means no description was available to read skills from. */
  fit: {
    total: number;
    partial: boolean;
    breakdown: { title: number; skills: number; location: number };
    matchedSkills: string[];
    missingSkills: string[];
  } | null;
  description: string;
  campaign: { id: string; company: string; targets: number } | null;
  /** The three highest-scoring contacts in the job's campaign. */
  topContacts: CampaignTargetPayload[];
  /** Every stage the job entered, oldest first, as stored. Read-only. */
  history?: { status: string; at: string }[];
}

export interface JobsPayload {
  jobs: JobPayload[];
}

export interface PersonPayload {
  id: string;
  name: string;
  headline: string;
  company: string;
  profileSlug: string;
  profileUrl: string;
  degree: number | null;
  relationship: string;
  location: string | null;
  score: number | null;
  status: string | null;
  campaignId: string | null;
  /** The role of the best-scoring campaign this person belongs to. */
  campaignRole: string | null;
  /** Company on that campaign, used when the profile itself has no company. */
  campaignCompany: string | null;
  mediaKey: string | null;
  /** When this person was first found by a search, used to sort the roster by date. */
  discoveredAt: string;
}

export interface PeoplePayload {
  people: PersonPayload[];
}

export type CampaignRow = Omit<CampaignRollup, 'companyMediaKey'> & { companyMediaKey: string | null };

export interface CampaignsPayload {
  campaigns: CampaignRow[];
}

export interface CampaignTargetPayload extends PersonPayload {
  personId: string;
  targetUpdatedAt: string;
  /** The campaign job this person's headline fits best; null unless the campaign has two or more jobs. */
  bestJobId: string | null;
}

export interface CampaignDetailPayload {
  campaign: {
    id: string;
    company: string;
    roleTitle: string;
    status: string;
    archivedAt: string | null;
    companyMediaKey: string | null;
    targets: number;
    contacted: number;
    accepted: number;
    replied: number;
    topScore: number | null;
    jobDescription: string;
    jobUrl: string | null;
    companyUrl: string | null;
    /** The saved LinkedIn company id, or null when the next search should resolve it. */
    companyId: string | null;
  };
  /** Jobs at this campaign's company, linked by campaign id or by company name. */
  jobs: JobPayload[];
  targets: CampaignTargetPayload[];
}

export interface PerfPayload {
  funnel: FunnelStep[];
  overTime: RatePoint[];
  groups: { groupBy: GroupBy; groups: RateGroup[]; totals: RateTotals };
  scores: ScoreHistogram;
  pacing: { rows: PacingRow[] };
  timeToAccept: DurationHistogram;
  timeToReply: DurationHistogram;
  heatmap: SendHeatmap;
  /** Applications submitted per weekday over the last four weeks. */
  jobHeatmap: ApplicationHeatmap;
  pipeline: PipelineRow[];
  /** Best-replying campaigns, at most five. */
  leaderboard: CampaignRow[];
  attention: AttentionRow[];
  /** Different people across the attention rows. Smaller than their sum, because one person can be in several. */
  attentionPeople: number;
}

export interface VariantPayload {
  id: string;
  code: string;
  name: string;
  stage: VariantStage;
  template: string;
  /** Null when the variant has never been sent, so there is nothing to roll up. */
  stats: RateGroup | null;
}

export interface VariantsPayload {
  variants: VariantPayload[];
}

export interface NotificationRow {
  id: string;
  message: string;
  createdAt: string;
  taskRunId?: string;
  readAt?: string;
  dismissedAt?: string;
}

/** Unread notifications plus the most recent 20 (read or dismissed included), newest first. */
export interface NotificationsPayload {
  notifications: NotificationRow[];
  counts: { unread: number; total: number };
}

export interface SettingsPayload {
  settings: Settings;
  pacing: { rows: PacingRow[] };
}

export interface PersonCampaignRow {
  campaignId: string;
  company: string;
  roleTitle: string;
  status: TargetStatus;
  score: number;
  variant: string | null;
}

export interface PersonInteractionRow {
  id: string;
  type: InteractionType;
  at: string;
  text: string | null;
  outcome: 'ok' | 'error';
  error: string | null;
  campaignId: string | null;
  /** Links a prepared draft to the send that used it. */
  approvalId: string | null;
  /** The prepared text, read back from the approval so a draft is never blank. */
  draftText: string | null;
  variant: string | null;
  /** For a recorded reply: the sentiment it was logged with. */
  sentiment: 'positive' | 'neutral' | 'negative' | null;
  /** For a message sent outside the app only: whether `at` is the real time of the message. False when the sync could not date it (`at` is then the sync time). */
  dateKnown?: boolean;
  /** For a message sent outside the app only: the id of the synced thread message this record stands for. */
  threadKey?: string;
}

export interface PersonDetailPayload {
  person: PersonPayload;
  scoreBreakdown: ScoreBreakdown | null;
  notes: string | null;
  campaigns: PersonCampaignRow[];
  interactions: PersonInteractionRow[];
  /** The whole conversation from the last time check_replies read it, or null if it never has. */
  thread: { readAt: string; messages: ThreadMessage[]; sentiment: 'positive' | 'neutral' | 'negative' | null } | null;
}

/** No approval: the owner reviews (which creates one) before anything can be sent. */
/** `humanized` is false when the humanizer pass failed: the draft is Claude's raw text and cannot be sent until the owner edits it. */
export interface ReadAndDraftResult { messages: ThreadMessage[]; sentiment: ReplySentiment; draft: string; check: DraftCheck; humanized: boolean }
export interface DraftCheck { ok: boolean; problems: { code: 'EMPTY' | 'FORBIDDEN_CHARACTERS' | 'UNRESOLVED_PLACEHOLDER' | 'TOO_LONG' | 'DUPLICATE' | 'QUIET_HOURS' | 'RATE_LIMITED'; message: string }[]; charCount: number; limit: number }
/** A first-message variant filled for one person: the text, its draft check, and the tokens left for the owner to write. */
/** `humanized` is set only for Claude's personalized text (false: the humanizer pass failed); a plain template fill is the owner's own wording and leaves it out. */
export interface VariantDraftResult { text: string; check: DraftCheck; variantId: string; code: string; unfilled: string[]; humanized?: boolean }
export interface ReviewResult { approvalId: string; text: string; textHash: string; recipient: { personId: string; name: string; profileUrl: string; mediaKey: string | null }; checks: string[] }
export type SendResult = { status: 'sent' | 'ambiguous'; interactionAt: string }
/**
 * What a conversation sync did: how the read matched the stored history, and what it recorded. `refused` is set when a scheduled routine's
 * guarded store refused the sync: nothing was recorded, confirmed or kept, and the counts only describe the read. `newMessages` counts what the
 * read added; in gap mode a window message already present in the kept history (same direction and text) is not counted.
 */
export interface ConversationSyncSummary { refused?: true; anchored: boolean; gap: boolean; newMessages: number; externalSends: number; confirmedSends: number; removed: number }
export interface CheckRepliesResult { newReply: boolean; messageCount: number; sync?: ConversationSyncSummary }
export interface CheckAcceptedResult { newlyConnected: number; stillPending: number; notChecked: number }
export interface CheckInboxResult {
  checked: number; newReplies: { personId: string; name: string }[]; ambiguous: number;
  /** Earlier message sends that ended unconfirmed and the inbox proved were sent. */
  confirmedSends?: { personId: string; name: string }[];
  /** Earlier message sends still unconfirmed: the inbox did not prove them (they stay unknown). */
  stillUnconfirmed?: { personId: string; name: string }[];
}

/** One editable prompt: the text in force, its default, and what the code adds around it (read-only). */
export interface PromptInfo {
  id: string;
  title: string;
  usedFor: string;
  defaultText: string;
  text: string;
  customized: boolean;
  locked: string;
}
export interface PromptsPayload { prompts: PromptInfo[]; maxChars: number }

export type UsageRange = 'today' | '7d' | '30d';
export interface UsagePayload {
  range: UsageRange;
  claude: {
    calls: number;
    /** Claude runs whose four token fields are all zero: an error, a timeout, or an envelope with no usage. */
    noUsage: number;
    inputTokens: number;
    outputTokens: number;
    /** Cache creation plus cache read tokens. */
    cacheTokens: number;
    costUsd: number;
    byPurpose: { purpose: string; calls: number; tokens: number; costUsd: number }[];
  };
  mcp: {
    calls: number;
    sentTokensEst: number;
    returnedTokensEst: number;
    topTools: { tool: string; calls: number; returnedTokensEst: number }[];
    definitionsTokensEst: number | null;
  };
  browser: {
    heldMs: number;
    waitedMs: number;
    slowest: { label: string; count: number; heldMs: number; maxHeldMs: number }[];
  };
  dashboard: { action: string; count: number; errors: number }[];
}

/** One file in the jobhunt folder. `text` is the contents for the short personal files, null for the long ones. */
export interface MeFile {
  name: string;
  /** What the app uses the file for, in a few words. */
  purpose: string;
  bytes: number;
  modifiedAt: string;
  text: string | null;
}

/** Everything the app holds about the owner, read-only. Never carries a key, a token or a cookie. */
export interface MePayload {
  profile: CandidateProfile | null;
  files: MeFile[];
  resumeFiles: string[];
  stored: {
    people: number;
    campaigns: number;
    jobs: number;
    messagesSent: number;
    interactions: number;
    approvals: number;
    variants: number;
    scheduledTasks: number;
    firstActivityAt: string | null;
    lastActivityAt: string | null;
  };
  customPrompts: string[];
  connections: {
    /** Names of the MCP clients with a key. The keys are never returned. */
    mcpClients: string[];
    dashboardToken: boolean;
    /** The saved LinkedIn browser profile (cookies and login) exists on disk. */
    linkedinBrowserProfile: boolean;
  };
  logs: { name: string; bytes: number }[];
  backups: { count: number; bytes: number };
  locations: { data: string; jobhunt: string };
}

/** What a scheduled routine is doing right now, as one word for the task rows. A disabled task, or one with no run yet, is waiting. */
export type ScheduledTaskState = 'running' | 'done' | 'failed' | 'waiting';

/** The newest run of a task, trimmed to what a row says about it. */
export interface ScheduledTaskRun {
  status: 'running' | 'ok' | 'failed' | 'delayed';
  startedAt: string;
  endedAt: string | null;
  /** What the routine reported when it finished, cut to one short line. */
  summary: string | null;
  error: string | null;
  attempt: number;
  /** Set while the run is delayed: when the scheduler tries again. */
  retryAt: string | null;
}

/** One scheduled routine. Read-only: nothing in the dashboard creates, edits or cancels it. */
export interface ScheduledTaskRow {
  id: string;
  routine: RoutineName;
  schedule: ScheduledTask['schedule'];
  enabled: boolean;
  createdBy: string;
  lastRunAt: string | null;
  nextRunAt: string;
  state: ScheduledTaskState;
  /** The newest run, or null when the task has never run. */
  latest: ScheduledTaskRun | null;
  /** Finished runs among the newest `window` runs: `ok` of `total` succeeded (the "12/15" counter). Running and delayed runs are not counted. */
  recent: { ok: number; total: number; window: number };
}

/** `GET /api/scheduled`: every scheduled task from stored state, enabled ones first, soonest next run first. */
export interface ScheduledPayload {
  generatedAt: string;
  tasks: ScheduledTaskRow[];
}

// ---------------------------------------------------------------------------------------------------------
// Dashboard chat (`/api/chat/*`). Plain interfaces, so the web bundle never pulls in the node-only agent code;
// they mirror src/agent/chat/{store,loop,change-log}.ts.

/** Three tool-capable models shown first in Settings. Checked against OpenRouter's live model list on 2026-11-24. */
export const SUGGESTED_CHAT_MODELS: readonly string[] = [
  'anthropic/claude-sonnet-5.5',
  'openai/gpt-6-luna',
  'deepseek/deepseek-v4.1-flash',
];

/** `GET`/`PUT /api/chat/connection`. The key itself is never returned. */
export interface ChatConnectionPayload {
  connected: boolean;
  last4: string | null;
  model: string | null;
  maxSteps: number;
  maxSpendUsd: number;
}

/** `PUT /api/chat/connection` body. `key` is accepted only on the loopback host. */
export interface ChatConnectionUpdate {
  key?: string;
  model?: string | null;
  maxSteps?: number;
  maxSpendUsd?: number;
}

/** `POST /api/chat/connection/test`. */
export type ChatConnectionTestPayload = { ok: true } | { ok: false; reason: string };

export interface ChatModelOption {
  id: string;
  name: string;
  contextLength: number;
  promptPerMillion: number;
  completionPerMillion: number;
  suggested: boolean;
}

/** `GET /api/chat/models`: tool-capable models, the suggested ones first. */
export interface ChatModelsPayload {
  models: ChatModelOption[];
}

export type ChatStopReason = 'done' | 'max_steps' | 'max_spend' | 'model_error' | 'cancelled';

export interface ChatRunSummary {
  runId: string;
  stop: ChatStopReason;
  steps: number;
  spendUsd: number;
  spendEstimated: boolean;
  promptTokens: number;
  completionTokens: number;
  error?: string;
}

/**
 * One event of a run as streamed and stored. Long tool results and arguments are cut for the browser
 * (`truncated: true`); the full text stays in the run's trace file.
 */
export type ChatAgentEvent =
  | { type: 'step'; n: number }
  | { type: 'tool_call'; id: string; name: string; args: unknown; truncated?: true }
  | { type: 'tool_result'; id: string; name: string; ok: boolean; text: string; ms: number; truncated?: true }
  | { type: 'text'; text: string }
  | { type: 'finish'; summary: ChatRunSummary };

export interface ChatModelMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>;
  tool_call_id?: string;
}

export interface ChatTurn {
  id: string;
  at: string;
  role: 'user' | 'assistant';
  text: string;
  events: ChatAgentEvent[];
  /** On an assistant turn: the run's steps, spend, tokens and stop reason. */
  run?: ChatRunSummary;
  modelMessages: ChatModelMessage[];
}

/** `GET /api/chat/chats/:id`, `POST /api/chat/chats` and `PATCH /api/chat/chats/:id`. */
export interface ChatPayload {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  turns: ChatTurn[];
}

export interface ChatListItem {
  id: string;
  title: string;
  updatedAt: string;
  preview: string;
  unreadable?: true;
}

/** `GET /api/chat/chats`: newest first. */
export interface ChatListPayload {
  chats: ChatListItem[];
}

/**
 * One line of the `POST /api/chat/chats/:id/messages` NDJSON stream: the run's events in order, then one
 * `saved` line with the turns written to the chat (also after an early stop), or an `error` line.
 */
export type ChatStreamLine =
  | ChatAgentEvent
  | { type: 'saved'; chatId: string; title: string; turns: ChatTurn[] }
  | { type: 'error'; error: string };

export type ChatRunStatus = 'running' | 'finished' | 'interrupted';

/** A pollable snapshot of one background chat run. Capped events only; the full trace stays on disk. */
export interface ChatRunState {
  chatId: string;
  runId: string;
  status: ChatRunStatus;
  startedAt: string;
  endedAt: string | null;
  /** The user message being answered, so a reopened tab can show it before the saved answer arrives. */
  pendingText: string;
  events: ChatAgentEvent[];
  summary?: ChatRunSummary;
  error?: string;
}

/** `GET /api/chat/runs/active`. */
export interface ChatActiveRunPayload {
  run: { chatId: string; runId: string } | null;
}

/** `POST /api/chat/chats/:chatId/messages`. */
export interface ChatMessageAcceptedPayload {
  chatId: string;
  runId: string;
}

/** `GET /api/chat/chats/:chatId/runs/:runId`. */
export type ChatRunPayload = ChatRunState;

export interface ChatFieldChange {
  path: string;
  before: unknown;
  after: unknown;
}

/** One model-made call from the permanent change log (start and end lines merged). */
export interface ChatChangeEntry {
  callId: string;
  phase: 'start' | 'end';
  at: string;
  chatId: string;
  runId: string;
  model: string;
  tool: string;
  kind: 'draft' | 'write' | 'browser' | 'denied' | 'unknown';
  args: unknown;
  outcome?: 'ok' | 'error' | 'refused';
  reason?: string;
  summary?: string;
  changes?: ChatFieldChange[];
}

/** `GET /api/chat/changes?chatId=`: newest first. */
export interface ChatChangesPayload {
  changes: ChatChangeEntry[];
}
