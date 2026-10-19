import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractJsonBlobs, parseProfileHtml, parseSearchHtml } from '../../src/browser/parsers.js';

const fixture = (name: string) => fs.readFileSync(path.join('tests', 'fixtures', name), 'utf8');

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

describe('parseSearchHtml', () => {
  it('extracts people with headline, degree, and profile URL', () => {
    const people = parseSearchHtml(fixture('search.html'));
    expect(people).toHaveLength(2);
    expect(people[0]).toMatchObject({
      profileSlug: 'dana-reed', name: 'Dana Reed', headline: 'Staff Engineer at Acme',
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
});
