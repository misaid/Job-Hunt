import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { SqliteStateStore } from '../../src/store/sqlite-state.js';
import { Store } from '../../src/store/repository.js';
import { DAY_MS } from '../../src/config.js';
import { isContextStale, refreshPersonContext } from '../../src/domain/context.js';
import { AppError } from '../../src/errors.js';
import type { Deps } from '../../src/deps.js';
import type { EmploymentContext, Person, RecentPostContext } from '../../src/types.js';
import { useTempStore } from '../helpers/temp.js';
import { testDeps } from '../helpers/deps.js';

const NOW = new Date('2026-11-05T12:00:00.000Z');
const emp = (title: string, at = NOW.toISOString()): EmploymentContext => ({ currentTitle: title, currentCompany: 'Acme', observedAt: at });
const post = (n: number): RecentPostContext => ({ postUrl: `https://www.linkedin.com/feed/update/urn:li:activity:${n}/`, text: `post ${n}`, observedAt: NOW.toISOString() });

describe('isContextStale', () => {
  const base = { } as Person;
  it('is stale when never refreshed', () => expect(isContextStale(base, NOW)).toBe(true));
  it('is fresh just inside the max age and exactly at it', () => {
    expect(isContextStale({ contextRefreshedAt: new Date(NOW.getTime() - 7 * DAY_MS + 1).toISOString() } as Person, NOW)).toBe(false);
    expect(isContextStale({ contextRefreshedAt: new Date(NOW.getTime() - 7 * DAY_MS).toISOString() } as Person, NOW)).toBe(false);
  });
  it('is stale past the max age', () => {
    expect(isContextStale({ contextRefreshedAt: new Date(NOW.getTime() - 7 * DAY_MS - 1).toISOString() } as Person, NOW)).toBe(true);
  });
  it('honours a custom max age', () => {
    expect(isContextStale({ contextRefreshedAt: new Date(NOW.getTime() - 2 * DAY_MS).toISOString() } as Person, NOW, DAY_MS)).toBe(true);
  });
  it('treats an invalid or future timestamp as stale', () => {
    expect(isContextStale({ contextRefreshedAt: 'not a date' } as Person, NOW)).toBe(true);
    expect(isContextStale({ contextRefreshedAt: new Date(NOW.getTime() + 1000).toISOString() } as Person, NOW)).toBe(true);
  });
});

