import fs from 'node:fs';
import type { Deps } from '../deps.js';
import { isQuietHours } from '../domain/pacing.js';
import { pacingStatus, todayRungs } from '../domain/analytics.js';
import { actionLogPath, readActionLog } from './log.js';

const EXPIRING_SOON_MS = 5 * 60_000;
const RECENT = 5;

/** What an agent needs to decide "can I work, and what is broken", read from stored data only. Opens no browser and takes no queue slot. Carries no paths or message text. */
export function healthView(deps: Deps & { session?: { lastCheck?: number; cachedInfo?: { valid?: boolean } } }) {
  const now = deps.now();
  const state = deps.store.raw();
  const nowIso = now.toISOString();
  const soon = new Date(now.getTime() + EXPIRING_SOON_MS).toISOString();
  const live = state.approvals.filter((a) => a.usedAt === undefined && a.canceledAt === undefined && a.expiresAt > nowIso);
  const { rows } = pacingStatus(state, now);
  const left = (cap: number | null, used: number): number | null => (cap === null ? null : Math.max(0, cap - used));
  const invites = rows.find((r) => r.kind === 'invite');
  const messages = rows.find((r) => r.kind === 'message');
  const lastCheck = deps.session?.lastCheck;
  const failedRuns = state.taskRuns
    .filter((run) => run.status === 'failed')
    .sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))
    .slice(0, RECENT)
    .map((run) => ({
      at: run.endedAt ?? run.startedAt,
      routine: state.scheduledTasks.find((task) => task.id === run.taskId)?.routine ?? null,
      ...(run.error === undefined ? {} : { error: run.error.slice(0, 200) }),
    }));
  let dataDirWritable = true;
  try { fs.accessSync(deps.config.dataDir, fs.constants.W_OK); } catch { dataDirWritable = false; }
  let recentActionErrors: Array<{ at: string; tool: string; code: string | null }> = [];
  try {
    recentActionErrors = readActionLog(actionLogPath(deps.config))
      .filter((entry) => entry.outcome === 'error')
      .slice(-RECENT)
      .reverse()
      .map((entry) => ({ at: entry.at, tool: entry.tool, code: entry.code ?? null }));
  } catch { /* an unreadable log is not a status failure */ }
  return {
    stateVersion: state.version,
    dataDirWritable,
    // The cached answer from the last session check; this never launches or touches the browser.
    session: {
      lastCheckedAt: lastCheck === undefined ? null : new Date(lastCheck).toISOString(),
      lastValid: deps.session?.cachedInfo?.valid ?? null,
    },
    pendingApprovals: live.length,
    approvalsExpiringSoon: live.filter((a) => a.expiresAt <= soon).length,
    pendingDrafts: todayRungs(state, now).groups.find((g) => g.rung === 'drafted_unsent')?.entries.length ?? 0,
    capsLeft: {
      invitesToday: invites ? left(invites.dailyCap, invites.today) : null,
      invitesWeek: invites ? left(invites.weeklyCap, invites.week) : null,
      messagesToday: messages ? left(messages.dailyCap, messages.today) : null,
      quietHoursActive: isQuietHours(state.settings, now),
    },
    scheduler: {
      enabledTasks: state.scheduledTasks.filter((task) => task.enabled).length,
      lastRunErrors: failedRuns,
    },
    recentActionErrors,
  };
}
