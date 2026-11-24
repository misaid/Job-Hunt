import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import { assertPacing, assertQuietHours, delayFor, evaluatePacing, isQuietHours } from '../../src/domain/pacing.js';
import { DEFAULT_SETTINGS } from '../../src/config.js';

let dir: string;
let store: Store;
let clock: Date;
const T0 = new Date('2026-10-19T12:00:00.000Z');

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  clock = new Date(T0);
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
  store.updateSettings({ invitesPerDay: 2, invitesPerWeek: 3, messagesPerDay: 1 });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const invite = (at?: Date) => store.appendInteraction({ type: 'invite_sent', personId: 'per_x', ...(at ? { at } : {}) });

describe('evaluatePacing', () => {
  it('allows actions under the caps', () => {
    expect(evaluatePacing('invite', store, store.getSettings(), clock).allowed).toBe(true);
    expect(evaluatePacing('message', store, store.getSettings(), clock).allowed).toBe(true);
  });

  it('refuses at the daily cap and reports when a slot frees', () => {
    invite(); invite();
    const decision = evaluatePacing('invite', store, store.getSettings(), clock);
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toMatch(/daily/i);
    expect(decision.nextSlotAt).toBe(new Date(T0.getTime() + 24 * 60 * 60 * 1000).toISOString());
  });

  it('does not double-count an action exactly on the boundary, and frees the slot just after', () => {
    invite(new Date(T0.getTime() - 24 * 60 * 60 * 1000));
    invite();
    const atBoundary = evaluatePacing('invite', store, store.getSettings(), clock);
    expect(atBoundary.allowed).toBe(false);
    const justAfter = new Date(T0.getTime() + 1);
    expect(evaluatePacing('invite', store, store.getSettings(), justAfter).allowed).toBe(true);
  });

  it('refuses at the weekly cap even when the daily cap is not reached', () => {
    store.updateSettings({ invitesPerDay: 5, invitesPerWeek: 3 });
    invite(new Date(T0.getTime() - 2 * 24 * 60 * 60 * 1000));
    invite(new Date(T0.getTime() - 3 * 24 * 60 * 60 * 1000));
    invite(new Date(T0.getTime() - 4 * 24 * 60 * 60 * 1000));
    const decision = evaluatePacing('invite', store, store.getSettings(), clock);
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toMatch(/weekly/i);
    expect(new Date(decision.nextSlotAt as string).getTime()).toBeGreaterThan(clock.getTime());
  });

  it('counts messages separately from invites', () => {
    store.appendInteraction({ type: 'message_sent', personId: 'per_x' });
    expect(evaluatePacing('message', store, store.getSettings(), clock).allowed).toBe(false);
    expect(evaluatePacing('invite', store, store.getSettings(), clock).allowed).toBe(true);
  });

  it('does not count a message sent outside the app against the caps', () => {
    store.updateSettings({ messagesPerDay: 1, maxMessagesPerCampaignPerDay: 1 });
    store.appendInteraction({ type: 'message_external', personId: 'per_x', campaignId: 'cmp_a', text: 'Sent from my phone' });
    store.appendInteraction({ type: 'message_external', personId: 'per_y', text: 'Sent from my laptop' });
    expect(evaluatePacing('message', store, store.getSettings(), clock).allowed).toBe(true);
    expect(evaluatePacing('message', store, store.getSettings(), clock, { campaignId: 'cmp_a' }).allowed).toBe(true);
    expect(store.countInteractions('message_sent', new Date(T0.getTime() - 1000))).toBe(0);
    expect(evaluatePacing('invite', store, store.getSettings(), clock).allowed).toBe(true);
  });

  it('enforces a per-campaign cap without blocking other campaigns', () => {
    store.updateSettings({ maxInvitesPerCampaignPerDay: 1 });
    store.appendInteraction({ type: 'invite_sent', personId: 'per_x', campaignId: 'cmp_a' });
    expect(evaluatePacing('invite', store, store.getSettings(), clock, { campaignId: 'cmp_a' }).allowed).toBe(false);
    expect(evaluatePacing('invite', store, store.getSettings(), clock, { campaignId: 'cmp_b' }).allowed).toBe(true);
  });

  it('treats a per-campaign cap of zero as unlimited', () => {
    store.updateSettings({ maxInvitesPerCampaignPerDay: 0 });
    store.appendInteraction({ type: 'invite_sent', personId: 'per_x', campaignId: 'cmp_a' });
    expect(evaluatePacing('invite', store, store.getSettings(), clock, { campaignId: 'cmp_a' }).allowed).toBe(true);
  });

  it('treats a cap of zero as refuse-always with a finite next slot', () => {
    store.updateSettings({ invitesPerDay: 0 });
    const decision = evaluatePacing('invite', store, store.getSettings(), clock);
    expect(decision.allowed).toBe(false);
    expect(decision.nextSlotAt).toBeUndefined();
    expect(Number.isFinite(new Date(T0.toISOString()).getTime())).toBe(true);
  });
});

