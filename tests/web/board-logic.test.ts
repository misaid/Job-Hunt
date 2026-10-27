import { describe, expect, it } from 'vitest';
import {
  STAGES, applyStageChange, clearedJobs, dropTarget, fitTone, groupByStage, nextStage,
} from '@/lib/board';
import type { JobPayload } from '../../src/shared/api-contract';

const job = (id: string, status: string, over: Partial<JobPayload> = {}): JobPayload => ({
  id, title: `Job ${id}`, company: 'Acme', location: '', workplaceType: 'remote', url: '', postedText: '',
  postedAt: '2026-10-01T00:00:00.000Z', status, previousStatus: null, appliedAt: null, mediaKey: null,
  campaignId: null, fit: 60, contacted: 0, accepted: 0, replied: 0, ...over,
});

describe('groupByStage', () => {
  it('has the four board columns in order', () => {
    expect(STAGES.map((s) => s.name)).toEqual(['Applied', 'Phone screen', 'Onsite', 'Offer']);
  });

  it('buckets jobs by stage and leaves out new, rejected, and cleared jobs', () => {
    const groups = groupByStage([job('a', 'applied'), job('b', 'offer'), job('c', 'new'), job('d', 'rejected'), job('e', 'skipped')]);
    expect(groups.applied.map((j) => j.id)).toEqual(['a']);
    expect(groups.offer.map((j) => j.id)).toEqual(['b']);
    expect(groups.phone_screen).toEqual([]);
    expect(groups.onsite).toEqual([]);
  });

  it('sorts each column newest application first, falling back to the posted date', () => {
    const groups = groupByStage([
      job('old', 'applied', { appliedAt: '2026-10-01T00:00:00.000Z' }),
      job('new', 'applied', { appliedAt: '2026-10-09T00:00:00.000Z' }),
      job('posted', 'applied', { appliedAt: null, postedAt: '2026-10-05T00:00:00.000Z' }),
      job('none', 'applied', { appliedAt: null, postedAt: null }),
    ]);
    expect(groups.applied.map((j) => j.id)).toEqual(['new', 'posted', 'old', 'none']);
  });
});

describe('clearedJobs', () => {
  it('lists only cleared jobs', () => {
    expect(clearedJobs([job('a', 'applied'), job('b', 'skipped')]).map((j) => j.id)).toEqual(['b']);
  });
});

describe('nextStage', () => {
  it('advances one stage and stops at offer', () => {
    expect(nextStage('applied')).toBe('phone_screen');
    expect(nextStage('onsite')).toBe('offer');
    expect(nextStage('offer')).toBeNull();
    expect(nextStage('skipped')).toBeNull();
  });
});

describe('dropTarget', () => {
  const el = (stage?: string) => ({ dataset: stage === undefined ? {} : { stage } });

  it('finds the first column under the pointer', () => {
    expect(dropTarget([el(), el('onsite'), el('offer')], 'applied')).toBe('onsite');
  });

  it('returns null when no column is under the pointer', () => {
    expect(dropTarget([el(), el()], 'applied')).toBeNull();
  });

  it('returns null for same stage', () => {
    expect(dropTarget([el('applied')], 'applied')).toBeNull();
  });

  it('ignores a stage name the board does not have', () => {
    expect(dropTarget([el('bogus')], 'applied')).toBeNull();
  });
});

describe('applyStageChange', () => {
  it('returns a new list with only that job moved', () => {
    const before = [job('a', 'applied'), job('b', 'applied')];
    const after = applyStageChange(before, 'a', 'onsite');
    expect(after.map((j) => j.status)).toEqual(['onsite', 'applied']);
    expect(before[0]?.status).toBe('applied');
  });

  it('remembers the old stage when clearing and forgets it when moving on', () => {
    const cleared = applyStageChange([job('a', 'onsite')], 'a', 'skipped');
    expect(cleared[0]).toMatchObject({ status: 'skipped', previousStatus: 'onsite' });
    expect(applyStageChange(cleared, 'a', 'offer')[0]?.previousStatus).toBeNull();
  });
});

describe('fitTone', () => {
  it('maps fit to a tone', () => {
    expect(fitTone(80)).toBe('mint');
    expect(fitTone(75)).toBe('mint');
    expect(fitTone(50)).toBe('sun');
    expect(fitTone(49)).toBe('coral');
    expect(fitTone(null)).toBe('mute');
  });
});
