import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  extractJsonBlobs, looksLikeNoResultsPage, looksLikeSearchPage, normalizeWorkplaceType, parseConnectionsHtml, parseJobAge, parseJobsHtml, parseProfileHtml, parseSearchHtml,
  stripTagsToLines,
} from '../../src/browser/parsers.js';

const fixture = (name: string) => fs.readFileSync(path.join('tests', 'fixtures', name), 'utf8');

describe('stripTagsToLines', () => {
  it('decodes nbsp entities to a plain space instead of leaving them literal', () => {
    expect(stripTagsToLines('<span>Soutien&nbsp;Technique&nbsp;TI (L2+)</span>')).toEqual([
      'Soutien Technique TI (L2+)',
    ]);
    expect(stripTagsToLines('<span>A&#160;B</span>')).toEqual(['A B']);
  });
});

describe('extractJsonBlobs', () => {
  it('parses JSON from code and script tags and ignores non-JSON', () => {
    const blobs = extractJsonBlobs('<code>{"a":1}</code><script>not json</script><script type="application/ld+json">{"b":2}</script>');
    expect(blobs).toContainEqual({ a: 1 });
    expect(blobs).toContainEqual({ b: 2 });
  });

  it('returns an empty array for a page with no JSON at all', () => {
    expect(extractJsonBlobs('<html><body>No results found</body></html>')).toEqual([]);
  });

  it('does not throw on malformed JSON', () => {
    expect(extractJsonBlobs('<code>{"a":</code>')).toEqual([]);
  });
});

describe('parseConnectionsHtml', () => {
  it('keeps the first card when the page starts with a connection', () => {
    const html = '<li class="mn-connection-card"><a href="/in/first-person/"><span class="mn-connection-card__name">First Person</span></a></li>'
      + '<li class="mn-connection-card"><a href="/in/second-person/"><span class="mn-connection-card__name">Second Person</span></a></li>';
    expect(parseConnectionsHtml(html)).toEqual([
      { profileSlug: 'first-person', name: 'First Person' },
      { profileSlug: 'second-person', name: 'Second Person' },
    ]);
  });

  it('reads names and slugs from connection cards and ignores unrelated profile links', () => {
    const html = `
      <li class="mn-connection-card">
        <a href="/in/mohamed-said-ba5484287/">
          <span class="mn-connection-card__name">Mohamed Said</span>
          <span class="mn-connection-card__occupation">Engineer</span>
        </a>
      </li>
      <div role="listitem"><a href="/in/other-person/"><h3>Other Person</h3></a></div>
      <a href="/feed/">Feed</a>
    `;
    expect(parseConnectionsHtml(html)).toEqual([
      { profileSlug: 'mohamed-said-ba5484287', name: 'Mohamed Said' },
      { profileSlug: 'other-person', name: 'Other Person' },
    ]);
  });
});

describe('parseSearchHtml', () => {
  it('extracts people with headline, degree, and profile URL', () => {
    const people = parseSearchHtml(fixture('search.html'));
    expect(people).toHaveLength(2);
    expect(people[0]).toMatchObject({
      profileSlug: 'dana-reed', name: 'Dana Reed', headline: 'Staff Engineer @ Acme',
      company: 'Acme', degree: 2, profileUrl: 'https://www.linkedin.com/in/dana-reed/',
    });
  });

  it('returns an empty list for an empty result page', () => {
    expect(parseSearchHtml('<html><body><p>No results found</p></body></html>')).toEqual([]);
  });

  it('deduplicates the same slug appearing twice in embedded data', () => {
    const html = '<code>{"a":{"publicIdentifier":"dana-reed","firstName":"Dana","lastName":"Reed","headline":"Staff Engineer at Acme","distance":{"distanceValue":2}}}</code>';
    expect(parseSearchHtml(html)).toHaveLength(1);
  });

  it('reads cards from the rendered listitem DOM', () => {
    const people = parseSearchHtml(fixture('search.html'));
    expect(people.map((p) => p.profileSlug)).toEqual(['dana-reed', 'sam-okafor']);
    expect(people[0]).toMatchObject({
      profileSlug: 'dana-reed', name: 'Dana Reed', headline: 'Staff Engineer @ Acme',
      company: 'Acme', degree: 2, location: 'Berlin, Germany',
      profileUrl: 'https://www.linkedin.com/in/dana-reed/',
    });
  });

  it('omits location when the card shows a control instead of a place', () => {
    const people = parseSearchHtml(fixture('search.html'));
    expect(people[1]?.location).toBeUndefined();
    expect(people[1]?.degree).toBe(3);
  });
});

