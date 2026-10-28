import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import { APPROVAL_TTL_MS, consumeApproval, prepareApproval, releaseMessageClaim } from '../../src/domain/approvals.js';

let dir: string;
let store: Store;
let clock: Date;
const T0 = new Date('2026-10-19T12:00:00.000Z');

const payload = { personId: 'per_1', profileSlug: 'dana-reed', note: 'Hi Dana' };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  clock = new Date(T0);
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('approvals', () => {
  it('creates a single-use approval expiring 15 minutes after creation', () => {
    const approval = prepareApproval(store, { kind: 'invite', payload, preview: 'Connect with Dana: "Hi Dana"' }, clock);
    expect(approval.id.startsWith('apr_')).toBe(true);
    expect(new Date(approval.expiresAt).getTime() - new Date(approval.createdAt).getTime()).toBe(APPROVAL_TTL_MS);
    expect(store.listApprovals()).toHaveLength(1);
  });

  it('consumes once and refuses the second use with APPROVAL_USED', () => {
    const approval = prepareApproval(store, { kind: 'invite', payload, preview: 'p' }, clock);
    expect(consumeApproval(store, approval.id, clock).usedAt).toBe(T0.toISOString());
    try {
      consumeApproval(store, approval.id, clock);
      throw new Error('expected a throw');
    } catch (err) {
      expect((err as { code?: string }).code).toBe('APPROVAL_USED');
    }
  });

  it('refuses an expired approval with APPROVAL_EXPIRED', () => {
    const approval = prepareApproval(store, { kind: 'message', payload, preview: 'p' }, clock);
    clock = new Date(T0.getTime() + APPROVAL_TTL_MS + 1);
    try {
      consumeApproval(store, approval.id, clock);
      throw new Error('expected a throw');
    } catch (err) {
      expect((err as { code?: string }).code).toBe('APPROVAL_EXPIRED');
    }
  });

  it('refuses a canceled approval with APPROVAL_CANCELED and leaves it unused', () => {
    const approval = prepareApproval(store, { kind: 'invite', payload, preview: 'p' }, clock);
    store.cancelApproval(approval.id);
    expect(() => consumeApproval(store, approval.id, clock)).toThrow(expect.objectContaining({ code: 'APPROVAL_CANCELED' }));
    expect(store.getApproval(approval.id).usedAt).toBeUndefined();
  });

  it('refuses a message whose text matches one already sent to that person, leaving it unused', () => {
    store.appendInteraction({ type: 'message_sent', personId: 'per_1', text: 'Hello  Dana' });
    const approval = prepareApproval(store, { kind: 'message', payload: { personId: 'per_1', profileSlug: 'dana-reed', text: 'Hello Dana' }, preview: 'p' }, clock);
    expect(() => consumeApproval(store, approval.id, clock)).toThrow(expect.objectContaining({ code: 'DUPLICATE_MESSAGE' }));
    expect(store.getApproval(approval.id).usedAt).toBeUndefined();
  });

  it('counts a consumed message still in flight as claimed until it is released', () => {
    const msg = (text: string) => prepareApproval(store, { kind: 'message', payload: { personId: 'per_1', profileSlug: 'dana-reed', text }, preview: 'p' }, clock);
    const a = msg('Hello Dana');
    const b = msg('Hello Dana');
    const other = msg('Hello Dana');
    consumeApproval(store, a.id, clock);
    expect(() => consumeApproval(store, b.id, clock)).toThrow(expect.objectContaining({ code: 'DUPLICATE_MESSAGE' }));
    expect(store.getApproval(b.id).usedAt).toBeUndefined();
    releaseMessageClaim(a.id);
    // Released without a recorded send (known not sent): the text is free again.
    expect(consumeApproval(store, other.id, clock).usedAt).toBeTruthy();
    releaseMessageClaim(other.id);
  });

  it('refuses an unknown approval with NOT_FOUND', () => {
    try {
      consumeApproval(store, 'apr_nope', clock);
      throw new Error('expected a throw');
    } catch (err) {
      expect((err as { code?: string }).code).toBe('NOT_FOUND');
    }
  });
});
