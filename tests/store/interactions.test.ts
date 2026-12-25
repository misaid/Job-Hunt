import { beforeEach, describe, expect, it } from 'vitest';
import { useTempStore } from '../helpers/temp.js';

const tmp = useTempStore(() => clock);
let clock: Date;

beforeEach(() => {
  clock = new Date('2026-10-19T12:00:00.000Z');
});

describe('interactions', () => {
  it('appends with an id, timestamp, and ok outcome by default', () => {
    const interaction = tmp.store.appendInteraction({ type: 'invite_sent', personId: 'per_1', text: 'hi' });
    expect(interaction.id.startsWith('int_')).toBe(true);
    expect(interaction.at).toBe(clock.toISOString());
    expect(interaction.outcome).toBe('ok');
    expect(tmp.store.raw().interactions).toHaveLength(1);
  });

  it('counts only ok interactions inside the window', () => {
    tmp.store.appendInteraction({ type: 'invite_sent', personId: 'per_1' });
    clock = new Date('2026-10-19T13:00:00.000Z');
    tmp.store.appendInteraction({ type: 'invite_sent', personId: 'per_2' });
    tmp.store.appendInteraction({ type: 'invite_sent', personId: 'per_3', outcome: 'error', error: 'boom' });
    const since = new Date('2026-10-19T12:30:00.000Z');
    expect(tmp.store.countInteractions('invite_sent', since)).toBe(1);
    expect(tmp.store.countInteractions('message_sent', since)).toBe(0);
  });

  it('finds the oldest ok interaction in the window for slot calculation', () => {
    tmp.store.appendInteraction({ type: 'invite_sent', personId: 'per_1' });
    clock = new Date('2026-10-19T13:00:00.000Z');
    const second = tmp.store.appendInteraction({ type: 'invite_sent', personId: 'per_2' });
    const oldest = tmp.store.oldestInteractionSince('invite_sent', new Date('2026-10-19T12:00:00.000Z'));
    expect(oldest?.id).not.toBe(second.id);
    expect(oldest?.personId).toBe('per_1');
    expect(tmp.store.oldestInteractionSince('invite_sent', new Date('2026-10-19T12:30:00.000Z'))?.personId).toBe('per_2');
    expect(tmp.store.oldestInteractionSince('invite_sent', new Date('2026-10-20T00:00:00.000Z'))).toBeUndefined();
  });

  it('reports invite state per person and keeps sent message text', () => {
    expect(tmp.store.inviteStateFor('per_1')).toBe('none');
    tmp.store.appendInteraction({ type: 'invite_sent', personId: 'per_1' });
    expect(tmp.store.inviteStateFor('per_1')).toBe('pending');
    tmp.store.appendInteraction({ type: 'accept_detected', personId: 'per_1' });
    expect(tmp.store.inviteStateFor('per_1')).toBe('accepted');
    tmp.store.appendInteraction({ type: 'message_sent', personId: 'per_1', text: 'Hello there' });
    expect(tmp.store.messagesTo('per_1').map((i) => i.text)).toEqual(['Hello there']);
    expect(tmp.store.lastInteractionFor('per_1')?.type).toBe('message_sent');
  });

  it('lists only app sends in messagesTo, which the duplicate check reads: a message sent outside the app is not one', () => {
    tmp.store.appendInteraction({ type: 'message_sent', personId: 'per_1', text: 'Hello there' });
    tmp.store.appendInteraction({ type: 'message_external', personId: 'per_1', text: 'Sent from my phone' });
    expect(tmp.store.messagesTo('per_1').map((i) => i.text)).toEqual(['Hello there']);
    expect(tmp.store.countInteractions('message_sent', new Date(0))).toBe(1);
  });
});