describe('parseProfileHtml', () => {
  it('reads relationship, degree, mutual connections, and headline', () => {
    const profile = parseProfileHtml(fixture('profile.html'), 'dana-reed');
    expect(profile).toMatchObject({
      profileSlug: 'dana-reed', name: 'Dana Reed', relationship: 'connected', degree: 1,
      mutualConnections: 12, company: 'Acme',
    });
  });

  it('falls back to the given slug and an unknown relationship', () => {
    const profile = parseProfileHtml('<html><body>nothing</body></html>', 'ghost-user');
    expect(profile.profileSlug).toBe('ghost-user');
    expect(profile.relationship).toBe('none');
    expect(profile.name).toBe('ghost-user');
  });

  it('never infers a degree from text inside embedded data', () => {
    const html = '<html><body><code>{"headline":"1st Engineer at Acme"}</code><span>Dana Reed</span></body></html>';
    const profile = parseProfileHtml(html, 'dana-reed');
    expect(profile.degree).toBeNull();
    expect(profile.relationship).not.toBe('connected');
  });

  it('reports a 2nd-degree stranger from the card, not stray 1st text', () => {
    const html = '<html><body><p>Marco 1st degree connection</p>'
      + '<a href="https://www.linkedin.com/in/dana-reed/"><div aria-label="Dana Reed Verified Profile 2nd"><h1>Dana Reed</h1>'
      + '<p><span>· 2nd</span></p><p>Staff Engineer at Acme</p>'
      + '<button>Connect</button><p>12 mutual connections</p></div></a></body></html>';
    const profile = parseProfileHtml(html, 'dana-reed');
    expect(profile).toMatchObject({
      profileSlug: 'dana-reed', name: 'Dana Reed', degree: 2, relationship: 'none',
      company: 'Acme', mutualConnections: 12,
    });
  });

  it('reads the "3rd+" badge as third degree', () => {
    const html = '<html><body>'
      + '<a href="https://www.linkedin.com/in/dana-reed/"><div aria-label="Dana Reed Verified Profile 3rd+"><h1>Dana Reed</h1>'
      + '<p><span>· 3rd+</span></p><p>Staff Engineer at Acme</p>'
      + '<button>Message</button></div></a></body></html>';
    expect(parseProfileHtml(html, 'dana-reed')).toMatchObject({ profileSlug: 'dana-reed', degree: 3 });
  });

  it('ignores the hidden 1st-degree placeholder and reads the real badge', () => {
    // LinkedIn renders a placeholder `· 1st` inside a `data-display-contents`
    // wrapper before the real badge. Taking the first degree line read it as a
    // 1st-degree connection whenever the optional verified label was absent.
    const html = '<html><body><a href="https://www.linkedin.com/in/dana-reed/">'
      + '<h1>Dana Reed</h1><p>She/Her</p>'
      + '<div data-display-contents="true"><p>· 1st</p></div>'
      + '<p>· 2nd</p><p>Staff Engineer at Acme</p><p>12 mutual connections</p></a></body></html>';
    const profile = parseProfileHtml(html, 'dana-reed');
    expect(profile).toMatchObject({ degree: 2, relationship: 'none' });
  });

  it('reads a connected profile from the live hero card without a verified label', () => {
    // Captured from Sam Rivera's profile: the visible badge is a plain `· 1st`
    // and the hidden `· 2nd` alternative sits in a data-display-contents
    // wrapper. There is no "Verified Profile" aria-label on the hero.
    const profile = parseProfileHtml(fixture('profile-sam.html'), 'sam-rivera-example');
    expect(profile).toMatchObject({
      profileSlug: 'sam-rivera-example', name: 'Sam Rivera', degree: 1, relationship: 'connected',
    });
  });

  it('reads a 2nd-degree profile when the placeholder comes first', () => {
    // Captured from Priya N.'s profile: the hidden `· 1st` alternative comes
    // first and the visible `· 2nd` badge follows it.
    const profile = parseProfileHtml(fixture('profile-priya.html'), 'priya-example');
    expect(profile).toMatchObject({ profileSlug: 'priya-example', degree: 2, relationship: 'none' });
  });

  it('reads the real badge even when it is the one inside a display-contents wrapper', () => {
    // The wrapper is a layout utility, not proof of a placeholder. Its badge may
    // be the only (and real) one, with the degree text split across inline tags.
    const profile = parseProfileHtml(fixture('profile-wrapped-real.html'), 'dana-reed');
    expect(profile).toMatchObject({ name: 'Dana Reed', degree: 2, relationship: 'none' });
  });

  it('reads a degree whose text is split by an inline icon or span', () => {
    const html = '<html><body><a href="https://www.linkedin.com/in/dana-reed/">'
      + '<h1>Dana Reed</h1><p><span aria-hidden="true">·</span> <span>1st</span></p>'
      + '<p>Staff Engineer at Acme</p><button>Message</button></a></body></html>';
    const profile = parseProfileHtml(html, 'dana-reed');
    expect(profile).toMatchObject({ degree: 1, relationship: 'connected' });
  });

  it('finds the hero card when the profile link has no trailing slash or a query', () => {
    const html = '<html><body><a href="https://www.linkedin.com/in/dana-reed?trk=public_profile">'
      + '<h1>Dana Reed</h1><p>· 2nd</p><p>Staff Engineer at Acme</p><button>Connect</button></a>'
      + '</body></html>';
    const profile = parseProfileHtml(html, 'dana-reed');
    expect(profile).toMatchObject({ name: 'Dana Reed', degree: 2, relationship: 'none' });
  });

  it('still reads a card whose only badge is 1st as connected', () => {
    const html = '<html><body><a href="https://www.linkedin.com/in/dana-reed/">'
      + '<h1>Dana Reed</h1><p>She/Her</p>'
      + '<div data-display-contents="true"><p>· 1st</p></div>'
      + '<p>Staff Engineer at Acme</p><button>Message</button></a></body></html>';
    const profile = parseProfileHtml(html, 'dana-reed');
    expect(profile).toMatchObject({ degree: 1, relationship: 'connected' });
  });

  it("ignores another person's verified label that precedes the target", () => {
    const html = '<html><body>'
      + '<div aria-label="Marco Polo Verified Profile 1st"><span>Marco Polo</span></div>'
      + '<a href="https://www.linkedin.com/in/dana-reed/" componentkey="card">'
      + '<div aria-label="Dana Reed Verified Profile 2nd"><span>Dana Reed</span>'
      + '<p>· 2nd</p><p>Staff Engineer at Acme</p><button>Connect</button></div></a>'
      + '</body></html>';
    const profile = parseProfileHtml(html, 'dana-reed');
    expect(profile).toMatchObject({ name: 'Dana Reed', degree: 2, relationship: 'none' });
  });

  it("ignores a neighbour's verified label that links back to the target", () => {
    // Real page shape: the hero says 1st, then a "more profiles" card contains
    // another link to this slug followed by a different person's verified
    // label. That label used to win and report the neighbour's name and degree.
    const html = '<html><body>'
      + '<a href="https://www.linkedin.com/in/kaevon/">'
      + '<h1>Kaevon Khoozani</h1><p>He/Him</p><p>· 1st</p>'
      + '<p>Founder of Bells of Steel</p><button>Message</button></a>'
      + '<a href="https://www.linkedin.com/in/kaevon/"><span>Kaevon is a new connection</span></a>'
      + '<div aria-label="Lisa Coleman Verified Profile 2nd"><span>Lisa Coleman</span></div>'
      + '</body></html>';
    const profile = parseProfileHtml(html, 'kaevon');
    expect(profile).toMatchObject({ name: 'Kaevon Khoozani', degree: 1, relationship: 'connected' });
  });
});

