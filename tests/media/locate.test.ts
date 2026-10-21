import { describe, expect, it } from 'vitest';
import {
  isMediaImageSrc, isKnownPhotoOrLogoSrc, mediaImagesSelector, personCardSelector, pickMediaImageIndex, pickMediaImageSrc, safeSlugForSelector,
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

  it('rejects cover/banner URLs and prefers known photo/logo segments', () => {
    const coverProfile = 'https://media.licdn.com/dms/image/v2/C5116AQEMPFtbVCcRvg/profile-displaybackgroundimage-shrink_200_800/0/1572612593872';
    const avatar = 'https://media.licdn.com/dms/image/v2/D5603AQFlMuufechQJA/profile-displayphoto-shrink_100_100/0/1722188226303';
    const companyCover = 'https://media.licdn.com/dms/image/v2/C4E1BAQHwyKHqkCLY3A/company-background_10000/0/1630610106623';
    const companyLogo = 'https://media.licdn.com/dms/image/v2/C560BAQGZvLCLYiM_Ag/company-logo_200_200/0/1630610106623';

    // Cover should never win.
    expect(pickMediaImageIndex([coverProfile, avatar])).toBe(1);
    expect(pickMediaImageIndex([avatar, coverProfile])).toBe(0);

    // Logo should win over cover.
    expect(pickMediaImageIndex([companyCover, companyLogo])).toBe(1);
    expect(pickMediaImageIndex([companyLogo, companyCover])).toBe(0);

    // Profile photo should win over cover.
    expect(pickMediaImageIndex([coverProfile, avatar, 'about:blank'])).toBe(1);

    // All rejected -> undefined.
    expect(pickMediaImageIndex([coverProfile, companyCover])).toBeUndefined();
  });

  it('falls back to the first usable non-CDN src when no CDN or rejected CDN is present', () => {
    expect(pickMediaImageIndex(['https://static.licdn.com/aero-v1/sc/h/ghost', 'about:blank'])).toBe(0);
  });

  it('prefers company-logo over profile photos when kind is company', () => {
    const profilePhoto = 'https://media.licdn.com/dms/image/v2/D5603AQGyVnTJ1wWd0A/profile-displayphoto-shrink_100_100/0/1749779253523';
    const companyLogo = 'https://media.licdn.com/dms/image/v2/C560BAQGZvLCLYiM_Ag/company-logo_200_200/0/1630610106623';
    // Profile photo appears first, but company-logo should win for company kind.
    expect(pickMediaImageIndex([profilePhoto, companyLogo], 'company')).toBe(1);
    expect(pickMediaImageIndex([companyLogo, profilePhoto], 'company')).toBe(0);
  });

  it('prefers a known photo/logo over an unrelated CDN image', () => {
    const unrelatedCdn = 'https://media.licdn.com/dms/image/v2/D563DAQGIb98nmAeIaQ/image-scale_1';
    const avatar = 'https://media.licdn.com/dms/image/v2/D5603AQFlMuufechQJA/profile-displayphoto-shrink_100_100/0/1722188226303';
    expect(pickMediaImageIndex([unrelatedCdn, avatar])).toBe(1);
  });

  it('does not reject a usable src just because it contains the word background', () => {
    // The reject list matches specific cover/banner segments, not the bare
    // word "background", so a plain non-CDN image stays usable as the
    // last-resort fallback.
    const plainBackground = 'https://example.com/background.jpg';
    expect(pickMediaImageIndex([plainBackground])).toBe(0);
    expect(pickMediaImageIndex(['about:blank', plainBackground])).toBe(1);

    // A CDN image that merely contains "background" in a harmless position is
    // not a known photo/logo, so a real profile-displayphoto still wins --
    // whichever order the two appear in.
    const backgroundTile = 'https://media.licdn.com/dms/image/v2/D563DQBackgroundTile/background-tile_100_100/0/1700000000009';
    const avatar = 'https://media.licdn.com/dms/image/v2/D5603AQFlMuufechQJA/profile-displayphoto-shrink_100_100/0/1722188226303';
    expect(pickMediaImageIndex([backgroundTile, avatar], 'person')).toBe(1);
    expect(pickMediaImageIndex([avatar, backgroundTile], 'person')).toBe(0);

    // Boundary: the rejection is segment-based, so the listed cover segments
    // are still rejected (and are not offered as a fallback).
    expect(pickMediaImageIndex(['https://example.com/backgroundimage.jpg'])).toBeUndefined();
    expect(pickMediaImageIndex(['https://example.com/background_10000.jpg'])).toBeUndefined();
    expect(pickMediaImageIndex(['https://example.com/company-background.jpg'])).toBeUndefined();
  });
});

describe('pickMediaImageSrc', () => {
  it('returns the chosen src and tolerates undefined entries', () => {
    expect(pickMediaImageSrc([undefined, CDN])).toBe(CDN);
    expect(pickMediaImageSrc([])).toBeUndefined();
  });
});

describe('isKnownPhotoOrLogoSrc', () => {
  it('recognizes profile and company photo/logo segments', () => {
    expect(isKnownPhotoOrLogoSrc('https://media.licdn.com/dms/image/v2/D5603AQFlMuufechQJA/profile-displayphoto-shrink_100_100/0/1722188226303')).toBe(true);
    expect(isKnownPhotoOrLogoSrc('https://media.licdn.com/dms/image/v2/C560BAQGZvLCLYiM_Ag/company-logo_200_200/0/1630610106623')).toBe(true);
    expect(isKnownPhotoOrLogoSrc('https://media.licdn.com/dms/image/v2/D5603AQFlMuufechQJA/profile-framedphoto-shrink_100_100/0/1722188226303')).toBe(true);
  });

  it('rejects cover/banner segments', () => {
    expect(isKnownPhotoOrLogoSrc('https://media.licdn.com/dms/image/v2/C5116AQEMPFtbVCcRvg/profile-displaybackgroundimage-shrink_200_800/0/1572612593872')).toBe(false);
    expect(isKnownPhotoOrLogoSrc('https://media.licdn.com/dms/image/v2/C4E1BAQHwyKHqkCLY3A/company-background_10000/0/1630610106623')).toBe(false);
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
