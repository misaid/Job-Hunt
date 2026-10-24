import { DAY_MS, WEEK_MS } from '../config.js';
import { AppError } from '../errors.js';
import type { Settings } from '../types.js';

export type PacingKind = 'invite' | 'message';

export interface PacingDecision {
  allowed: boolean;
  nextSlotAt?: string;
  reason?: string;
}

export interface Counter {
  countInteractions(type: 'invite_sent' | 'message_sent', since: Date): number;
  oldestInteractionSince(type: 'invite_sent' | 'message_sent', since: Date): { at: string } | undefined;
}

const LIMITS: Record<PacingKind, { daily: keyof Settings; weekly?: keyof Settings; type: 'invite_sent' | 'message_sent'; label: string }> = {
  invite: { daily: 'invitesPerDay', weekly: 'invitesPerWeek', type: 'invite_sent', label: 'connection requests' },
  message: { daily: 'messagesPerDay', type: 'message_sent', label: 'messages' },
};

function windowDecision(
  counter: Counter,
  type: 'invite_sent' | 'message_sent',
  cap: number,
  windowMs: number,
  now: Date,
  label: 'daily' | 'weekly',
): PacingDecision {
  if (cap <= 0) {
    return { allowed: false, reason: `${label} cap is set to 0 for this server` };
  }
  const since = new Date(now.getTime() - windowMs);
  const count = counter.countInteractions(type, since);
  if (count < cap) return { allowed: true };
  const oldest = counter.oldestInteractionSince(type, since);
  const nextSlotAt = oldest ? new Date(new Date(oldest.at).getTime() + windowMs).toISOString() : undefined;
  const window = label === 'daily' ? 'daily' : 'weekly';
  return {
    allowed: false,
    ...(nextSlotAt ? { nextSlotAt } : {}),
    reason: `${window} cap of ${cap} reached`,
  };
}

export function evaluatePacing(kind: PacingKind, counter: Counter, settings: Settings, now: Date): PacingDecision {
  const limits = LIMITS[kind];
  const daily = windowDecision(counter, limits.type, settings[limits.daily] as number, DAY_MS, now, 'daily');
  if (!daily.allowed) return daily;
  if (limits.weekly) {
    const weekly = windowDecision(counter, limits.type, settings[limits.weekly] as number, WEEK_MS, now, 'weekly');
    if (!weekly.allowed) return weekly;
  }
  return { allowed: true };
}

export function assertPacing(kind: PacingKind, counter: Counter, settings: Settings, now: Date): void {
  const decision = evaluatePacing(kind, counter, settings, now);
  if (decision.allowed) return;
  const when = decision.nextSlotAt
    ? `The next ${kind === 'invite' ? 'connection request' : 'message'} slot opens at ${decision.nextSlotAt}.`
    : 'No slot will open until the cap is raised.';
  throw new AppError(
    'RATE_LIMITED',
    `${decision.reason ?? 'pacing cap reached'} for ${LIMITS[kind].label}`,
    `${when} Pace is deliberately conservative; raise it with update_settings only if you accept the account risk.`,
    { kind, ...(decision.nextSlotAt ? { nextSlotAt: decision.nextSlotAt } : {}) },
  );
}

/** Hour-of-day (local time) window check. A start after the end wraps past midnight. */
export function isQuietHours(settings: Settings, now: Date): boolean {
  if (!settings.quietHoursEnabled) return false;
  const hour = now.getHours();
  const { quietHoursStartHour: start, quietHoursEndHour: end } = settings;
  if (start === end) return true;
  if (start < end) return hour >= start && hour < end;
  return hour >= start || hour < end;
}

export function assertQuietHours(settings: Settings, now: Date): void {
  if (!isQuietHours(settings, now)) return;
  const { quietHoursStartHour: start, quietHoursEndHour: end } = settings;
  throw new AppError(
    'QUIET_HOURS',
    `sending is paused during quiet hours (${start}:00–${end}:00 local time)`,
    'Wait until quiet hours end, or disable quietHoursEnabled via update_settings if you accept sending at this hour.',
    { quietHoursStartHour: start, quietHoursEndHour: end },
  );
}

export function delayFor(settings: Settings, random: () => number): number {
  const span = Math.max(0, settings.maxDelayMs - settings.minDelayMs);
  return Math.round(settings.minDelayMs + random() * span);
}

export async function awaitDelay(
  settings: Settings,
  sleep: (ms: number) => Promise<void>,
  random: () => number = Math.random,
): Promise<number> {
  const ms = delayFor(settings, random);
  await sleep(ms);
  return ms;
}