describe('parseJobAge', () => {
  const now = new Date('2026-10-19T12:00:00.000Z');

  it('parses the forms LinkedIn actually shows', () => {
    expect(parseJobAge('3 hours ago', now)).toBe('2026-10-19T09:00:00.000Z');
    expect(parseJobAge('2 days ago', now)).toBe('2026-10-17T12:00:00.000Z');
    expect(parseJobAge('Reposted 3 weeks ago', now)).toBe('2026-09-28T12:00:00.000Z');
    expect(parseJobAge('30+ days ago', now)).toBe('2026-09-19T12:00:00.000Z');
    expect(parseJobAge('30 minutes ago', now)).toBe('2026-10-19T11:30:00.000Z');
    expect(parseJobAge('1 month ago', now)).toBe('2026-09-19T12:00:00.000Z');
  });

  it('returns null for an age it does not recognise', () => {
    expect(parseJobAge('', now)).toBeNull();
    expect(parseJobAge('Promoted', now)).toBeNull();
    expect(parseJobAge('a while back', now)).toBeNull();
  });
});

describe('normalizeWorkplaceType', () => {
  it('maps the facet urns and the card words', () => {
    expect(normalizeWorkplaceType(['urn:li:fs_workplaceType:1'])).toBe('on_site');
    expect(normalizeWorkplaceType(['urn:li:fs_workplaceType:2'])).toBe('remote');
    expect(normalizeWorkplaceType(['urn:li:fs_workplaceType:3'])).toBe('hybrid');
    expect(normalizeWorkplaceType('Work from home')).toBe('remote');
    expect(normalizeWorkplaceType('Hybrid work')).toBe('hybrid');
    expect(normalizeWorkplaceType('On-site')).toBe('on_site');
    expect(normalizeWorkplaceType(undefined)).toBe('unknown');
    expect(normalizeWorkplaceType('Denver, CO')).toBe('unknown');
  });
});

