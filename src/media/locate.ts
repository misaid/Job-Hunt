const MEDIA_CDN = /(media\.licdn\.com|licdn\.com\/dms\/)/i;
const UNUSABLE_SRC = /^(about:blank|data:|blob:)$/i;

/** LinkedIn's image CDN. Selectors in this repo are class-name-free on purpose. */
export function isMediaImageSrc(src: string | undefined): boolean {
  return MEDIA_CDN.test((src ?? '').trim());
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
export function pickMediaImageIndex(srcs: readonly (string | undefined)[]): number | undefined {
  let fallback: number | undefined;
  for (let index = 0; index < srcs.length; index += 1) {
    const src = srcs[index];
    if (isMediaImageSrc(src)) return index;
    if (fallback === undefined && isUsableSrc(src)) fallback = index;
  }
  return fallback;
}

export function pickMediaImageSrc(srcs: readonly (string | undefined)[]): string | undefined {
  const index = pickMediaImageIndex(srcs);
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
