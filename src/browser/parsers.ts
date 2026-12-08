import type { Degree, EmploymentContext, RawJob, RawPerson, RawProfile, RecentPostContext, Relationship, ThreadMessage, WorkplaceType } from '../types.js';
import { unescapeHtml } from '../shared/html.js';

const ENTITY_TYPES = ['com.linkedin.voyager.dash.identity.profile.Profile', 'com.linkedin.voyager.identity.shared.MiniProfile'];

/** A visible degree badge, e.g. `• 2nd` or `• 3rd+`. Anchored so unrelated text never matches. */
export const DEGREE_LINE = /^[·•]?\s*([123])(?:st|nd|rd)\+?$/i;
/** A card control rendered as its own text line, never a person/location. */
export const CONTROL_LINE = /^(connect|follow|message|pending)$/i;
const PROFILE_ANCHOR = /linkedin\.com\/in\/([A-Za-z0-9\-_%]+)(?=[/?#"'\s]|$)/i;
const BLOCK_TAG = /^(?:address|article|aside|blockquote|br|button|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul)$/;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Match a profile URL for this slug whether LinkedIn writes a trailing slash,
 * a query string, or neither. Hrefs are presentation, not identity.
 */
function profileUrlPattern(slug: string): RegExp {
  return new RegExp(`linkedin\\.com/in/${escapeRegExp(slug)}(?=[/?#"']|$)`, 'i');
}

/** Flatten rendered HTML into the visible text lines a result card exposes. */
export function stripTagsToLines(html: string): string[] {
  return html
    .replace(/<(script|style|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '\n')
    .split('\n')
    .map((line) => unescapeHtml(line).replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 0);
}

const VOID_TAG = /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/;
const DISPLAY_CONTENTS_ATTR = /\bdata-display-contents\s*=\s*(?:"true"|'true'|true)(?=[\s/>]|$)/i;

interface TextRun {
  text: string;
  /** True when the run is directly wrapped as the hidden alternative badge. */
  inDisplayContents: boolean;
}

/**
 * Like `stripTagsToLines`, but inline markup stays attached to the text around
 * it (a badge rendered as `<span>·</span> <span>2nd</span>` is one run), and
 * each run remembers whether a `data-display-contents` wrapper directly wraps
 * its block.
 *
 * The wrapper is how LinkedIn hides the alternative badge with CSS, but the
 * same attribute is also used for layout, so it is a hint, not proof.
 */
function visibleTextRuns(html: string): TextRun[] {
  const cleaned = html.replace(/<(script|style|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  const runs: TextRun[] = [];
  const stack: Array<{ name: string; block: boolean; displayContents: boolean }> = [];
  let buffer = '';
  const flush = () => {
    const text = unescapeHtml(buffer).replace(/\s+/g, ' ').trim();
    buffer = '';
    if (!text) return;
    // A page-wide `data-display-contents` layout wrapper can enclose the whole
    // hero, so "any ancestor has the attribute" would mark the real badge too.
    // The hidden placeholder is wrapped *directly*: wrapper > badge block.
    const lastBlockIndex = (() => {
      for (let index = stack.length - 1; index >= 0; index -= 1) {
        if (stack[index]!.block) return index;
      }
      return -1;
    })();
    const lastBlock = stack[lastBlockIndex];
    const parent = stack[lastBlockIndex - 1];
    runs.push({
      text,
      inDisplayContents: Boolean(lastBlock && (lastBlock.displayContents || parent?.displayContents)),
    });
  };
  const tagPattern = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)([^>]*?)(\/?)>/g;
  let lastIndex = 0;
  for (let match = tagPattern.exec(cleaned); match; match = tagPattern.exec(cleaned)) {
    buffer += cleaned.slice(lastIndex, match.index);
    lastIndex = tagPattern.lastIndex;
    const closing = match[1] === '/';
    const name = match[2]!.toLowerCase();
    const attributes = match[3] ?? '';
    const selfClosing = match[4] === '/' || VOID_TAG.test(name);
    // Flush before opening a block (its text is outside) and before closing one
    // (its text is still inside the wrapper it may belong to).
    if (BLOCK_TAG.test(name)) flush();
    if (selfClosing) continue;
    if (closing) {
      const index = stack.map((entry) => entry.name).lastIndexOf(name);
      if (index !== -1) stack.length = index;
    } else {
      stack.push({ name, block: BLOCK_TAG.test(name), displayContents: DISPLAY_CONTENTS_ATTR.test(attributes) });
    }
  }
  buffer += cleaned.slice(lastIndex);
  flush();
  return runs;
}

/**
 * Read the profile's degree badge without deleting anything first. A badge
 * inside a `data-display-contents` wrapper is usually the hidden alternative,
 * so prefer an unwrapped one; fall back to the wrapped badge if it is the only
 * badge on the card. Deleting wrappers wholesale loses the real badge when
 * LinkedIn uses the attribute for layout too.
 */
function degreeFromCard(card: string): Degree {
  const candidates = visibleTextRuns(card).flatMap((run) => {
    const degree = normalizeDegree(run.text.match(DEGREE_LINE)?.[1]);
    return degree === null ? [] : [{ degree, inDisplayContents: run.inDisplayContents }];
  });
  return candidates.find((candidate) => !candidate.inDisplayContents)?.degree
    ?? candidates[0]?.degree
    ?? null;
}

export function extractJsonBlobs(html: string): unknown[] {
  const blobs: unknown[] = [];
  const candidates = [
    ...html.matchAll(/<code[^>]*>([\s\S]*?)<\/code>/gi),
    ...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi),
  ];
  for (const match of candidates) {
    const text = unescapeHtml(match[1] ?? '').trim();
    if (!text.startsWith('{') && !text.startsWith('[')) continue;
    try { blobs.push(JSON.parse(text)); } catch { /* not JSON, skip */ }
  }
  return blobs;
}

function walk(value: unknown, visit: (obj: Record<string, unknown>) => void): void {
  if (Array.isArray(value)) { for (const item of value) walk(item, visit); return; }
  if (value && typeof value === 'object') {
    visit(value as Record<string, unknown>);
    for (const child of Object.values(value as Record<string, unknown>)) walk(child, visit);
  }
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'text' in value && typeof (value as { text: unknown }).text === 'string') {
    return (value as { text: string }).text;
  }
  return '';
}

export function normalizeDegree(value: unknown): Degree {
  const numeric = typeof value === 'number' ? value : Number(value);
  return numeric === 1 || numeric === 2 || numeric === 3 ? (numeric as Degree) : null;
}

function companyFromHeadline(headline: string): string {
  const match = headline.match(/\bat\s+(.+)$/i);
  return match ? (match[1] ?? '').trim() : '';
}

export function mapSearchEntity(value: unknown): RawPerson | null {
  if (!value || typeof value !== 'object') return null;
  const obj = value as Record<string, unknown>;
  const slug = typeof obj.publicIdentifier === 'string' ? obj.publicIdentifier : '';
  if (!slug) return null;
  const type = typeof obj.$type === 'string' ? obj.$type : '';
  if (type && !ENTITY_TYPES.includes(type) && !type.endsWith('Profile')) return null;
  const first = textOf(obj.firstName);
  const last = textOf(obj.lastName);
  const headline = textOf(obj.headline);
  const distance = obj.distance && typeof obj.distance === 'object'
    ? (obj.distance as { distanceValue?: unknown }).distanceValue
    : undefined;
  return {
    profileSlug: slug,
    name: [first, last].filter(Boolean).join(' ') || slug,
    headline,
    company: companyFromHeadline(headline),
    profileUrl: `https://www.linkedin.com/in/${slug}/`,
    degree: normalizeDegree(distance),
    ...(typeof obj.locationName === 'string' ? { location: obj.locationName } : {}),
  };
}

function personFromResultCard(card: string, slug: string): RawPerson | null {
  const lines = stripTagsToLines(card);
  if (lines.length === 0) return null;
  const name = lines[0] ?? slug;
  const degreeIndex = lines.findIndex((line) => DEGREE_LINE.test(line));
  const degree = degreeIndex === -1 ? null : normalizeDegree(lines[degreeIndex]!.match(/([123])/)![1]);
  const headline = degreeIndex === -1 ? '' : (lines[degreeIndex + 1] ?? '');
  const candidate = degreeIndex === -1 ? undefined : lines[degreeIndex + 2];
  const location = candidate && !CONTROL_LINE.test(candidate) && !/^current:/i.test(candidate) ? candidate : undefined;
  const currentIndex = lines.findIndex((line) => /^current:\s/i.test(line));
  const company = (currentIndex === -1 ? undefined : lines[currentIndex + 1]) ?? companyFromHeadline(headline);
  return {
    profileSlug: slug,
    name,
    headline,
    company,
    profileUrl: `https://www.linkedin.com/in/${slug}/`,
    degree,
    ...(location ? { location } : {}),
  };
}

export interface ConnectionRow {
  profileSlug: string;
  name: string;
}

const CONNECTION_CARD_START = /(?=<(?:li|div|article)\b[^>]*\b(?:mn-connection-card|role=["']listitem["']))/i;
const PROFILE_HREF = /\bhref=["'](?:https?:\/\/(?:www\.)?linkedin\.com)?\/in\/([^/?#"']+)/i;
const CONNECTION_NAME = /\bclass=["'][^"']*\bmn-connection-card__name\b[^"']*["'][^>]*>([\s\S]*?)</i;

/**
 * Read the signed-in account's Connections list. The page is the single source
 * of truth for first-degree relationships; a name here is only a display label,
 * while the profile slug is the identity used for matching campaign targets.
 */
export function parseConnectionsHtml(html: string): ConnectionRow[] {
  // A zero-width split at position 0 does not create an empty leading chunk, so do not
  // discard index 0 here or the first connection card is lost whenever the HTML starts
  // with a card instead of page chrome.
  const cardChunks = html.split(CONNECTION_CARD_START);
  const chunks = cardChunks.some((chunk) => PROFILE_HREF.test(chunk))
    ? cardChunks
    : html.split(/(?=<a\b[^>]*\bhref=["'][^"']*\/in\/)/i);
  const seen = new Set<string>();
  const rows: ConnectionRow[] = [];
  for (const chunk of chunks) {
    const rawSlug = chunk.match(PROFILE_HREF)?.[1];
    if (rawSlug === undefined) continue;
    let slug = rawSlug;
    try { slug = decodeURIComponent(rawSlug); } catch { /* keep the literal href value */ }
    slug = slug.trim();
    if (slug.length === 0 || seen.has(slug)) continue;
    const lines = stripTagsToLines(chunk);
    const label = chunk.match(CONNECTION_NAME)?.[1] ?? '';
    const name = stripTagsToLines(label)[0]
      ?? lines.find((line) => line !== slug && !DEGREE_LINE.test(line) && !CONTROL_LINE.test(line))
      ?? slug;
    seen.add(slug);
    rows.push({ profileSlug: slug, name });
  }
  return rows;
}

export function parseSearchHtml(html: string): RawPerson[] {
  const seen = new Set<string>();
  const people: RawPerson[] = [];
  // Current LinkedIn renders one result per `role="listitem"` card; the legacy
  // embedded Voyager JSON is gone. Parse the cards, then fall back to the old
  // blobs so an older page shape still yields something.
  for (const card of html.split(/<[^>]*\brole="listitem"[^>]*>/i).slice(1)) {
    const slug = card.match(PROFILE_ANCHOR)?.[1];
    if (!slug || seen.has(slug)) continue;
    const person = personFromResultCard(card, slug);
    if (!person) continue;
    seen.add(slug);
    people.push(person);
  }
  if (people.length > 0) return people;
  for (const blob of extractJsonBlobs(html)) {
    walk(blob, (obj) => {
      const person = mapSearchEntity(obj);
      if (person && !seen.has(person.profileSlug)) {
        seen.add(person.profileSlug);
        people.push(person);
      }
    });
  }
  return people;
}

/**
 * The verified label only counts when it sits inside an anchor for THIS slug.
 * Matching the whole document instead would let another person's card (a
 * "people also viewed" entry, say) supply the name and degree — and a stray
 * `1st` there reads as "connected", the spec's worst failure.
 */
function profileLabelFor(html: string, slug: string): RegExpMatchArray | null {
  const re = new RegExp(
    `href="[^"]*linkedin\\.com/in/${escapeRegExp(slug)}(?:[/?#][^"]*)?"[^>]*>[\\s\\S]{0,4000}?aria-label="([^"]+?)\\s+Verified Profile\\s+[·•]?\\s*([123])(?:st|nd|rd)"`,
    'i',
  );
  return html.match(re);
}

function topCardHtml(html: string, slug: string): string {
  const anchorIndex = html.search(profileUrlPattern(slug));
  // No card for this slug: never scrape unrelated page text (that is how a
  // stranger once read as a 1st-degree connection).
  if (anchorIndex === -1) return '';
  const start = html.lastIndexOf('<', anchorIndex);
  return html.slice(start, start + 40_000);
}

export function parseProfileHtml(html: string, slug: string): RawProfile {
  const card = topCardHtml(html, slug);
  const lines = stripTagsToLines(card);
  const label = profileLabelFor(card, slug);
  // The visible badge on the top card wins over a verified-profile aria-label.
  // The label regex can otherwise latch onto a "more profiles" card that links
  // back to this slug but describes a different person.
  const degree = degreeFromCard(card) ?? normalizeDegree(label?.[2]);
  const name = lines.find((line) => line !== slug && !CONTROL_LINE.test(line) && !DEGREE_LINE.test(line))
    || (label?.[1] ?? '').trim()
    || slug;
  const headline = lines.find((line) => line !== name && line !== slug && !CONTROL_LINE.test(line)
    && !DEGREE_LINE.test(line) && !/^current:/i.test(line) && !/mutual connection/i.test(line)) ?? '';
  const currentIndex = lines.findIndex((line) => /^current:\s/i.test(line));
  const company = (currentIndex === -1 ? undefined : lines[currentIndex + 1]) ?? companyFromHeadline(headline);
  const mutual = lines.join(' ').match(/(\d+)\s+mutual connections?/i);
  // Only degree 1 (or an explicit pending state) proves a relationship. Absence of
  // a control must never read as "connected": a false positive makes the flow
  // message a stranger, the worst failure in the spec's risk table.
  const relationship: Relationship = degree === 1
    ? 'connected'
    : lines.some((line) => /^pending$/i.test(line)) ? 'pending' : 'none';
  return {
    profileSlug: slug,
    name,
    headline,
    company,
    degree: degree ?? null,
    relationship,
    ...(mutual ? { mutualConnections: Number(mutual[1]) } : {}),
  };
}

const AGE_UNITS_MS: Record<string, number> = {
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 604_800_000,
  month: 2_592_000_000,
  year: 31_536_000_000,
};

const NO_RESULTS_MARKER = /no matching jobs|no results found|didn'?t match|try a new search/i;

const WORKPLACE_BY_FACET: Record<string, WorkplaceType> = { '1': 'on_site', '2': 'remote', '3': 'hybrid' };

const JOB_URN = /jobPosting:(\d+)/;

/** Current LinkedIn job cards carry `componentkey="job-card-component-ref-<id>"`. */
const JOB_CARD_REF = /componentkey="job-card-component-ref-(\d+)"/g;
const POSTED_LINE = /^(?:posted\s+)?(.+?ago|just now|today|yesterday)$/i;

export function parseJobAge(text: string, now: Date): string | null {
  const cleaned = text.replace(/reposted\s+/i, '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (cleaned === 'now' || cleaned === 'just now' || cleaned === 'today') return now.toISOString();
  if (cleaned === 'yesterday') return new Date(now.getTime() - 86_400_000).toISOString();
  const match = cleaned.match(/^(\d+)\+?\s*(minute|hour|day|week|month|year)s?\s+ago/);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = AGE_UNITS_MS[match[2] ?? ''];
  if (unit === undefined || !Number.isFinite(amount)) return null;
  return new Date(now.getTime() - amount * unit).toISOString();
}

/** The facet urn is the authority; card words are the fallback; silence is `unknown`. */
export function normalizeWorkplaceType(...sources: unknown[]): WorkplaceType {
  for (const source of sources) {
    if (typeof source === 'boolean') {
      if (source) return 'remote';
      continue;
    }
    if (Array.isArray(source)) {
      const nested = normalizeWorkplaceType(...source);
      if (nested !== 'unknown') return nested;
      continue;
    }
    if (typeof source === 'string') {
      const facet = source.match(/workplaceType:(\d+)/)?.[1];
      const mapped = facet ? WORKPLACE_BY_FACET[facet] : undefined;
      if (mapped) return mapped;
      if (/\bremote\b|work from home/i.test(source)) return 'remote';
      if (/\bhybrid\b/i.test(source)) return 'hybrid';
      if (/\bon-?site\b/i.test(source)) return 'on_site';
    }
  }
  return 'unknown';
}

export function looksLikeNoResultsPage(html: string): boolean {
  return NO_RESULTS_MARKER.test(html);
}

const SEARCH_SHELL = /componentkey="SearchResults_[^"]*people"/i;

/**
 * The results-list shell being present is what separates a genuinely empty
 * page (valid end of results) from a page our selectors no longer understand
 * (a broken scrape that must not read as "no people"). The signal is
 * results-specific: the generic `LazyColumn` scaffold renders even when the
 * people cards fail to parse, so it must never count as a valid empty page.
 */
export function looksLikeSearchPage(html: string): boolean {
  return SEARCH_SHELL.test(html);
}

function firstString(value: unknown): string {
  return textOf(value).trim();
}

function isoOrNull(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString();
  if (typeof value === 'string') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return null;
}

function jobFromRecord(value: unknown, now: Date): RawJob | null {
  if (!value || typeof value !== 'object') return null;
  const obj = value as Record<string, unknown>;
  const urn = firstString(obj.entityUrn) || firstString(obj.trackingUrn) || firstString(obj.dashEntityUrn);
  const urnId = urn.match(JOB_URN)?.[1];
  const postingId = typeof obj.jobPostingId === 'number'
    ? String(obj.jobPostingId)
    : firstString(obj.jobPostingId) || urnId || '';
  const title = firstString(obj.title);
  if (!postingId || !title) return null;
  const postedText = firstString(obj.listedAtText) || firstString(obj.postedTimeAgo);
  const postedAt = isoOrNull(obj.listedAt) ?? (postedText ? parseJobAge(postedText, now) : null);
  return {
    postingId,
    title,
    company: firstString(obj.companyName) || firstString(obj.company),
    location: firstString(obj.formattedLocation) || firstString(obj.locationName),
    workplaceType: normalizeWorkplaceType(obj.workplaceTypes, obj.workplaceType, obj.workRemoteAllowed),
    url: `https://www.linkedin.com/jobs/view/${postingId}/`,
    postedText,
    postedAt,
  };
}

function capture(block: string, pattern: RegExp): string {
  const match = block.match(pattern);
  return match ? unescapeHtml((match[1] ?? '').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim() : '';
}

function companyLogoUrlFromCard(card: string): string | undefined {
  // Prefer explicit company-logo images on LinkedIn's CDN; fall back to any media.licdn.com image.
  const imgs = [...card.matchAll(/<img\b[^>]*\bsrc="([^"]+)"[^>]*>/gi)].map((m) => unescapeHtml(m[1] ?? ''));
  const logo = imgs.find((src) => /company-logo|logo/i.test(src) && /media\.licdn\.com/i.test(src))
    ?? imgs.find((src) => /media\.licdn\.com/i.test(src) && !/profile-displayphoto|ghost|banner|background/i.test(src));
  return logo && /^https?:\/\//i.test(logo) ? logo : undefined;
}

function jobCardsFromHtml(html: string, now: Date): RawJob[] {
  const jobs: RawJob[] = [];
  for (const block of html.split(/data-occludable-job-id="/).slice(1)) {
    const postingId = block.match(/^(\d+)/)?.[1];
    if (!postingId) continue;
    const title = capture(block, /class="[^"]*job-card-list__title[^"]*"[^>]*>([\s\S]*?)<\//);
    if (!title) continue;
    const postedText = capture(block, /<time[^>]*>([\s\S]*?)<\/time>/);
    const cardText = block.replace(/<[^>]+>/g, '');
    const companyLogoUrl = companyLogoUrlFromCard(block);
    jobs.push({
      postingId,
      title,
      company: capture(block, /class="[^"]*job-card-container__(?:primary-description|company-name)[^"]*"[^>]*>([\s\S]*?)<\//),
      location: capture(block, /class="[^"]*job-card-container__metadata-item[^"]*"[^>]*>([\s\S]*?)<\//),
      workplaceType: normalizeWorkplaceType(cardText),
      url: `https://www.linkedin.com/jobs/view/${postingId}/`,
      postedText,
      postedAt: postedText ? parseJobAge(postedText, now) : null,
      ...(companyLogoUrl ? { companyLogoUrl } : {}),
    });
  }
  return jobs;
}

/** The selected card shows `Selected, <title>`; some show `<title> (Verified job)`. */
function cleanJobTitle(text: string): string {
  return text.replace(/^selected,\s*/i, '').replace(/\s*\(verified job\)\s*$/i, '').trim();
}

function jobFromCard(card: string, id: string, now: Date): RawJob | null {
  const lines = stripTagsToLines(card);
  if (lines.length === 0) return null;
  const title = cleanJobTitle(lines[0] ?? '');
  if (!title) return null;
  let index = 1;
  if (cleanJobTitle(lines[index] ?? '') === title) index += 1;
  const company = lines[index] ?? '';
  index += 1;
  const locationLine = lines[index] ?? '';
  const location = locationLine.replace(/\s*\((?:remote|hybrid|on-?site)\)\s*$/i, '').trim();
  const postedLine = lines.find((line) => POSTED_LINE.test(line)) ?? '';
  const postedText = postedLine.replace(/^posted\s+/i, '').trim();
  const companyLogoUrl = companyLogoUrlFromCard(card);
  return {
    postingId: id,
    title,
    company,
    location,
    workplaceType: normalizeWorkplaceType(locationLine, card),
    url: `https://www.linkedin.com/jobs/view/${id}/`,
    postedText,
    postedAt: postedText ? parseJobAge(postedText, now) : null,
    ...(companyLogoUrl ? { companyLogoUrl } : {}),
  };
}

export function parseJobsHtml(html: string, now: Date): RawJob[] {
  const found = new Map<string, RawJob>();
  // Current LinkedIn job cards are keyed by componentkey ref; each ref appears
  // twice per card, so collapse on the id. Fall back to the old embedded JSON
  // and card markup if no refs are present.
  const starts: Array<{ id: string; index: number }> = [];
  const seenIds = new Set<string>();
  for (const match of html.matchAll(JOB_CARD_REF)) {
    const id = match[1]!;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    starts.push({ id, index: html.lastIndexOf('<', match.index) });
  }
  for (let i = 0; i < starts.length; i += 1) {
    const { id, index } = starts[i]!;
    const end = starts[i + 1]?.index ?? html.length;
    const job = jobFromCard(html.slice(index, end), id, now);
    if (job && !found.has(job.postingId)) found.set(job.postingId, job);
  }
  if (found.size > 0) return [...found.values()];
  for (const blob of extractJsonBlobs(html)) {
    walk(blob, (obj) => {
      const job = jobFromRecord(obj, now);
      if (job && !found.has(job.postingId)) found.set(job.postingId, job);
    });
  }
  for (const job of jobCardsFromHtml(html, now)) {
    if (!found.has(job.postingId)) found.set(job.postingId, job);
  }
  return [...found.values()];
}

/** The start of one message. It was an `li`; the overlay now renders it as a `div` inside the `li`, so either is read. */
const THREAD_ITEM_START = /<(?:li|div)\b[^>]*\bclass="([^"]*\bmsg-s-event-listitem\b[^"]*)"[^>]*>/gi;
const THREAD_BODY = /<(p|div)[^>]*class="[^"]*\bmsg-s-event-listitem__body\b[^"]*"[^>]*>([\s\S]*?)<\/\1>/i;
const THREAD_TIME = /<time\b([^>]*)>([\s\S]*?)<\/time>/gi;
/** The date heading LinkedIn puts before the first message of each day ("Sep 8, 2024", "Oct 20", "Today"). */
const THREAD_DAY_HEADING = /<time\b[^>]*\bclass="[^"]*\bmsg-s-message-list__time-heading\b[^"]*"[^>]*>([\s\S]*?)<\/time>/gi;
const THREAD_SENDER_LINK = /<a\b[^>]*\bmsg-s-event-listitem__link\b[^>]*>/i;
/** LinkedIn replaces a deleted message's text with this; it is not something either person wrote. */
const DELETED_MESSAGE_TEXT = 'This message has been deleted.';

function htmlFragmentToText(fragment: string): string {
  return unescapeHtml(
    fragment
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li)>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line !== '')
    .join(' ');
}

/**
 * Who wrote an item when its class says nothing. A conversation's older messages carry neither `--other` nor
 * `--self`, so the owner's own messages would be dropped. Every item names its sender in a profile link and its
 * mailbox owner in `data-event-urn`; a link to the mailbox owner is the owner's message, any other link is the
 * other person's. With either one missing nothing is guessed.
 */
function directionFromSender(opening: string, item: string): 'in' | 'out' | null {
  const owner = /data-event-urn="[^"]*fsd_profile:([^,")]+)/.exec(opening)?.[1];
  const link = THREAD_SENDER_LINK.exec(item)?.[0];
  const sender = link ? /\bhref="[^"]*\/in\/([^"/?]+)/.exec(link)?.[1] : undefined;
  if (!owner || !sender) return null;
  return sender === owner ? 'out' : 'in';
}

/**
 * Read the delivered messages out of an open LinkedIn conversation. Direction comes from the item class, or from
 * the sender link when the class is silent. LinkedIn groups several messages sent together under one sender link,
 * so a later item in that group has neither a class nor a link: it inherits the last known sender until another
 * item establishes one. A draft, a GIF or an empty-state item has no body and is skipped. `dayLabel` is the date
 * heading in force for the item, in LinkedIn's own words.
 */
export function parseThreadHtml(html: string): ThreadMessage[] {
  const messages: ThreadMessage[] = [];
  const headings = [...html.matchAll(THREAD_DAY_HEADING)].map((m) => ({ at: m.index ?? 0, label: htmlFragmentToText(m[1] ?? '') }));
  const starts = [...html.matchAll(THREAD_ITEM_START)];
  let groupDirection: 'in' | 'out' | null = null;
  for (const [index, match] of starts.entries()) {
    const classes = match[1] ?? '';
    const itemStart = match.index ?? 0;
    const begin = itemStart + match[0].length;
    const item = html.slice(begin, starts[index + 1]?.index ?? html.length);
    const explicitDirection = /\bmsg-s-event-listitem--other\b/.test(classes)
      ? 'in'
      : /\bmsg-s-event-listitem--self\b/.test(classes) ? 'out' : directionFromSender(match[0], item);
    if (explicitDirection !== null) groupDirection = explicitDirection;
    const direction = explicitDirection ?? groupDirection;
    if (direction === null) continue;
    const body = THREAD_BODY.exec(item);
    const text = body ? htmlFragmentToText(body[2] ?? '') : '';
    if (text === '' || text === DELETED_MESSAGE_TEXT) continue;
    // The item's own time. The next day's heading can sit at the end of this slice, so a heading is never a time.
    const time = [...item.matchAll(THREAD_TIME)].find((t) => !/\bmsg-s-message-list__time-heading\b/.test(t[1] ?? ''));
    const atText = time ? htmlFragmentToText(time[2] ?? '') : '';
    const dayLabel = headings.filter((h) => h.at < itemStart).pop()?.label;
    messages.push({ direction, text, ...(atText ? { atText } : {}), ...(dayLabel ? { dayLabel } : {}) });
  }
  return messages;
}

const JOB_DESCRIPTION_CONTAINERS = [
  /<div[^>]*\bid="job-details"[^>]*>/i,
  /<div[^>]*class="[^"]*\bjobs-description-content__text\b[^"]*"[^>]*>/i,
  /<div[^>]*class="[^"]*\bjobs-description__content\b[^"]*"[^>]*>/i,
  /<div[^>]*class="[^"]*\bshow-more-less-html__markup\b[^"]*"[^>]*>/i,
];

/** Return the inner HTML of the `tag` element opened by `opening`, balancing nested elements of the same tag. */
function innerHtml(html: string, opening: RegExpExecArray, tag: 'div' | 'span'): string {
  const start = opening.index + opening[0].length;
  const tokens = new RegExp(`</?${tag}\\b[^>]*>`, 'gi');
  tokens.lastIndex = start;
  let depth = 1;
  for (let match = tokens.exec(html); match !== null; match = tokens.exec(html)) {
    depth += match[0].startsWith('</') ? -1 : 1;
    if (depth === 0) return html.slice(start, match.index);
  }
  return html.slice(start);
}

/** Return the inner HTML of the div opened at `opening.index`, balancing nested divs. */
function divInnerHtml(html: string, opening: RegExpExecArray): string {
  return innerHtml(html, opening, 'div');
}

/**
 * LinkedIn's current layout renders the description in an expandable span with no stable class.
 * The "About the job" heading precedes it; the company blurb uses the same span, so prefer the
 * box after that heading and only fall back to the first box on a page without the heading.
 */
const EXPANDABLE_BOX = /<span[^>]*\bdata-testid="expandable-text-box"[^>]*>/gi;
const ABOUT_THE_JOB = />\s*About the job\s*</i;

function expandableDescription(html: string): string {
  const headingAt = ABOUT_THE_JOB.exec(html)?.index ?? 0;
  for (const from of headingAt > 0 ? [headingAt, 0] : [0]) {
    EXPANDABLE_BOX.lastIndex = from;
    const opening = EXPANDABLE_BOX.exec(html);
    if (opening === null) continue;
    // The trailing "… more" control is a button inside the box, not description text.
    const text = htmlFragmentToLines(innerHtml(html, opening, 'span').replace(/<button\b[^>]*>[\s\S]*?<\/button>/gi, ''));
    if (text !== '') return text;
  }
  return '';
}

/** Read the visible job description from a detail page. Empty means no container matched. */
export function parseJobDetailHtml(html: string): { description: string } {
  for (const pattern of JOB_DESCRIPTION_CONTAINERS) {
    const opening = pattern.exec(html);
    if (!opening) continue;
    const text = htmlFragmentToLines(divInnerHtml(html, opening));
    if (text !== '') return { description: text };
  }
  return { description: expandableDescription(html) };
}

function htmlFragmentToLines(fragment: string): string {
  return unescapeHtml(
    fragment
      .replace(/<(script|style|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<li[^>]*>/gi, '\n• ')
      .replace(/<\/(p|div|li|h[1-6]|ul|ol)>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line !== '')
    .join('\n');
}

/** One conversation in the Messaging dock's list, read without opening it. */
export interface InboxRow {
  /** As LinkedIn shows it, e.g. "Yousuf J." (first name and last initial) or a comma list for a group. */
  name: string;
  /** The latest message with the sender prefix removed. */
  snippet: string;
  /** Who sent the latest message; `unknown` when the snippet has no "Name:" prefix (deleted, system, sponsored). */
  direction: 'in' | 'out' | 'unknown';
  /** The label LinkedIn shows: a date like "Oct 20" or a clock time for today. */
  dateLabel: string;
  group: boolean;
}

const INBOX_CARD = /<div[^>]*\bclass="[^"]*\bmsg-conversation-card\b(?!_)[^"]*"[^>]*>/gi;
const INBOX_NAME = /<h3[^>]*\bmsg-conversation-card__participant-names\b[^>]*>([\s\S]*?)<\/h3>/i;
const INBOX_TIME = /<time[^>]*>([\s\S]*?)<\/time>/i;
const INBOX_SNIPPET = /<p[^>]*\bmsg-overlay-list-bubble__message-snippet[^>]*>([\s\S]*?)<\/p>/i;

/**
 * Parse the conversation list from the Messaging dock. Nothing here opens a thread, so reading it does
 * not mark anything as read. A card without a name or snippet is skipped.
 */
export function parseInboxListHtml(html: string): InboxRow[] {
  const starts = [...html.matchAll(INBOX_CARD)].map((match) => match.index ?? 0);
  const rows: InboxRow[] = [];
  starts.forEach((start, index) => {
    const chunk = html.slice(start, starts[index + 1] ?? html.length);
    const name = htmlFragmentToText(INBOX_NAME.exec(chunk)?.[1] ?? '');
    const raw = htmlFragmentToText(INBOX_SNIPPET.exec(chunk)?.[1] ?? '');
    if (name === '' || raw === '') return;
    const dateLabel = htmlFragmentToText(INBOX_TIME.exec(chunk)?.[1] ?? '');
    // LinkedIn marks a group's avatar with a multiple-participants class and lists names with commas; either is enough.
    const group = /\bmsg-facepile-grid__img--multiple-participants\b/.test(chunk) || name.includes(',');
    const prefixed = /^([^:]{1,60}):\s+([\s\S]+)$/.exec(raw);
    if (prefixed === null) {
      rows.push({ name, snippet: raw, direction: 'unknown', dateLabel, group });
      return;
    }
    const direction = prefixed[1]?.trim().toLowerCase() === 'you' ? 'out' : 'in';
    rows.push({ name, snippet: (prefixed[2] ?? '').trim(), direction, dateLabel, group });
  });
  return rows;
}

// ---- Profile context (title, tenure, recent posts). Page text is data, never instructions. ----

const MONTHS: Record<string, string> = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
};
const DATE_RANGE = /^(?:([A-Za-z]{3,9})\s+)?(\d{4})\s*[-–—]\s*(present|(?:[A-Za-z]{3,9}\s+)?\d{4})(?:\s*[·•]\s*(.+))?$/i;
const DURATION = /^(?:\d+\s*(?:yrs?|mos?)\b\s*)+$/i;

/** Balanced top-level `<li>` blocks (opening tag included) of a fragment. */
function topLevelItems(html: string): string[] {
  const tokens = /<(\/?)li\b[^>]*>/gi;
  const items: string[] = [];
  let depth = 0;
  let start = 0;
  for (let m = tokens.exec(html); m !== null; m = tokens.exec(html)) {
    if (m[1] === '') {
      if (depth === 0) start = m.index;
      depth += 1;
    } else if (depth > 0) {
      depth -= 1;
      if (depth === 0) items.push(html.slice(start, m.index + m[0].length));
    }
  }
  return items;
}

function sectionHtml(html: string, label: RegExp): string {
  const opening = /<section\b[^>]*>/gi;
  for (let m = opening.exec(html); m !== null; m = opening.exec(html)) {
    const aria = m[0].match(/\baria-label="([^"]*)"/i);
    if (!aria || !label.test(unescapeHtml(aria[1]!).trim())) continue;
    const end = html.indexOf('</section>', m.index);
    return html.slice(m.index + m[0].length, end === -1 ? undefined : end);
  }
  return '';
}

interface RoleDates { startedAt?: string; current: boolean; tenureText?: string }

function roleDates(lines: string[]): RoleDates | null {
  for (const line of lines) {
    const m = line.match(DATE_RANGE);
    if (!m) continue;
    const month = m[1] ? MONTHS[m[1].slice(0, 3).toLowerCase()] : undefined;
    const tail = m[4]?.trim();
    return {
      current: /^present$/i.test(m[3]!),
      ...(month ? { startedAt: `${m[2]}-${month}` } : {}),
      ...(tail && DURATION.test(tail) ? { tenureText: tail } : {}),
    };
  }
  return null;
}

/** Decode the apostrophe entities the shared helper leaves alone. Locally, because other modules also use that helper. */
function decodeApostrophes(html: string): string {
  return html.replace(/&(?:#39|#x27|apos);/gi, "'");
}

/** Longest value any stored context field may hold; mirrors the import schema's cap. */
const FIELD_MAX = 500;

/**
 * Cut to at most `max` code points (never splitting a surrogate pair), on a word
 * boundary when one falls in the last 40% of the allowance, with "…" appended
 * only when something was cut. Text is never altered otherwise.
 */
function truncateText(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  const head = chars.slice(0, max + 1);
  const space = head.lastIndexOf(' ');
  const cut = space >= Math.floor(max * 0.6) ? head.slice(0, space) : head.slice(0, max);
  return `${cut.join('').trimEnd()}…`;
}

function fieldText(text: string): string {
  // The import schema counts UTF-16 units, so astral characters need a smaller code point budget.
  let max = FIELD_MAX - 1;
  let out = truncateText(text, max);
  while (out.length > FIELD_MAX) { max -= 10; out = truncateText(text, max); }
  return out;
}

/**
 * Current role from the Experience section. A role is current only when its
 * date range ends in "Present"; anything unrecognised yields null, never a guess.
 */
export function parseEmployment(html: string, observedAt: string): EmploymentContext | null {
  const section = sectionHtml(decodeApostrophes(html), /^experience$/i);
  if (!section) return null;
  for (const entry of topLevelItems(section)) {
    const inner = entry.replace(/^<li\b[^>]*>/i, '').replace(/<\/li>\s*$/i, '');
    const headerEnd = inner.search(/<ul\b/i);
    const headerLines = stripTagsToLines(headerEnd === -1 ? inner : inner.slice(0, headerEnd));
    // A company group nests role items that carry their own date range. A single
    // role's bulleted description nests items too, but none of them has dates.
    const roles = topLevelItems(inner)
      .map((role) => stripTagsToLines(role.replace(/<ul\b[\s\S]*$/i, '')))
      .filter((lines) => roleDates(lines) !== null);
    if (roles.length > 0) {
      const company = headerLines[0];
      for (const lines of roles) {
        const dates = roleDates(lines);
        if (dates?.current && lines[0] && !DATE_RANGE.test(lines[0])) {
          return build(lines[0], company, dates, observedAt);
        }
      }
    } else {
      const dates = roleDates(headerLines);
      if (dates?.current && headerLines[0] && !DATE_RANGE.test(headerLines[0])) {
        const company = headerLines[1] && !DATE_RANGE.test(headerLines[1]) ? headerLines[1].split(/\s*[·•]\s*/)[0] : undefined;
        return build(headerLines[0], company, dates, observedAt);
      }
    }
  }
  return null;
}

function build(title: string, company: string | undefined, dates: RoleDates, observedAt: string): EmploymentContext {
  return {
    currentTitle: fieldText(title),
    ...(company ? { currentCompany: fieldText(company) } : {}),
    ...(dates.startedAt ? { startedAt: dates.startedAt } : {}),
    ...(dates.tenureText ? { tenureText: fieldText(dates.tenureText) } : {}),
    observedAt,
  };
}

const POST_CARD = /<div\b[^>]*class="[^"]*\bfeed-shared-update-v2\b(?!_)[^"]*"[^>]*>/gi;
const POST_HREF = /href="((?:https?:\/\/(?:www\.)?linkedin\.com)?\/feed\/update\/urn:li:[A-Za-z]+:\d+)\/?(?:[?#][^"]*)?"/i;
const NESTED_UPDATE = /<div\b[^>]*class="[^"]*\b(?:update-components-mini-update-v2|feed-shared-reshared)\b[^"]*"[^>]*>/i;
const POST_TEXT = /<div\b[^>]*class="[^"]*\bupdate-components-text\b[^"]*"[^>]*>/i;
const POST_MAX = 280;

/** Absolute dates only: `YYYY-MM-DD` stays date-only, a full timestamp becomes ISO. Anything looser is rejected. */
function absoluteDate(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const v = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const d = new Date(`${v}T00:00:00.000Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v) ? v : undefined;
  }
  if (/^\d{4}-\d{2}-\d{2}T/.test(v)) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
  }
  return undefined;
}

/** Remove balanced nested update blocks (the reshared original) from a card. */
function withoutNestedUpdates(html: string): string {
  let out = html;
  for (let m = NESTED_UPDATE.exec(out); m !== null; m = NESTED_UPDATE.exec(out)) {
    const inner = divInnerHtml(out, m);
    out = out.slice(0, m.index) + out.slice(m.index + m[0].length + inner.length).replace(/^<\/div>/i, '');
  }
  return out;
}

/** The person's own recent posts, as listed (newest first). Reposts without own text are skipped. */
export function parseRecentPosts(html: string, observedAt: string, limit: number): RecentPostContext[] {
  if (limit <= 0) return [];
  html = decodeApostrophes(html);
  const starts = [...html.matchAll(POST_CARD)].map((m) => m.index!);
  const posts: RecentPostContext[] = [];
  for (let i = 0; i < starts.length && posts.length < limit; i += 1) {
    const card = html.slice(starts[i], starts[i + 1] ?? html.length);
    const href = card.match(POST_HREF)?.[1];
    if (!href) continue;
    const own = withoutNestedUpdates(card);
    const textOpening = POST_TEXT.exec(own);
    if (!textOpening) continue;
    const text = truncateText(stripTagsToLines(divInnerHtml(own, textOpening)).join(' ').replace(/\s+/g, ' ').trim(), POST_MAX);
    if (!text) continue;
    // Read from the person's own markup only: a reshared original's date is not theirs.
    const postedAt = absoluteDate(own.match(/<time\b[^>]*\bdatetime="([^"]+)"/i)?.[1]);
    const postUrl = href.startsWith('/') ? `https://www.linkedin.com${href}/` : `${href.replace(/^http:/, 'https:')}/`;
    if (postUrl.length > 2_000) continue;
    posts.push({ postUrl, ...(postedAt ? { postedAt } : {}), text, observedAt });
  }
  return posts;
}
