import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { pickMediaImageIndex } from '../../src/media/locate.js';
import type { MediaKind } from '../../src/types.js';

const fixtureDir = path.join('tests', 'fixtures');

function imgSrcsFromSubstring(substring: string): string[] {
  const srcs: string[] = [];
  const regex = /<img[^>]*src=["']([^"']+)["'][^>]*>/gi;
  for (const match of substring.matchAll(regex)) {
    const src = match[1];
    if (src !== undefined) srcs.push(src);
  }
  return srcs;
}

function firstCardWithInLink(html: string): string {
  const blocks = html.split(/(?=<div\s+role="listitem")/i);
  for (const block of blocks) {
    if (block.includes('role="listitem"') && block.includes('/in/')) {
      return block;
    }
  }
  return html;
}

describe('media fixtures', () => {
  it('search fixture contains a CDN URL', () => {
    const html = fs.readFileSync(path.join(fixtureDir, 'search.html'), 'utf8');
    expect(html).toContain('media.licdn.com');
  });

  it('profile fixture contains a CDN URL', () => {
    const html = fs.readFileSync(path.join(fixtureDir, 'profile.html'), 'utf8');
    expect(html).toContain('media.licdn.com');
  });

  it('company-page fixture contains a CDN URL', () => {
    const html = fs.readFileSync(path.join(fixtureDir, 'company-page.html'), 'utf8');
    expect(html).toContain('media.licdn.com');
  });

  it('search fixture: pickMediaImageIndex selects the photo, not cover (none present)', () => {
    const html = fs.readFileSync(path.join(fixtureDir, 'search.html'), 'utf8');
    const card = firstCardWithInLink(html);
    const srcs = imgSrcsFromSubstring(card);
    expect(srcs.length).toBeGreaterThan(0);
    const kind: MediaKind = 'person';
    const index = pickMediaImageIndex(srcs, kind);
    expect(index).toBeDefined();
    const chosen = srcs[index!];
    expect(chosen).toContain('profile-displayphoto');
    expect(chosen).not.toContain('profile-displaybackgroundimage');
  });

  it('profile fixture: pickMediaImageIndex selects the photo, not the cover', () => {
    const html = fs.readFileSync(path.join(fixtureDir, 'profile.html'), 'utf8');
    const mainMatch = html.match(/<main>[\s\S]*?<\/main>/i);
    expect(mainMatch).toBeTruthy();
    const srcs = imgSrcsFromSubstring(mainMatch![0]!);
    expect(srcs.length).toBeGreaterThan(0);
    const index = pickMediaImageIndex(srcs, 'person');
    expect(index).toBeDefined();
    const chosen = srcs[index!];
    expect(chosen).toContain('profile-displayphoto');
    expect(chosen).not.toContain('profile-displaybackgroundimage');
    // The cover (rejected segment) should come first, photo after it.
    const photoIndex = srcs.findIndex((s) => s.includes('profile-displayphoto'));
    const coverIndex = srcs.findIndex((s) => s.includes('profile-displaybackgroundimage'));
    expect(photoIndex).toBeGreaterThan(-1);
    expect(coverIndex).toBeGreaterThan(-1);
    // Pin the ordering the regression relies on: the cover must come BEFORE
    // the photo, otherwise a reordered fixture would pass without ever
    // putting the cover ahead of the photo in scope.
    expect(coverIndex).toBeLessThan(photoIndex);
    expect(index).toBe(photoIndex);
    expect(index).not.toBe(coverIndex);
  });

  it('company-page fixture: pickMediaImageIndex selects the logo, not the banner', () => {
    const html = fs.readFileSync(path.join(fixtureDir, 'company-page.html'), 'utf8');
    const mainMatch = html.match(/<main>[\s\S]*?<\/main>/i);
    expect(mainMatch).toBeTruthy();
    const srcs = imgSrcsFromSubstring(mainMatch![0]!);
    expect(srcs.length).toBeGreaterThan(0);
    const index = pickMediaImageIndex(srcs, 'company');
    expect(index).toBeDefined();
    const chosen = srcs[index!];
    expect(chosen).toContain('company-logo');
    expect(chosen).not.toContain('company-background');
    const logoIndex = srcs.findIndex((s) => s.includes('company-logo'));
    const bannerIndex = srcs.findIndex((s) => s.includes('company-background'));
    expect(logoIndex).toBeGreaterThan(-1);
    expect(bannerIndex).toBeGreaterThan(-1);
    // Same ordering guard as the profile case: the banner must precede the
    // logo, otherwise the fixture no longer exercises the bug.
    expect(bannerIndex).toBeLessThan(logoIndex);
    expect(index).toBe(logoIndex);
    expect(index).not.toBe(bannerIndex);
  });
});