describe('person context', () => {
  const tmp = useTempStore(() => clock);
  let clock: Date;
  let personId: string;
  let reads: Array<{ slug: string; opts: { postLimit: number } }>;
  let next: () => Promise<{ employment: EmploymentContext | null; posts: RecentPostContext[] }>;
  let deps: Deps;

  beforeEach(() => {
    clock = new Date(NOW);
    personId = tmp.store.upsertPerson({
      profileSlug: 'dana-reed', name: 'Dana Reed', headline: 'Eng', company: 'Acme',
      profileUrl: 'https://www.linkedin.com/in/dana-reed/', degree: 2, relationship: 'none',
    }).id;
    reads = [];
    next = async () => ({ employment: emp('Staff Engineer'), posts: [post(1)] });
    deps = testDeps({
      store: tmp.store,
      browser: { getProfileContext: async (slug: string, opts: { postLimit: number }) => { reads.push({ slug, opts }); return next(); } },
      now: () => clock,
    });
  });

  it('fresh context is not re-read', async () => {
    await refreshPersonContext(deps, personId);
    expect(reads).toHaveLength(1);
    clock = new Date(NOW.getTime() + DAY_MS);
    const person = await refreshPersonContext(deps, personId);
    expect(reads).toHaveLength(1);
    expect(person.employment?.currentTitle).toBe('Staff Engineer');
  });

  it('stale or forced context is re-read', async () => {
    await refreshPersonContext(deps, personId);
    await refreshPersonContext(deps, personId, { force: true });
    expect(reads).toHaveLength(2);
    clock = new Date(NOW.getTime() + 8 * DAY_MS);
    next = async () => ({ employment: emp('Principal Engineer', clock.toISOString()), posts: [post(2)] });
    const person = await refreshPersonContext(deps, personId);
    expect(reads).toHaveLength(3);
    expect(reads[2]).toEqual({ slug: 'dana-reed', opts: { postLimit: 5 } });
    expect(person.employment?.currentTitle).toBe('Principal Engineer');
    expect(person.recentPosts?.[0]?.text).toBe('post 2');
    expect(person.contextRefreshedAt).toBe(clock.toISOString());
  });

  it('browser failure keeps old context and does not throw', async () => {
    await refreshPersonContext(deps, personId);
    const before = tmp.store.getPerson(personId);
    clock = new Date(NOW.getTime() + 8 * DAY_MS);
    next = async () => { throw new Error('LinkedIn changed'); };
    const person = await refreshPersonContext(deps, personId);
    const { contextAttemptedAt: _a, ...beforeRest } = before;
    expect(person).toEqual({ ...beforeRest, contextAttemptedAt: clock.toISOString() });
    expect(tmp.store.getPerson(personId)).toEqual({ ...beforeRest, contextAttemptedAt: clock.toISOString() });
    expect(tmp.store.getPerson(personId).contextRefreshedAt).toBe(before.contextRefreshedAt);
  });

  it.each(['BROWSER_BUSY', 'SHUTTING_DOWN'] as const)('a %s failure never reached LinkedIn, so it stamps no attempt', async (code) => {
    next = async () => { throw new AppError(code, 'nope', 'later'); };
    await refreshPersonContext(deps, personId);
    expect(reads).toHaveLength(1);
    expect(tmp.store.getPerson(personId).contextAttemptedAt).toBeUndefined();
    await refreshPersonContext(deps, personId);
    expect(reads).toHaveLength(2);
  });

  it('a failed read is throttled for 6 hours, unless forced', async () => {
    next = async () => { throw new Error('LinkedIn changed'); };
    await refreshPersonContext(deps, personId);
    expect(reads).toHaveLength(1);
    expect(tmp.store.getPerson(personId).contextAttemptedAt).toBe(NOW.toISOString());
    expect(tmp.store.getPerson(personId).contextRefreshedAt).toBeUndefined();
    // Immediate retry, and one just inside 6h: no browser call.
    await refreshPersonContext(deps, personId);
    clock = new Date(NOW.getTime() + 6 * 3_600_000 - 1);
    await refreshPersonContext(deps, personId);
    expect(reads).toHaveLength(1);
    // force overrides the throttle.
    await refreshPersonContext(deps, personId, { force: true });
    expect(reads).toHaveLength(2);
    expect(tmp.store.getPerson(personId).contextAttemptedAt).toBe(clock.toISOString());
    // 6h after the last attempt it retries; a success stores context as before.
    clock = new Date(clock.getTime() + 6 * 3_600_000);
    next = async () => ({ employment: emp('Staff Engineer'), posts: [post(1)] });
    const person = await refreshPersonContext(deps, personId);
    expect(reads).toHaveLength(3);
    expect(person.employment?.currentTitle).toBe('Staff Engineer');
    expect(person.contextRefreshedAt).toBe(clock.toISOString());
    expect(person.contextAttemptedAt).toBe(clock.toISOString());
  });

  it('an empty successful read is throttled too', async () => {
    next = async () => ({ employment: null, posts: [] });
    await refreshPersonContext(deps, personId);
    await refreshPersonContext(deps, personId);
    expect(reads).toHaveLength(1);
    expect(tmp.store.getPerson(personId).contextAttemptedAt).toBe(NOW.toISOString());
  });

  it('markContextAttempt persists across a reopen', () => {
    tmp.store.markContextAttempt(personId, clock);
    const reopened = new Store({ stateFile: new SqliteStateStore(path.join(tmp.dir, 'state.db')), now: () => clock });
    expect(reopened.getPerson(personId).contextAttemptedAt).toBe(clock.toISOString());
  });

  it('stores at most 5 posts', async () => {
    next = async () => ({ employment: null, posts: [1, 2, 3, 4, 5, 6, 7].map(post) });
    const person = await refreshPersonContext(deps, personId);
    expect(person.recentPosts).toHaveLength(5);
    expect(person.recentPosts?.map((p) => p.text)).toEqual(['post 1', 'post 2', 'post 3', 'post 4', 'post 5']);
  });

  it('orders posts newest first when all carry dates', () => {
    const dated = (n: number, at: string): RecentPostContext => ({ ...post(n), postedAt: at });
    const person = tmp.store.setPersonContext(personId, {
      employment: null, posts: [dated(1, '2026-10-01T00:00:00.000Z'), dated(2, '2026-10-20T00:00:00.000Z')],
    });
    expect(person.recentPosts?.map((p) => p.text)).toEqual(['post 2', 'post 1']);
  });

  it('an empty refresh does not erase stored context or touch the timestamp', () => {
    tmp.store.setPersonContext(personId, { employment: emp('Staff Engineer'), posts: [post(1)] });
    const before = tmp.store.getPerson(personId);
    clock = new Date(NOW.getTime() + DAY_MS);
    const after = tmp.store.setPersonContext(personId, { employment: null, posts: [] });
    expect(after).toEqual(before);
  });

  it('replaces employment when non-null and posts only when non-empty', () => {
    tmp.store.setPersonContext(personId, { employment: emp('Staff Engineer'), posts: [post(1)] });
    clock = new Date(NOW.getTime() + DAY_MS);
    const after = tmp.store.setPersonContext(personId, { employment: emp('Director'), posts: [] });
    expect(after.employment?.currentTitle).toBe('Director');
    expect(after.recentPosts?.map((p) => p.text)).toEqual(['post 1']);
    expect(after.contextRefreshedAt).toBe(clock.toISOString());
  });

  it('throws NOT_FOUND for an unknown person', () => {
    expect(() => tmp.store.setPersonContext('per_missing', { employment: null, posts: [] })).toThrow(expect.objectContaining({ code: 'NOT_FOUND' }));
  });
});
