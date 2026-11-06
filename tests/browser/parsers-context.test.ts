import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseEmployment, parseRecentPosts } from '../../src/browser/parsers.js';
import { StateFile, type StateStore } from '../../src/store/state.js';
import { SqliteStateStore } from '../../src/store/sqlite-state.js';
import { sanitizeImport } from '../../src/store/import.js';
import { defaultState } from '../../src/store/state.js';
import type { Person } from '../../src/types.js';

const read = (name: string): string => fs.readFileSync(path.join('tests', 'fixtures', name), 'utf8');
const NOW = '2026-11-06T00:00:00.000Z';

describe('parseEmployment', () => {
  const experience = read('profile-experience.html');

  it('current role and tenure from multi-role company group', () => {
    expect(parseEmployment(experience, NOW)).toEqual({
      currentTitle: 'Staff Engineer',
      currentCompany: 'Acme Corp',
      startedAt: '2023-01',
      tenureText: '2 yrs 10 mos',
      observedAt: NOW,
    });
  });

  it('single-role entry', () => {
    const html = '<section aria-label="Experience"><ul><li><div>Designer</div><div>Initech · Full-time</div><div>Feb 2024 - Present · 1 yr 9 mos</div></li></ul></section>';
    expect(parseEmployment(html, NOW)).toEqual({
      currentTitle: 'Designer', currentCompany: 'Initech', startedAt: '2024-02', tenureText: '1 yr 9 mos', observedAt: NOW,
    });
  });

  it('past role only returns null', () => {
    const html = '<section aria-label="Experience"><ul><li><div>Engineer</div><div>Globex · Full-time</div><div>Mar 2015 - May 2020 · 5 yrs 3 mos</div></li></ul></section>';
    expect(parseEmployment(html, NOW)).toBeNull();
  });

  it('no experience section returns null', () => {
    expect(parseEmployment(read('profile.html'), NOW)).toBeNull();
    expect(parseEmployment('<section aria-label="Education"><ul><li>Jan 2020 - Present</li></ul></section>', NOW)).toBeNull();
  });

  it('malformed/empty html returns null and []', () => {
    expect(parseEmployment('', NOW)).toBeNull();
    expect(parseEmployment('<section aria-label="Experience"><li><div', NOW)).toBeNull();
    expect(parseRecentPosts('', NOW, 5)).toEqual([]);
    expect(parseRecentPosts('<div class="feed-shared-update-v2"><a href=', NOW, 5)).toEqual([]);
  });
});

describe('parseRecentPosts', () => {
  const activity = read('profile-activity.html');

  it('profile with no posts returns empty array', () => {
    expect(parseRecentPosts('<html><body><main><p>Nothing yet</p></main></body></html>', NOW, 5)).toEqual([]);
  });

  it('reposts without own text are skipped', () => {
    const urls = parseRecentPosts(activity, NOW, 10).map((p) => p.postUrl);
    expect(urls).not.toContain('https://www.linkedin.com/feed/update/urn:li:activity:7002/');
    expect(urls).toHaveLength(3);
  });

  it('keeps own commentary on a repost and excludes the original text', () => {
    const post = parseRecentPosts(activity, NOW, 10).find((p) => p.postUrl.endsWith('7003/'));
    expect(post?.text).toBe('Reposting with my take: great read on reliability.');
    expect(post?.postedAt).toBe('2026-09-15T08:30:00.000Z');
  });

  it('relative post age leaves postedAt undefined', () => {
    const [first] = parseRecentPosts(activity, NOW, 1);
    expect(first).toEqual({
      postUrl: 'https://www.linkedin.com/feed/update/urn:li:activity:7001/',
      text: 'Excited to share that our team shipped the new platform & it is live.',
      observedAt: NOW,
    });
    expect('postedAt' in first!).toBe(false);
  });

  it('tracking params stripped from post url', () => {
    const urls = parseRecentPosts(activity, NOW, 10).map((p) => p.postUrl);
    expect(urls.every((u) => u.startsWith('https://www.linkedin.com/') && !/[?#]/.test(u))).toBe(true);
  });

  it('posts limited and truncated at 280 chars', () => {
    expect(parseRecentPosts(activity, NOW, 2)).toHaveLength(2);
    expect(parseRecentPosts(activity, NOW, 0)).toEqual([]);
    const long = parseRecentPosts(activity, NOW, 10).find((p) => p.postUrl.endsWith('7004/'));
    expect(long!.text.length).toBeLessThanOrEqual(281);
    expect(long!.text.endsWith('…')).toBe(true);
    expect(long!.text).toMatch(/word\d\d…$/);
    const full = Array.from({ length: 80 }, (_, i) => `word${String(i).padStart(2, '0')}`).join(' ');
    expect(full.startsWith(long!.text.slice(0, -1))).toBe(true);
    expect(full.slice(long!.text.length - 1, long!.text.length)).toBe(' ');
  });
});

describe('Person with employment and recentPosts', () => {
  const person: Person = {
    id: 'per_1', profileSlug: 'dana', name: 'Dana', headline: 'h', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/dana/',
    degree: 1, relationship: 'connected', discoveredAt: NOW, lastSeenAt: NOW,
    employment: { currentTitle: 'Staff Engineer', currentCompany: 'Acme', startedAt: '2023-01', tenureText: '2 yrs', observedAt: NOW },
    recentPosts: [{ postUrl: 'https://www.linkedin.com/feed/update/urn:li:activity:1/', text: 'hi', observedAt: NOW }],
  };
  it.each([
    ['StateFile', 'state.json', (f: string): StateStore => new StateFile(f)],
    ['SqliteStateStore', 'state.db', (f: string): StateStore => new SqliteStateStore(f)],
  ])('survives %s', (_name, file, make) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-ctx-'));
    try {
      const f = path.join(dir, file);
      make(f).update((doc) => { doc.people.push(person); });
      expect(make(f).doc().people[0]).toEqual(person);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('survives import sanitising and drops malformed context', () => {
    const doc = defaultState();
    doc.people = [person, { ...person, id: 'per_2', employment: { observedAt: 'nope' } as never }];
    const { state, dropped } = sanitizeImport(doc, new Date(NOW));
    expect(state.people).toEqual([person]);
    expect(dropped.people).toBe(1);
  });
});
