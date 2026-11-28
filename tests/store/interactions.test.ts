import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';

let dir: string;
let store: Store;
let clock: Date;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  clock = new Date('2026-10-19T12:00:00.000Z');
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('interactions', () => {
  it('appends with an id, timestamp, and ok outcome by default', () => {
    const interaction = store.appendInteraction({ type: 'invite_sent', personId: 'per_1', text: 'hi' });
    expect(interaction.id.startsWith('int_')).toBe(true);
    expect(interaction.at).toBe(clock.toISOString());
    expect(interaction.outcome).toBe('ok');
    expect(store.raw().interactions).toHaveLength(1);
  });

  it('counts only ok interactions inside the window', () => {
    store.appendInteraction({ type: 'invite_sent', personId: 'per_1' });
    clock = new Date('2026-10-19T13:00:00.000Z');
    store.appendInteraction({ type: 'invite_sent', personId: 'per_2' });
    store.appendInteraction({ type: 'invite_sent', personId: 'per_3', outcome: 'error', error: 'boom' });
    const since = new Date('2026-10-19T12:30:00.000Z');
    expect(store.countInteractions('invite_sent', since)).toBe(1);
    expect(store.countInteractions('message_sent', since)).toBe(0);
  });

  it('finds the oldest ok interaction in the window for slot calculation', () => {
    store.appendInteraction({ type: 'invite_sent', personId: 'per_1' });
    clock = new Date('2026-10-19T13:00:00.000Z');
    const second = store.appendInteraction({ type: 'invite_sent', personId: 'per_2' });
    const oldest = store.oldestInteractionSince('invite_sent', new Date('2026-10-19T12:00:00.000Z'));
    expect(oldest?.id).not.toBe(second.id);
    expect(oldest?.personId).toBe('per_1');
    expect(store.oldestInteractionSince('invite_sent', new Date('2026-10-19T12:30:00.000Z'))?.personId).toBe('per_2');
    expect(store.oldestInteractionSince('invite_sent', new Date('2026-10-20T00:00:00.000Z'))).toBeUndefined();
  });

  it('reports invite state per person and keeps sent message text', () => {
    expect(store.inviteStateFor('per_1')).toBe('none');
    store.appendInteraction({ type: 'invite_sent', personId: 'per_1' });
    expect(store.inviteStateFor('per_1')).toBe('pending');
    store.appendInteraction({ type: 'accept_detected', personId: 'per_1' });
    expect(store.inviteStateFor('per_1')).toBe('accepted');
    store.appendInteraction({ type: 'message_sent', personId: 'per_1', text: 'Hello there' });
    expect(store.messagesTo('per_1').map((i) => i.text)).toEqual(['Hello there']);
    expect(store.lastInteractionFor('per_1')?.type).toBe('message_sent');
  });

  it('lists only app sends in messagesTo, which the duplicate check reads: a message sent outside the app is not one', () => {
    store.appendInteraction({ type: 'message_sent', personId: 'per_1', text: 'Hello there' });
    store.appendInteraction({ type: 'message_external', personId: 'per_1', text: 'Sent from my phone' });
    expect(store.messagesTo('per_1').map((i) => i.text)).toEqual(['Hello there']);
    expect(store.countInteractions('message_sent', new Date(0))).toBe(1);
  });
});
