import type { MediaKind } from '../types.js';

const MEDIA_CDN = /(media\.licdn\.com|licdn\.com\/dms\/)/i;
const UNUSABLE_SRC = /^(about:blank|data:|blob:)$/i;

/** LinkedIn's image CDN. Selectors in this repo are class-name-free on purpose. */
export function isMediaImageSrc(src: string | undefined): boolean {
  return MEDIA_CDN.test((src ?? '').trim());
}

const REJECTED_SEGMENTS = [
  'profile-displaybackgroundimage',
  'company-background',
  'backgroundimage',
  'background_10000',
];

function hasRejectedSegment(src: string | undefined): boolean {
  const value = (src ?? '').trim();
  if (value.length === 0) return false;
  for (const segment of REJECTED_SEGMENTS) {
    if (value.includes(segment)) return true;
  }
  return false;
}

export function isKnownPhotoOrLogoSrc(src: string | undefined): boolean {
  const value = (src ?? '').trim();
  if (value.length === 0) return false;
  return (
    value.includes('profile-displayphoto') ||
    value.includes('profile-framedphoto') ||
    value.includes('company-logo')
  );
}

function isUsableSrc(src: string | undefined): boolean {
  const value = (src ?? '').trim();
  if (value.length === 0) return false;
  return !UNUSABLE_SRC.test(value) && !/^data:/i.test(value) && !/^blob:/i.test(value);
}

/**
 * Which image in a scope is the person's photo or the company's logo. Prefers
 * the media CDN so icon fonts and ghost placeholders lose, but falls back to the
 * first usable src so a page that serves images elsewhere still yields a photo.
 */
export function pickMediaImageIndex(srcs: readonly (string | undefined)[], kind?: MediaKind): number | undefined {
  let preferredIndex: number | undefined;
  let otherCdnIndex: number | undefined;
  let fallback: number | undefined;
  for (let index = 0; index < srcs.length; index += 1) {
    const src = srcs[index];
    const trimmed = (src ?? '').trim();
    if (trimmed.length === 0) {
      // skip empty
    } else if (hasRejectedSegment(src)) {
      // skip rejected cover/banner
    } else if (isMediaImageSrc(src)) {
      if (isKnownPhotoOrLogoSrc(src)) {
        if (kind === 'company') {
          // For company pages, prefer company-logo over profile photos.
          if (trimmed.includes('company-logo')) {
            preferredIndex = index;
          } else if (trimmed.includes('profile-displayphoto') || trimmed.includes('profile-framedphoto')) {
            const preferredSrc = preferredIndex === undefined ? undefined : srcs[preferredIndex];
            const currentPreferred = (preferredSrc ?? '').trim();
            if (preferredIndex === undefined || !currentPreferred.includes('company-logo')) {
              preferredIndex = index;
            }
          }
        } else {
          if (preferredIndex === undefined) preferredIndex = index;
        }
      } else {
        if (otherCdnIndex === undefined) otherCdnIndex = index;
      }
    } else if (isUsableSrc(src)) {
      if (fallback === undefined) fallback = index;
    }
  }
  if (preferredIndex !== undefined) return preferredIndex;
  if (otherCdnIndex !== undefined) return otherCdnIndex;
  return fallback;
}

export function pickMediaImageSrc(srcs: readonly (string | undefined)[], kind?: MediaKind): string | undefined {
  const index = pickMediaImageIndex(srcs, kind);
  return index === undefined ? undefined : srcs[index];
}

/** Only characters a LinkedIn public identifier can contain. */
export function safeSlugForSelector(slug: string): string {
  return (slug ?? '').replace(/[^A-Za-z0-9\-_%]/g, '');
}

/**
 * A result card is identified by the profile link it contains rather than by a
 * class name, which LinkedIn changes.
 */
export function personCardSelector(profileSlug: string): string {
  return `[role="listitem"]:has(a[href*="/in/${safeSlugForSelector(profileSlug)}/"])`;
}

export function mediaImagesSelector(scope: string): string {
  return `${scope} img`;
}
