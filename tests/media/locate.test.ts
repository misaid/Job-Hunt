import { describe, expect, it } from 'vitest';
import {
  isMediaImageSrc, mediaImagesSelector, personCardSelector, pickMediaImageIndex, pickMediaImageSrc, safeSlugForSelector,
} from '../../src/media/locate.js';

const CDN = 'https://media.licdn.com/dms/image/v2/D4E03AQHabc/profile-displayphoto-shrink_100_100/0/1699999999999?e=1&v=beta';

describe('isMediaImageSrc', () => {
  it('accepts a LinkedIn media CDN URL, with or without a query string', () => {
    expect(isMediaImageSrc(CDN)).toBe(true);
    expect(isMediaImageSrc(CDN.split('?')[0])).toBe(true);
    expect(isMediaImageSrc('https://media.licdn.com/dms/image/abc/company-logo_100_100')).toBe(true);
  });

  it('rejects placeholders LinkedIn renders while an image loads', () => {
    expect(isMediaImageSrc('about:blank')).toBe(false);
    expect(isMediaImageSrc('data:image/gif;base64,R0lGOD')).toBe(false);
    expect(isMediaImageSrc('blob:https://www.linkedin.com/1234')).toBe(false);
    expect(isMediaImageSrc('')).toBe(false);
    expect(isMediaImageSrc('   ')).toBe(false);
    expect(isMediaImageSrc(undefined)).toBe(false);
  });

  it('rejects an inline svg ghost image', () => {
    expect(isMediaImageSrc('/aero-v1/sc/h/placeholder-ghost')).toBe(false);
  });
});

describe('pickMediaImageIndex', () => {
  it('prefers the media CDN image over other images in the same scope', () => {
    expect(pickMediaImageIndex(['about:blank', CDN, '/aero-v1/sc/h/ghost'])).toBe(1);
  });

  it('falls back to the first usable src when no CDN image is present', () => {
    expect(pickMediaImageIndex(['about:blank', 'https://static.licdn.com/aero-v1/sc/h/ghost'])).toBe(1);
  });

  it('returns undefined when every candidate is a placeholder', () => {
    expect(pickMediaImageIndex(['about:blank', '', 'data:image/gif;base64,R0lGOD'])).toBeUndefined();
    expect(pickMediaImageIndex([])).toBeUndefined();
    expect(pickMediaImageIndex([undefined])).toBeUndefined();
  });
});

describe('pickMediaImageSrc', () => {
  it('returns the chosen src and tolerates undefined entries', () => {
    expect(pickMediaImageSrc([undefined, CDN])).toBe(CDN);
    expect(pickMediaImageSrc([])).toBeUndefined();
  });
});

describe('selectors', () => {
  it('scopes a person card by the profile link it contains', () => {
    expect(personCardSelector('dana-reed')).toBe('[role="listitem"]:has(a[href*="/in/dana-reed/"])');
  });

  it('strips characters that would break out of the selector', () => {
    expect(safeSlugForSelector('a"]:has(x)')).toBe('ahasx');
    expect(personCardSelector('dana"]')).toBe('[role="listitem"]:has(a[href*="/in/dana/"])');
  });

  it('builds an image selector inside a scope', () => {
    expect(mediaImagesSelector('main')).toBe('main img');
  });
});