describe('parseJobsHtml', () => {
  const now = new Date('2026-10-19T12:00:00.000Z');

  it('reads embedded postings and card markup, collapsing a duplicate id', () => {
    const jobs = parseJobsHtml(fixture('jobs.html'), now);
    expect(jobs).toHaveLength(5);

    const senior = jobs.find((job) => job.postingId === '4001001');
    expect(senior).toMatchObject({
      title: 'Senior Product Manager', company: 'Northwind', location: 'Denver, CO',
      workplaceType: 'hybrid', postedText: '3 hours ago', postedAt: '2026-10-19T09:00:00.000Z',
      url: 'https://www.linkedin.com/jobs/view/4001001/',
    });

    expect(jobs.find((job) => job.postingId === '4001002')?.workplaceType).toBe('on_site');
    expect(jobs.find((job) => job.postingId === '4001003')?.workplaceType).toBe('remote');
    expect(jobs.find((job) => job.postingId === '4001004')?.postedAt).toBe('2026-09-28T12:00:00.000Z');

    const card = jobs.find((job) => job.postingId === '4001005');
    expect(card).toMatchObject({
      title: 'Staff Product Manager', company: 'Umbrella', workplaceType: 'unknown', postedAt: '2026-09-19T12:00:00.000Z',
    });
  });

  it('ignores a posting that has no id or no title', () => {
    const html = '<code>{"a":{"title":{"text":"No id here"},"companyName":{"text":"Acme"}}}</code>';
    expect(parseJobsHtml(html, now)).toEqual([]);
  });

  it('recognises a no-results page', () => {
    expect(looksLikeNoResultsPage('<p>No matching jobs found. Try a new search.</p>')).toBe(true);
    expect(looksLikeNoResultsPage('<p>Something else entirely</p>')).toBe(false);
  });

  it('reads componentkey cards, collapsing the repeated ref and the Selected prefix', () => {
    const jobs = parseJobsHtml(fixture('jobs.html'), now);
    const ids = jobs.map((job) => job.postingId);
    expect(ids).toEqual(['4001001', '4001002', '4001003', '4001004', '4001005']);
    expect(new Set(ids).size).toBe(ids.length);
    expect(jobs.find((job) => job.postingId === '4001001')?.title).toBe('Senior Product Manager');
  });

  it('strips the "Verified job" badge so company and location stay aligned', () => {
    const jobs = parseJobsHtml(fixture('jobs.html'), now);
    const job = jobs.find((candidate) => candidate.postingId === '4001004');
    expect(job?.title).toBe('Technical Product Manager');
    expect(job?.company).toBe('Northwind');
    expect(job?.location).toBe('Denver, CO');
  });
});

describe('looksLikeSearchPage', () => {
  it('is true for a rendered results shell even with no cards', () => {
    expect(looksLikeSearchPage('<div role="list" componentkey="SearchResults_FirstResult_people"></div>')).toBe(true);
  });

  it('is false when the page has no results shell at all', () => {
    expect(looksLikeSearchPage('<html><body><div>Sign in</div></body></html>')).toBe(false);
  });
});
