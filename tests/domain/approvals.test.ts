import { beforeEach, describe, expect, it } from 'vitest';
import { consumeApproval, prepareApproval, releaseMessageClaim } from '../../src/domain/approvals.js';
import { useTempStore } from '../helpers/temp.js';

const tmp = useTempStore(() => clock);
let clock: Date;
const T0 = new Date('2026-10-19T12:00:00.000Z');

const payload = { personId: 'per_1', profileSlug: 'dana-reed', note: 'Hi Dana' };

beforeEach(() => {
  clock = new Date(T0);
});

describe('approvals', () => {
  it('creates a single-use approval with no expiry', () => {
    const approval = prepareApproval(tmp.store, { kind: 'invite', payload, preview: 'Connect with Dana: "Hi Dana"' });
    expect(approval.id.startsWith('apr_')).toBe(true);
    expect('expiresAt' in approval).toBe(false);
    expect(tmp.store.listApprovals()).toHaveLength(1);
  });

  it('consumes once and refuses the second use with APPROVAL_USED', () => {
    const approval = prepareApproval(tmp.store, { kind: 'invite', payload, preview: 'p' });
    expect(consumeApproval(tmp.store, approval.id, clock).usedAt).toBe(T0.toISOString());
    try {
      consumeApproval(tmp.store, approval.id, clock);
      throw new Error('expected a throw');
    } catch (err) {
      expect((err as { code?: string }).code).toBe('APPROVAL_USED');
    }
  });

  it('still consumes an approval a week after it was prepared', () => {
    const approval = prepareApproval(tmp.store, { kind: 'message', payload, preview: 'p' });
    clock = new Date(T0.getTime() + 7 * 24 * 60 * 60 * 1000);
    expect(consumeApproval(tmp.store, approval.id, clock).usedAt).toBe(clock.toISOString());
  });

  it('refuses a canceled approval with APPROVAL_CANCELED and leaves it unused', () => {
    const approval = prepareApproval(tmp.store, { kind: 'invite', payload, preview: 'p' });
    tmp.store.cancelApproval(approval.id);
    expect(() => consumeApproval(tmp.store, approval.id, clock)).toThrow(expect.objectContaining({ code: 'APPROVAL_CANCELED' }));
    expect(tmp.store.getApproval(approval.id).usedAt).toBeUndefined();
  });

  it('refuses a message whose text matches one already sent to that person, leaving it unused', () => {
    tmp.store.appendInteraction({ type: 'message_sent', personId: 'per_1', text: 'Hello  Dana' });
    const approval = prepareApproval(tmp.store, { kind: 'message', payload: { personId: 'per_1', profileSlug: 'dana-reed', text: 'Hello Dana' }, preview: 'p' });
    expect(() => consumeApproval(tmp.store, approval.id, clock)).toThrow(expect.objectContaining({ code: 'DUPLICATE_MESSAGE' }));
    expect(tmp.store.getApproval(approval.id).usedAt).toBeUndefined();
  });

  it('counts a consumed message still in flight as claimed until it is released', () => {
    const msg = (text: string) => prepareApproval(tmp.store, { kind: 'message', payload: { personId: 'per_1', profileSlug: 'dana-reed', text }, preview: 'p' });
    const a = msg('Hello Dana');
    const b = msg('Hello Dana');
    const other = msg('Hello Dana');
    consumeApproval(tmp.store, a.id, clock);
    expect(() => consumeApproval(tmp.store, b.id, clock)).toThrow(expect.objectContaining({ code: 'DUPLICATE_MESSAGE' }));
    expect(tmp.store.getApproval(b.id).usedAt).toBeUndefined();
    releaseMessageClaim(a.id);
    // Released without a recorded send (known not sent): the text is free again.
    expect(consumeApproval(tmp.store, other.id, clock).usedAt).toBeTruthy();
    releaseMessageClaim(other.id);
  });

  it('refuses an unknown approval with NOT_FOUND', () => {
    try {
      consumeApproval(tmp.store, 'apr_nope', clock);
      throw new Error('expected a throw');
    } catch (err) {
      expect((err as { code?: string }).code).toBe('NOT_FOUND');
    }
  });
});
