import { beforeEach, describe, expect, it } from 'vitest';
import { useTempStore } from '../helpers/temp.js';

const tmp = useTempStore(() => clock);
let clock: Date;
beforeEach(() => {
  clock = new Date('2026-10-26T12:00:00Z');
});

describe('approval pruning', () => {
  const base = { kind: 'message' as const, payload: { personId: 'per_1', profileSlug: 'dana', text: 'hi there' }, preview: 'p' };

  it('drops long-canceled approvals when a new one is made, and keeps unused, used and recent ones', () => {
    const old = tmp.store.createApproval(base);
    const oldCanceled = tmp.store.createApproval(base);
    tmp.store.cancelApproval(oldCanceled.id);
    const used = tmp.store.createApproval(base);
    tmp.store.update(() => { tmp.store.getApproval(used.id).usedAt = clock.toISOString(); });

    clock = new Date('2026-11-10T12:00:00Z'); // two weeks later
    const recentOne = tmp.store.createApproval(base);
    clock = new Date('2026-11-10T13:00:00Z');
    const fresh = tmp.store.createApproval(base);

    const ids = tmp.store.listApprovals().map((a) => a.id);
    expect(ids).toContain(old.id);
    expect(ids).not.toContain(oldCanceled.id);
    expect(ids).toContain(used.id);
    expect(ids).toContain(recentOne.id);
    expect(ids).toContain(fresh.id);
  });
});