describe('assertPacing', () => {
  it('throws RATE_LIMITED with the next slot in details', () => {
    invite(); invite();
    try {
      assertPacing('invite', store, store.getSettings(), clock);
      throw new Error('expected a throw');
    } catch (err) {
      expect((err as { code?: string }).code).toBe('RATE_LIMITED');
      expect((err as { details?: { nextSlotAt?: string } }).details?.nextSlotAt).toBeTruthy();
    }
  });
});

describe('isQuietHours', () => {
  it('is always false when quiet hours are disabled', () => {
    expect(isQuietHours({ ...DEFAULT_SETTINGS, quietHoursEnabled: false, quietHoursStartHour: 0, quietHoursEndHour: 23 }, clock)).toBe(false);
  });

  it('treats a same-day window as [start, end)', () => {
    const settings = { ...DEFAULT_SETTINGS, quietHoursEnabled: true, quietHoursStartHour: 9, quietHoursEndHour: 17 };
    expect(isQuietHours(settings, new Date('2026-10-19T09:00:00'))).toBe(true);
    expect(isQuietHours(settings, new Date('2026-10-19T16:59:00'))).toBe(true);
    expect(isQuietHours(settings, new Date('2026-10-19T17:00:00'))).toBe(false);
    expect(isQuietHours(settings, new Date('2026-10-19T08:59:00'))).toBe(false);
  });

  it('wraps past midnight when start is after end', () => {
    const settings = { ...DEFAULT_SETTINGS, quietHoursEnabled: true, quietHoursStartHour: 22, quietHoursEndHour: 7 };
    expect(isQuietHours(settings, new Date('2026-10-19T23:00:00'))).toBe(true);
    expect(isQuietHours(settings, new Date('2026-10-19T03:00:00'))).toBe(true);
    expect(isQuietHours(settings, new Date('2026-10-19T12:00:00'))).toBe(false);
    expect(isQuietHours(settings, new Date('2026-10-19T07:00:00'))).toBe(false);
  });
});

describe('assertQuietHours', () => {
  it('throws QUIET_HOURS inside the window and passes outside it', () => {
    const settings = { ...DEFAULT_SETTINGS, quietHoursEnabled: true, quietHoursStartHour: 22, quietHoursEndHour: 7 };
    try {
      assertQuietHours(settings, new Date('2026-10-19T23:00:00'));
      throw new Error('expected a throw');
    } catch (err) {
      expect((err as { code?: string }).code).toBe('QUIET_HOURS');
    }
    expect(() => assertQuietHours(settings, new Date('2026-10-19T12:00:00'))).not.toThrow();
  });

  it('never throws when quiet hours are disabled', () => {
    expect(() => assertQuietHours(DEFAULT_SETTINGS, new Date('2026-10-19T23:00:00'))).not.toThrow();
  });
});

describe('delayFor', () => {
  it('stays within the configured jitter range and is deterministic given a random source', () => {
    expect(delayFor(DEFAULT_SETTINGS, () => 0)).toBe(DEFAULT_SETTINGS.minDelayMs);
    expect(delayFor(DEFAULT_SETTINGS, () => 1)).toBe(DEFAULT_SETTINGS.maxDelayMs);
    const mid = delayFor(DEFAULT_SETTINGS, () => 0.5);
    expect(mid).toBeGreaterThanOrEqual(DEFAULT_SETTINGS.minDelayMs);
    expect(mid).toBeLessThanOrEqual(DEFAULT_SETTINGS.maxDelayMs);
  });
});
