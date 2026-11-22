import { describe, expect, it } from 'vitest';
import {
  STAGES, STALE_APPLIED_DAYS, applyStageChange, stageAge, clearedJobs, createWriteTracker, dropTarget, fitTone, groupByStage, nextStage, stageTimeline,
} from '@/lib/board';
import type { JobPayload } from '../../src/shared/api-contract';

const job = (id: string, status: string, over: Partial<JobPayload> = {}): JobPayload => ({
  id, title: `Job ${id}`, company: 'Acme', location: '', workplaceType: 'remote', url: '', postedText: '',
  postedAt: '2026-10-01T00:00:00.000Z', status, previousStatus: null, interviewAt: null, appliedAt: null, mediaKey: null,
  campaignId: null, fit: 60, contacted: 0, accepted: 0, replied: 0, ...over,
});

describe('groupByStage', () => {
  it('has the five board columns in order', () => {
    expect(STAGES.map((s) => s.name)).toEqual(['Campaign started', 'Applied', 'Phone screen', 'Onsite', 'Offer']);
  });

  it('buckets jobs by stage and leaves out new, rejected, and cleared jobs', () => {
    const groups = groupByStage([job('a', 'applied'), job('b', 'offer'), job('c', 'new'), job('d', 'rejected'), job('e', 'skipped')]);
    expect(groups.applied.map((j) => j.id)).toEqual(['a']);
    expect(groups.offer.map((j) => j.id)).toEqual(['b']);
    expect(groups.phone_screen).toEqual([]);
    expect(groups.onsite).toEqual([]);
  });

  it('groupByStage puts campaign_started jobs in their own first column', () => {
    const groups = groupByStage([job('a', 'campaign_started'), job('b', 'applied')]);
    expect(Object.keys(groups)[0]).toBe('campaign_started');
    expect(groups.campaign_started.map((j) => j.id)).toEqual(['a']);
    expect(groups.applied.map((j) => j.id)).toEqual(['b']);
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
  it('lists cleared applications, not postings skipped during search', () => {
    const jobs = [
      job('a', 'applied'),
      job('b', 'skipped', { previousStatus: 'onsite' }),
      job('legacy', 'skipped', { previousStatus: null }),
      job('triage', 'skipped', { previousStatus: 'new' }),
    ];
    expect(clearedJobs(jobs).map((j) => j.id)).toEqual(['b']);
  });
});

describe('createWriteTracker', () => {
  it('runs writes for one job in the order they were started', async () => {
    const tracker = createWriteTracker();
    const order: string[] = [];
    const slow = tracker.begin('a').run(async () => { await new Promise((r) => setTimeout(r, 20)); order.push('first'); });
    const fast = tracker.begin('a').run(async () => { order.push('second'); });
    await Promise.all([slow, fast]);
    expect(order).toEqual(['first', 'second']);
  });

  it('only the most recent write for a job counts as latest', () => {
    const tracker = createWriteTracker();
    const first = tracker.begin('a');
    const second = tracker.begin('a');
    const other = tracker.begin('b');
    expect([first.isLatest(), second.isLatest(), other.isLatest()]).toEqual([false, true, true]);
  });

  it('keeps going after a failed write', async () => {
    const tracker = createWriteTracker();
    await expect(tracker.begin('a').run(async () => { throw new Error('nope'); })).rejects.toThrow('nope');
    await expect(tracker.begin('a').run(async () => 'ok')).resolves.toBe('ok');
  });
});

describe('nextStage', () => {
  it('advances one stage and stops at offer', () => {
    expect(nextStage('campaign_started')).toBe('applied');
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
    expect(fitTone(60)).toBe('mint');
    expect(fitTone(59)).toBe('sun');
    expect(fitTone(30)).toBe('sun');
    expect(fitTone(29)).toBe('mute');
    expect(fitTone(0)).toBe('mute');
    expect(fitTone(null)).toBe('mute');
  });
});

describe('stageAge', () => {
  const NOW = new Date('2026-11-12T12:00:00.000Z');
  const daysAgo = (n: number): string => new Date(NOW.getTime() - n * 86_400_000).toISOString();

  it('says how long an application has had no reply, and turns stale at the threshold', () => {
    expect(stageAge(job('a', 'applied', { stageAt: daysAgo(12) }), NOW)).toEqual({ days: 12, text: 'Applied · 12 days, no reply', stale: true });
    expect(stageAge(job('a', 'applied', { stageAt: daysAgo(STALE_APPLIED_DAYS - 1) }), NOW)?.stale).toBe(false);
    expect(stageAge(job('a', 'applied', { stageAt: daysAgo(1) }), NOW)?.text).toBe('Applied · 1 day, no reply');
  });

  it('is not stale once someone at the company has replied', () => {
    expect(stageAge(job('a', 'applied', { stageAt: daysAgo(20), replied: 1 }), NOW)).toEqual({ days: 20, text: 'Applied · 20 days', stale: false });
  });

  it('falls back to the application date, and says nothing when no date is known or the stage is not aged', () => {
    expect(stageAge(job('a', 'applied', { appliedAt: daysAgo(4) }), NOW)?.days).toBe(4);
    expect(stageAge(job('a', 'applied'), NOW)).toBeNull();
    expect(stageAge(job('a', 'offer', { stageAt: daysAgo(30) }), NOW)).toBeNull();
    expect(stageAge(job('a', 'phone_screen', { stageAt: daysAgo(30) }), NOW)).toEqual({ days: 30, text: 'Phone screen · 30 days', stale: false });
  });
});

describe('stageTimeline', () => {
  const NOW = new Date('2026-11-12T12:00:00.000Z');
  it('lasts each stage until the next entry and the last until now', () => {
    const segments = stageTimeline([
      { status: 'phone_screen', at: '2026-11-01T12:00:00.000Z' },
      { status: 'applied', at: '2026-10-22T12:00:00.000Z' },
    ], NOW);
    expect(segments.map((s) => [s.label, s.days])).toEqual([['Applied', 10], ['Phone screen', 11]]);
    expect(segments.reduce((sum, s) => sum + s.share, 0)).toBeCloseTo(1);
  });
  it('hides a reject and Undo, so the stage reads as unbroken', () => {
    const segments = stageTimeline([
      { status: 'applied', at: '2026-10-22T12:00:00.000Z' },
      { status: 'rejected', at: '2026-11-10T12:00:00.000Z' },
      { status: 'applied', at: '2026-11-10T12:01:00.000Z' },
    ], NOW);
    expect(segments.map((s) => [s.label, s.at])).toEqual([['Applied', '2026-10-22T12:00:00.000Z']]);
    expect(segments[0]?.days).toBe(21);
  });
  it('is empty without history and ignores unreadable dates', () => {
    expect(stageTimeline([], NOW)).toEqual([]);
    expect(stageTimeline([{ status: 'applied', at: 'soon' }], NOW)).toEqual([]);
  });
});
