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

  it('import strips only a malformed context field and keeps the person', () => {
    const doc = defaultState();
    doc.people = [
      { ...person, id: 'per_2', employment: { observedAt: 'nope' } as never },
      { ...person, id: 'per_3', recentPosts: [person.recentPosts![0]!, { postUrl: 5 } as never, { ...person.recentPosts![0]!, postedAt: 'garbage' }] },
      { ...person, id: 'per_4', recentPosts: [{ postUrl: 5 } as never] },
    ];
    const { state, dropped } = sanitizeImport(doc, new Date(NOW));
    expect(state.people.map((p) => p.id)).toEqual(['per_2', 'per_3', 'per_4']);
    expect(state.people[0]!.employment).toBeUndefined();
    expect(state.people[0]!.recentPosts).toEqual(person.recentPosts);
    expect(state.people[1]!.recentPosts).toEqual(person.recentPosts);
    expect(state.people[2]!.recentPosts).toBeUndefined();
    expect(dropped.people).toBeUndefined();
  });

  it('a 600-char title from the parser round-trips through import without losing the person', () => {
    const title = Array.from({ length: 130 }, (_, i) => `t${String(i).padStart(3, '0')}`).join(' ');
    expect(title.length).toBeGreaterThan(600);
    const html = `<section aria-label="Experience"><ul><li><div>${title}</div><div>Initech · Full-time</div><div>Feb 2024 - Present · 1 yr 9 mos</div></li></ul></section>`;
    const employment = parseEmployment(html, NOW)!;
    expect(employment.currentTitle!.length).toBeLessThanOrEqual(500);
    expect(employment.currentTitle!.endsWith('…')).toBe(true);
    const doc = defaultState();
    doc.people = [{ ...person, employment }];
    const { state, dropped } = sanitizeImport(JSON.parse(JSON.stringify(doc)), new Date(NOW));
    expect(state.people[0]!.employment).toEqual(employment);
    expect(dropped.people).toBeUndefined();
  });
});

describe('context parser hardening', () => {
  const exp = (body: string): string => `<section aria-label="Experience"><ul>${body}</ul></section>`;
  const card = (inner: string, urn = '1'): string =>
    `<div class="feed-shared-update-v2"><a href="/feed/update/urn:li:activity:${urn}/">p</a>${inner}</div>`;

  it('single role with a bulleted description is not read as a company group', () => {
    const html = exp('<li><div>Principal Engineer</div><div>Hooli · Full-time</div><div>Apr 2022 - Present · 3 yrs 7 mos</div><ul><li><div>Built things</div></li><li><div>Mentored people</div></li></ul></li>');
    expect(parseEmployment(html, NOW)).toEqual({
      currentTitle: 'Principal Engineer', currentCompany: 'Hooli', startedAt: '2022-04', tenureText: '3 yrs 7 mos', observedAt: NOW,
    });
  });

  it('first-listed ended role followed by a current one in a group', () => {
    const html = exp('<li><div>Acme</div><ul><li><div>Old Role</div><div>Jan 2019 - Dec 2020 · 2 yrs</div></li><li><div>New Role</div><div>Jan 2021 - Present · 4 yrs 10 mos</div></li></ul></li>');
    expect(parseEmployment(html, NOW)).toMatchObject({ currentTitle: 'New Role', currentCompany: 'Acme', startedAt: '2021-01' });
  });

  it('year-only date leaves startedAt undefined', () => {
    const html = exp('<li><div>Dev</div><div>Acme · Full-time</div><div>2021 - Present · 4 yrs</div></li>');
    const result = parseEmployment(html, NOW)!;
    expect(result.currentTitle).toBe('Dev');
    expect('startedAt' in result).toBe(false);
  });

  it('decodes apostrophe entities', () => {
    const html = exp('<li><div>Founder&#39;s Associate</div><div>O&#x27;Neil &amp; Co · Full-time</div><div>Jan 2024 - Present</div></li>');
    expect(parseEmployment(html, NOW)).toMatchObject({ currentTitle: "Founder's Associate", currentCompany: "O'Neil & Co" });
    expect(parseRecentPosts(card('<div class="update-components-text">It&apos;s live &#39;n&#x27;</div>'), NOW, 1)[0]!.text).toBe("It's live 'n'");
  });

  it('postedAt comes from own markup only; nested original dates are ignored', () => {
    const html = card('<div class="update-components-text">my take</div><div class="update-components-mini-update-v2"><time datetime="2020-01-02T00:00:00Z">x</time><div class="update-components-text">theirs</div></div>');
    const [post] = parseRecentPosts(html, NOW, 1);
    expect(post!.text).toBe('my take');
    expect('postedAt' in post!).toBe(false);
  });

  it('normalises postedAt and rejects loose values', () => {
    const at = (value: string): string | undefined =>
      parseRecentPosts(card(`<time datetime="${value}">x</time><div class="update-components-text">hi</div>`), NOW, 1)[0]!.postedAt;
    expect(at('2026-09-15')).toBe('2026-09-15');
    expect(at('2026-09-15T10:30:00+02:00')).toBe('2026-09-15T08:30:00.000Z');
    expect(at('2026')).toBeUndefined();
    expect(at('Sep 2026')).toBeUndefined();
    expect(at('2026-13-45')).toBeUndefined();
  });

  it('never emits hostile hrefs', () => {
    const hostile = ['javascript:alert(1)', '//evil.example/feed/update/urn:li:activity:1', 'https://evil.example/feed/update/urn:li:activity:1/', 'https://linkedin.com.evil.example/feed/update/urn:li:activity:1/'];
    const html = hostile.map((h) => `<div class="feed-shared-update-v2"><a href="${h}">p</a><div class="update-components-text">hi</div></div>`).join('');
    expect(parseRecentPosts(html, NOW, 10)).toEqual([]);
  });

  it('script content inside a post does not leak into text', () => {
    const [post] = parseRecentPosts(card('<div class="update-components-text">visible<script>alert("x")</script> text</div>'), NOW, 1);
    expect(post!.text).toBe('visible text');
  });

  it('truncation never splits a surrogate pair and hard-cuts text with no early space', () => {
    const emoji = parseRecentPosts(card(`<div class="update-components-text">${'😀'.repeat(300)}</div>`), NOW, 1)[0]!.text;
    expect(Array.from(emoji)).toHaveLength(281);
    expect(emoji.endsWith('😀…')).toBe(true);
    const lateSpace = parseRecentPosts(card(`<div class="update-components-text">ab ${'x'.repeat(400)}</div>`), NOW, 1)[0]!.text;
    expect(lateSpace.length).toBe(281);
  });
});
