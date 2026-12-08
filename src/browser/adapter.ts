import type { Degree, EmploymentContext, RecentPostContext, InviteOutcome, MessageOutcome, MediaKind, MediaRecord, MediaSource, RawJob, RawPerson, RawProfile, Relationship, SessionInfo, ThreadMessage } from '../types.js';
import type { Locator } from 'playwright';
import type { MediaSink } from '../media/sink.js';
import { mediaImagesSelector, personCardSelector, pickMediaImageIndex } from '../media/locate.js';
import { companyMediaKey, personMediaKey } from '../media/paths.js';
import { ensureSession, type SessionHandle } from './session.js';
import { LINKEDIN, SELECTORS } from './linkedin.js';
import { captureArtifacts, withArtifacts } from './artifacts.js';
import { collectConnections, SCROLL_TO_BOTTOM_EXPRESSION } from './connections.js';
import { withRetry } from './retry.js';
import { looksLikeNoResultsPage, looksLikeSearchPage, parseJobDetailHtml, parseJobsHtml, parseEmployment, parseProfileHtml, parseRecentPosts, parseSearchHtml, parseThreadHtml, parseInboxListHtml, type InboxRow } from './parsers.js';
import { DEFAULT_POSTED_WITHIN_DAYS, isWantedJob, selectRecentJobs } from '../domain/jobs.js';
import { collectJobCards } from './job-paging.js';
import { companyIdFromUrl, companySlugFromUrl, isCompanyPageUrl, parseCompanyIdFromHtml, parseSoleCompanySlugFromSearchHtml } from '../domain/company.js';
import { AppError, LOGIN_STEPS } from '../errors.js';
import { assertSendableText } from '../domain/validation.js';
import { expandRegion } from './regions.js';

const PAGE_SIZE = 10;

export interface SearchInput {
  companyId: string;
  firstDegreeOnly?: boolean;
  limit?: number;
  maxPages?: number;
  /** Called before each page after the first, so callers control pacing. */
  pace?: () => Promise<void>;
}

export interface SearchJobsInput {
  keywords: string;
  location: string;
  limit?: number;
  /** Only postings from the last N days (default 7). */
  postedWithinDays?: number;
}

export interface JobSearchResult {
  jobs: RawJob[];
  hiddenRemote: number;
  /** Postings dropped for being older than the window. */
  droppedStale: number;
  /** Returned postings whose age could not be read, so the window was not checked for them. */
  undated: number;
  /** The place LinkedIn was actually asked about (its own display name), so a caller can tell if it was not the one meant. */
  searchedLocation?: string;
}

/** One hit from LinkedIn's place lookup. */
interface GeoHit {
  id: string;
  displayName: string;
}

export interface ReadThreadOptions {
  /** Checked on the messages rendered so far, before every scroll; true stops the scrolling. */
  stopWhen?: (messages: ThreadMessage[]) => boolean;
  /** Stop once this many messages are loaded (default 200). */
  maxMessages?: number;
  /** Stop after this many scroll steps (default 25). */
  maxSteps?: number;
}

export interface ThreadRead {
  messages: ThreadMessage[];
  /** True only when scrolling up added nothing twice in a row. A hit cap or a satisfied `stopWhen` leaves it false. */
  reachedTop: boolean;
}

const DEFAULT_MAX_MESSAGES = 200;
const DEFAULT_MAX_STEPS = 25;
/**
 * LinkedIn restores the last open conversation about a second after a profile loads (seen live: nothing at load, the
 * previous person's bubble at +1s). Cleanup that runs before that sees nothing open, and the next Message click then
 * keeps the restored bubble instead of opening this person's.
 */
const OVERLAY_SETTLE_MS = 1_000;
const OVERLAY_SETTLE_QUIET_ROUNDS = 2;
const OVERLAY_SETTLE_MAX_ROUNDS = 6;
/** How long one scroll step waits for LinkedIn to render an older batch. */
const OLDER_BATCH_WAIT_MS = 2_000;
const OLDER_BATCH_POLL_MS = 250;

export interface Browser {
  info(): Promise<SessionInfo>;
  ensure(): Promise<SessionInfo>;
  searchPeople(input: SearchInput): Promise<RawPerson[]>;
  resolveCompanyId(input: { company: string; companyUrl?: string }): Promise<string>;
  /** Open a company page and capture its logo. Always navigates, even when the URL already carries the id. */
  captureCompanyMedia(input: { company: string; pageUrl: string }): Promise<void>;
  getProfile(slug: string): Promise<RawProfile>;
  checkRelationship(slugs: string[]): Promise<Array<{ slug: string; relationship: Relationship; degree: Degree }>>;
  searchJobs(input: SearchJobsInput): Promise<JobSearchResult>;
  sendInvite(slug: string, note?: string): Promise<InviteOutcome>;
  /**
   * `recipientName` is the person the text is meant for. The adapter refuses to
   * type or send unless the open conversation identifies that person, so a
   * stale overlay can never receive someone else's message.
   */
  sendMessage(slug: string, text: string, recipientName: string): Promise<MessageOutcome>;
  /** Clear an unsent draft in this person's verified conversation. Never sends. */
  clearDraft(slug: string, recipientName: string): Promise<{ cleared: boolean; text?: string }>;
  /** Put exact text into this person's verified conversation editor. Never sends. */
  setDraft(slug: string, recipientName: string, text: string): Promise<{ ok: true; text: string }>;
  /**
   * Read the existing conversation with this person, without sending anything.
   * Returns [] when the thread has no delivered messages yet.
   */
  readThread(slug: string, recipientName: string): Promise<ThreadMessage[]>;
  /**
   * Like `readThread`, and with `opts` it also scrolls the conversation upward, re-reading after each step, until
   * `stopWhen` holds, the top is reached, or a cap is hit (defaults: 200 messages, 25 scroll steps). A hit cap
   * reports `reachedTop: false` and never fails the read. Without `opts` only the visible window is read and
   * `reachedTop` is false. Read-only: it scrolls and never types or clicks Send.
   */
  readThreadFull(slug: string, recipientName: string, opts?: ReadThreadOptions): Promise<ThreadRead>;
  /**
   * Read the Messaging dock's conversation list (who, latest snippet, who sent it) without opening any
   * thread, so nothing is marked as read. Returns every row; the caller decides which ones matter.
   */
  readInboxList(): Promise<InboxRow[]>;
  /**
   * Dismiss every visible messaging conversation, minimized ones included, so a
   * leftover overlay cannot block the next send. Never navigates and never
   * types. A conversation whose composer holds text is left open and reported
   * in `drafts` rather than discarded.
   */
  closeOverlay(): Promise<OverlayState>;
  /** Read a job posting's description text. */
  getJobDescription(url: string): Promise<{ description: string }>;
  isReady(): Promise<{ ready: boolean; info?: SessionInfo }>;
  /**
   * Read-only context for one person: the current role from the profile page, then their recent posts from
   * the recent-activity page. Exactly two navigations. A failing activity page yields no posts; a failing
   * profile page throws.
   */
  getProfileContext(slug: string, opts: { postLimit: number }): Promise<{ employment: EmploymentContext | null; posts: RecentPostContext[] }>;
}

/** Case-, accent-, and punctuation-insensitive form used to compare names. */
function normaliseName(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The text as LinkedIn would render it for comparison: composed, whitespace collapsed, trimmed. */
export function normalizeMessageText(value: string): string {
  return value.normalize('NFC').replace(/\s+/g, ' ').trim();
}

/**
 * How many delivered message bodies read exactly as `text`. Delivery is confirmed by this count going
 * up across the click, never by a prefix match: two messages that open the same way (a template) must
 * not confirm each other, and neither may an identical message sent earlier.
 */
export function deliveredCount(bodies: readonly string[], text: string): number {
  const wanted = normalizeMessageText(text);
  return bodies.filter((body) => normalizeMessageText(body) === wanted).length;
}

/** Errors from the recent-activity read that must not be swallowed into "no posts". */
const ACTIVITY_FATAL: ReadonlySet<string> = new Set(['SESSION_EXPIRED', 'RATE_LIMITED', 'MCP_STANDBY', 'BROWSER_BUSY', 'SHUTTING_DOWN']);

const CONFIRM_POLL_MS = 500;
/** How long an in-page read of the verified conversation bubble may wait for it to resolve. */
const BUBBLE_EVALUATE_TIMEOUT_MS = 5_000;
/** About 15 seconds of polling for the delivered bubble. */
const CONFIRM_POLLS = 30;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * True when a candidate name is exactly the recipient's. Candidates come from
 * the thread header (existing conversations) or the recipient pill (a brand-new
 * compose, whose header only says "New message"). Exact equality means a group
 * thread or a similarly named person can never satisfy the check.
 */
function namesRecipient(candidates: string[], recipientName: string): boolean {
  const target = normaliseName(recipientName);
  if (target === '') return false;
  return candidates
    .map((candidate) => normaliseName(candidate))
    .some((candidate) => candidate === target);
}

interface ConversationScope {
  bubble: Locator;
}

export interface OverlayState {
  /** True when no conversation remains and every frame could be inspected. */
  closed: boolean;
  /** False when a frame could not be counted, so `closed` cannot be trusted. */
  complete: boolean;
  /** Conversations still visible after the attempt (minimized ones included). */
  remaining: number;
  /** Recipient names still open; deduplicated, so not a per-bubble mapping. */
  recipients: string[];
  /** Recipients whose conversation was left open because its composer held text. */
  drafts: string[];
}

/** The best hit for what was typed: an exact name, then one that starts with it plus a comma, then a prefix, then LinkedIn's first. */
function pickGeoHit(hits: GeoHit[], text: string): GeoHit | undefined {
  const wanted = text.trim().toLowerCase();
  const name = (hit: GeoHit): string => hit.displayName.toLowerCase();
  return (
    hits.find((hit) => name(hit) === wanted) ??
    hits.find((hit) => name(hit).startsWith(`${wanted},`)) ??
    hits.find((hit) => name(hit).startsWith(wanted)) ??
    hits[0]
  );
}

export class PlaywrightBrowser implements Browser {
  /** Place text (lower-cased) to the LinkedIn place it resolved to. A place keeps its id, so each is looked up once. */
  private readonly geoCache = new Map<string, GeoHit>();

  constructor(
    private readonly session: SessionHandle,
    private readonly artifactsDir: string,
    private readonly now: () => Date = () => new Date(),
    /** Optional so tests that do not care about media need no stub. Production always passes one. */
    private readonly media: MediaSink = { capture: async () => undefined },
  ) {}

  info(): Promise<SessionInfo> {
    return ensureSession(this.session);
  }

  ensure(): Promise<SessionInfo> {
    return ensureSession(this.session);
  }

  async isReady(): Promise<{ ready: boolean; info?: SessionInfo }> {
    try {
      const info = await ensureSession(this.session, { maxAgeMs: 5000 });
      return { ready: true, info };
    } catch {
      return { ready: false };
    }
  }

  private async navigate(url: string, step: string): Promise<string> {
    await ensureSession(this.session);
    return withArtifacts(this.session.page, this.artifactsDir, step, () =>
      withRetry(async () => {
        await this.session.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        await this.session.page.waitForTimeout(2_000);
        return this.session.page.content();
      }),
    );
  }

  /**
   * Screenshot the photo or logo inside `scope` into the media sink. Best-effort:
   * a scope with no usable image, a failed screenshot, or an unwritable directory
   * leaves the parent operation unaffected.
   */
  private async captureScopedMedia(kind: MediaKind, key: string, source: MediaSource, scope: string): Promise<MediaRecord | undefined> {
    try {
      return await this.media.capture({ kind, key, source }, async (absPath) => {
        const images = this.session.page.locator(mediaImagesSelector(scope));
        const count = await images.count();
        const srcs: Array<string | undefined> = [];
        for (let index = 0; index < count; index += 1) {
          srcs.push((await images.nth(index).getAttribute('src')) ?? undefined);
        }
        const chosen = pickMediaImageIndex(srcs, kind);
        if (chosen === undefined) throw new Error('no usable image in scope');
        await images.nth(chosen).screenshot({ path: absPath, timeout: 5_000 });
      });
    } catch {
      // Best-effort: never break the parent operation.
      return undefined;
    }
  }

  async captureCompanyMedia(input: { company: string; pageUrl: string }): Promise<void> {
    await this.navigate(input.pageUrl.split('?')[0] as string, 'company');
    const landed = this.session.page.url();
    if (/\/(login|authwall|checkpoint|uas\/)/.test(landed)) {
      throw new AppError('SESSION_EXPIRED', 'LinkedIn redirected to a login or verification page.', `To refresh the session, ${LOGIN_STEPS}. Then retry.`);
    }
    const record = await this.captureScopedMedia('company', companyMediaKey(input.company), 'company_page', 'main');
    // Reported to the caller (a backfill) so a miss is explained instead of silent.
    if (record === undefined) {
      const page = this.session.page;
      const inMain = await page.locator(mediaImagesSelector('main')).count().catch(() => -1);
      const anywhere = await page.locator('img').count().catch(() => -1);
      const title = (await page.title().catch(() => '')).slice(0, 60);
      // A bot-check interstitial is a wall, not a missing logo: stop the run instead of poking it again.
      if (/just a moment|security (check|verification)|verify you are|captcha/i.test(title)) {
        throw new AppError('RATE_LIMITED', `LinkedIn served a bot check ("${title}") at ${new URL(landed).pathname}.`, 'Wait a few hours before capturing more media; do not retry now.');
      }
      throw new AppError('SELECTOR_FAILED', `No usable logo image on the company page (main img ${inMain}, page img ${anywhere}, title "${title}", at ${new URL(landed).pathname}).`, 'Skip this company; its page has no logo to capture.');
    }
  }

  async resolveCompanyId(input: { company: string; companyUrl?: string }): Promise<string> {
    // An id written into the URL itself needs no page load.
    const fromUrl = input.companyUrl ? companyIdFromUrl(input.companyUrl) : null;
    if (fromUrl) return fromUrl;
    const asPage = input.companyUrl && isCompanyPageUrl(input.companyUrl) ? input.companyUrl.split('?')[0] as string : undefined;
    if (asPage) {
      const companyHtml = await this.navigate(asPage, 'company');
      await this.captureScopedMedia('company', companyMediaKey(input.company), 'company_page', 'main');
      const id = parseCompanyIdFromHtml(companyHtml, companySlugFromUrl(asPage));
      if (id) return id;
    } else {
      // A companies search yields slugs, not ids, and only when it is unambiguous.
      const slug = parseSoleCompanySlugFromSearchHtml(await this.navigate(LINKEDIN.companyLookup(input.company), 'company-search'));
      if (slug) {
        const companyPageHtml = await this.navigate(LINKEDIN.companyPage(slug), 'company');
        await this.captureScopedMedia('company', companyMediaKey(input.company), 'company_page', 'main');
        const id = parseCompanyIdFromHtml(companyPageHtml, slug);
        if (id) return id;
      }
    }
    throw new AppError(
      'COMPANY_NOT_FOUND',
      `Could not resolve a LinkedIn company id for "${input.company}"`,
      'Pass the company page URL as companyUrl (https://www.linkedin.com/company/acme/), or set the numeric id directly with companyId on create_campaign or update_campaign (it is the number in the People page address after currentCompany=). In the dashboard, open the campaign and use "LinkedIn company" to set, change or clear them.',
    );
  }

  async searchPeople(input: SearchInput): Promise<RawPerson[]> {
    const limit = input.limit ?? 25;
    const maxPages = input.maxPages ?? 3;
    const pace = input.pace ?? (async () => { await this.session.page.waitForTimeout(2_000); });
    const seen = new Set<string>();
    const people: RawPerson[] = [];
    for (let page = 1; page <= maxPages && people.length < limit; page += 1) {
      if (page > 1) await pace();
      const html = await this.navigate(LINKEDIN.searchPeople(input.companyId, input.firstDegreeOnly ?? false, page), `search-${page}`);
      const parsed = await withArtifacts(this.session.page, this.artifactsDir, `search-parse-${page}`, async () => {
        const found = parseSearchHtml(html);
        // Empty is ambiguous. Page 1 must be a real, parseable result page: only an
        // explicit no-results marker may mean "no people". Past page 1 an empty page
        // is the normal end of results, so a present shell is accepted there.
        const endOfResults = looksLikeNoResultsPage(html) || (page > 1 && looksLikeSearchPage(html));
        if (found.length === 0 && !endOfResults) {
          throw new Error('the people page contained no recognizable results');
        }
        return found;
      });
      const fresh = parsed.filter((person) => !seen.has(person.profileSlug));
      if (fresh.length === 0) break;
      for (const person of fresh) {
        seen.add(person.profileSlug);
        people.push(person);
        await this.captureScopedMedia('person', personMediaKey(person.profileSlug), 'search', personCardSelector(person.profileSlug));
      }
      if (parsed.length < PAGE_SIZE) break;
    }
    return people.slice(0, limit);
  }

  async getProfile(slug: string): Promise<RawProfile> {
    const html = await this.navigate(LINKEDIN.profile(slug), 'profile');
    await this.captureScopedMedia('person', personMediaKey(slug), 'profile', 'main');
    return parseProfileHtml(html, slug);
  }

  async getProfileContext(slug: string, opts: { postLimit: number }): Promise<{ employment: EmploymentContext | null; posts: RecentPostContext[] }> {
    const limit = Math.min(5, Math.max(0, Math.floor(Number.isFinite(opts.postLimit) ? opts.postLimit : 0)));
    const observedAt = this.now().toISOString();
    const profileHtml = await this.navigate(LINKEDIN.profile(slug), 'profile-context');
    const employment = parseEmployment(profileHtml, observedAt);
    let posts: RecentPostContext[] = [];
    try {
      const activityHtml = await this.navigate(LINKEDIN.profileActivity(slug), 'profile-activity');
      const landed = this.session.page.url();
      if (landed.includes('/login') || landed.includes('/authwall')) {
        throw new AppError('SESSION_EXPIRED', 'LinkedIn redirected to the login wall.', `To refresh the session, ${LOGIN_STEPS}. Then retry.`);
      }
      posts = parseRecentPosts(activityHtml, observedAt, limit).slice(0, limit);
    } catch (err) {
      // Session, login-wall and rate-limit errors surface as they do for every other read; a failed
      // navigation or an unparseable activity page (SELECTOR_FAILED and the like) degrades to no posts.
      if (err instanceof AppError && ACTIVITY_FATAL.has(err.code)) throw err;
      posts = [];
    }
    return { employment, posts };
  }

  async checkRelationship(slugs: string[]): Promise<Array<{ slug: string; relationship: Relationship; degree: Degree }>> {
    if (slugs.length === 0) return [];
    // One load of the signed-in account's Connections page replaces one profile
    // visit per target. Matching stays scoped to the profile slug from each card.
    await this.navigate(LINKEDIN.connections, 'connections');
    const rows = await collectConnections({
      content: () => this.session.page.content(),
      scrollToBottom: async () => { await this.session.page.evaluate(SCROLL_TO_BOTTOM_EXPRESSION); },
      pause: (ms) => this.session.page.waitForTimeout(ms),
    }, slugs);
    const connected = new Set(rows.map((row) => row.profileSlug.toLowerCase()));
    return slugs.map((slug) => {
      const isConnected = connected.has(slug.toLowerCase());
      return { slug, relationship: isConnected ? 'connected' : 'none', degree: isConnected ? 1 : null };
    });
  }

  /**
   * LinkedIn's job search ignores a free-text location and silently uses the account's saved city, so the place is
   * resolved to LinkedIn's own location id first and the search is made with that id. If the page then does not
   * carry the id, the results are for some other place and are refused instead of returned.
   */
  async searchJobs(input: SearchJobsInput): Promise<JobSearchResult> {
    return withArtifacts(this.session.page, this.artifactsDir, 'jobs', async () => {
      await ensureSession(this.session);
      const place = await this.resolveLocation(input.location);
      const days = input.postedWithinDays ?? DEFAULT_POSTED_WITHIN_DAYS;
      // One reading of the clock for the whole search: card ages and the cutoff must agree to the millisecond.
      const at = this.now();
      const html = await this.navigate(LINKEDIN.jobsSearch(input.keywords, place.id, days), 'jobs-navigate');
      if (!this.session.page.url().includes(`geoId=${place.id}`)) {
        throw new AppError(
          'SELECTOR_FAILED',
          `LinkedIn did not apply the location "${place.displayName}" to the job search`,
          'LinkedIn changed its job search page, so the results would be for a different place and were not returned. Nothing was saved.',
          { step: 'jobs-location' },
        );
      }
      const parsed = parseJobsHtml(html, at);
      // A page with no cards is either genuinely empty or no longer matches our
      // selectors. Only an explicit no-results marker may mean "no jobs".
      if (parsed.length === 0 && !looksLikeNoResultsPage(html)) {
        throw new Error('the jobs page contained no recognizable postings');
      }
      const window = { postedWithinDays: days, now: at };
      const cards = await collectJobCards({
        loadPage: async (start) => {
          if (start === 0) return html;
          const pageHtml = await this.navigate(LINKEDIN.jobsSearch(input.keywords, place.id, days, start), 'jobs-page');
          // A later page that lost the place holds another city's jobs; refuse it like the first page would be.
          if (!this.session.page.url().includes(`geoId=${place.id}`)) throw new Error('a later results page lost the location');
          return pageHtml;
        },
        parse: (pageHtml) => parseJobsHtml(pageHtml, at),
        counts: (card) => isWantedJob(card, window),
        ...(input.limit === undefined ? {} : { limit: input.limit }),
        pace: async () => { await this.session.page.waitForTimeout(1_500); },
      });
      return {
        ...selectRecentJobs(cards, { ...(input.limit === undefined ? {} : { limit: input.limit }), ...window }),
        searchedLocation: place.displayName,
      };
    });
  }

  /** Looks a place up with LinkedIn's own location lookup. Cached per place text for the life of this browser. */
  private async resolveLocation(location: string): Promise<GeoHit> {
    const text = location.trim();
    const key = text.toLowerCase();
    const cached = this.geoCache.get(key);
    if (cached) return cached;

    // First the text as written; LinkedIn's lookup understands "Edmonton, Alberta" but not "Calgary, AB".
    let hit = pickGeoHit(await this.geoLookup(text), text);
    if (!hit && text.includes(',')) {
      // Retry on the city alone, but only accept a hit that is that city AND agrees with the state or province
      // that was written, so "Springfield, IL" can never become Springfield, Massachusetts.
      const [city = '', region = ''] = text.split(',').map((part) => part.trim());
      const regionName = expandRegion(region).toLowerCase();
      hit = (await this.geoLookup(city)).find((candidate) => {
        const name = candidate.displayName.toLowerCase();
        return name.startsWith(`${city.toLowerCase()},`) && (regionName === '' || name.includes(regionName));
      });
    }
    if (!hit) {
      throw new AppError(
        'INVALID_INPUT',
        `LinkedIn did not recognise the location "${text}"`,
        'Use a place name LinkedIn knows, written in full, for example "Edmonton, Alberta, Canada". Nothing was searched.',
        { step: 'jobs-location' },
      );
    }
    this.geoCache.set(key, hit);
    return hit;
  }

  private async geoLookup(query: string): Promise<GeoHit[]> {
    const unusable = (why: string): AppError =>
      new AppError(
        'SELECTOR_FAILED',
        `LinkedIn's location lookup gave an unusable answer (${why})`,
        'LinkedIn may be limiting requests or may have changed this lookup. Wait a few minutes and retry. Nothing was searched.',
        { step: 'jobs-location' },
      );
    let response: { status(): number; text(): Promise<string> };
    try {
      response = await this.session.context.request.get(LINKEDIN.geoLookup(query), { timeout: 15_000 });
    } catch (err) {
      throw unusable(err instanceof Error ? err.message.split('\n')[0] ?? 'request failed' : 'request failed');
    }
    if (response.status() >= 400) throw unusable(`HTTP ${response.status()}`);
    let body: unknown;
    try {
      body = JSON.parse(await response.text());
    } catch {
      throw unusable('not JSON');
    }
    if (!Array.isArray(body)) throw unusable('not a list');
    return body.flatMap((item: unknown) => {
      const { id, displayName } = (item ?? {}) as { id?: unknown; displayName?: unknown };
      return typeof id === 'string' && /^\d+$/.test(id) && typeof displayName === 'string' ? [{ id, displayName }] : [];
    });
  }

  /**
   * The profile renders the same Connect anchor more than once. The sticky-header
   * copy sits under the global nav and never becomes clickable, so try each
   * visible copy until the invitation dialog opens.
   */
  private async openInviteDialog(slug: string): Promise<void> {
    const candidates = this.session.page.locator(SELECTORS.connectControl(slug)).filter({ visible: true });
    const count = await candidates.count();
    for (let i = count - 1; i >= 0; i -= 1) {
      await candidates.nth(i).click({ timeout: 5_000 }).catch(() => undefined);
      if (await this.invitationDialogIsOpen()) return;
    }
    if (await this.openInviteFromMoreMenu(slug)) return;
    throw new AppError(
      'INVITE_UNAVAILABLE',
      'could not open the invitation dialog',
      'The profile has no Connect action on its card or under More (it may lead with Follow). Nothing was sent.',
      { step: 'invite-open' },
    );
  }

  private async invitationDialogIsOpen(): Promise<boolean> {
    return this.session.page.locator(SELECTORS.inviteDialog).first().isVisible().catch(() => false);
  }

  /** Waits for the dialog to render: a menu item opens it a moment after the click, unlike the card's own anchor. */
  private async invitationDialogOpens(timeoutMs = 5_000): Promise<boolean> {
    return this.session.page.locator(SELECTORS.inviteDialog).first()
      .waitFor({ state: 'visible', timeout: timeoutMs }).then(() => true, () => false);
  }

  /**
   * Profiles that lead with Follow have no direct Connect control: Connect is an
   * item in the top card's More menu. Only that card's menu is used, so a
   * Connect button on a stranger in the "People also viewed" rail can never be
   * mistaken for this person's.
   */
  private async openInviteFromMoreMenu(slug: string): Promise<boolean> {
    const page = this.session.page;
    const topCard = page.locator(SELECTORS.profileActions);
    const scoped = (await topCard.count().catch(() => 0)) > 0;
    const moreButtons = scoped
      ? topCard.getByRole('button', { name: SELECTORS.moreButton })
      : page.getByRole('button', { name: SELECTORS.moreButton });
    const visible = moreButtons.filter({ visible: true });
    // The card renders after the page's own load events; give the trigger time to appear.
    await visible.first().waitFor({ state: 'visible', timeout: 8_000 }).catch(() => undefined);
    const count = await visible.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      await visible.nth(i).click({ timeout: 5_000 }).catch(() => undefined);
      const menus = (scoped ? topCard : page).locator(SELECTORS.dropdownMenu).filter({ visible: true });
      const menuCount = await menus.count().catch(() => 0);
      for (let m = menuCount - 1; m >= 0; m -= 1) {
        const item = menus.nth(m)
          .locator(SELECTORS.dropdownItem)
          .filter({ hasText: SELECTORS.connectMenuItem })
          .filter({ visible: true })
          .first();
        if ((await item.count().catch(() => 0)) === 0) continue;
        // A Connect item that names a different person's invite is a stranger's.
        const href = await item.getAttribute('href').catch(() => null);
        if (href !== null && href.includes('vanityName=') && !href.includes(`vanityName=${slug}`)) continue;
        await item.click({ timeout: 5_000 }).catch(() => undefined);
        if (await this.invitationDialogOpens()) return true;
      }
      // A menu that held no Connect item must not block the next More trigger.
      await page.keyboard.press('Escape').catch(() => undefined);
    }
    return false;
  }

  async sendInvite(slug: string, note?: string): Promise<InviteOutcome> {
    if (note !== undefined && note.trim().length > 0) assertSendableText(note, 'connection note');
    await this.navigate(LINKEDIN.profile(slug), 'invite-precheck');
    const html = await this.session.page.content();
    const { relationship } = parseProfileHtml(html, slug);
    if (relationship === 'connected') return { status: 'already_connected' };
    if (relationship === 'pending') return { status: 'already_pending' };

    await withArtifacts(this.session.page, this.artifactsDir, 'invite', async () => {
      await this.openInviteDialog(slug);
      if (note && note.trim().length > 0) {
        await this.session.page.getByRole('button', { name: SELECTORS.addNoteButton }).first().click({ timeout: 10_000 });
        const textarea = this.session.page.locator(SELECTORS.noteTextarea).first();
        if (!(await textarea.isVisible().catch(() => false))) {
          // LinkedIn gates the note (e.g. "You're out of free custom notes").
          // Nothing has been sent at this point.
          throw new AppError(
            'NOTE_UNAVAILABLE',
            'LinkedIn did not offer a note box for this invitation',
            'You may be out of free custom notes. Retry without a note, or try again after the monthly reset. Nothing was sent.',
          );
        }
        await textarea.fill(note);
      }
      await this.session.page.getByRole('button', { name: SELECTORS.sendButton }).first().click({ timeout: 10_000 });
    });

    const confirmed = await withArtifacts(this.session.page, this.artifactsDir, 'invite-confirm', async () => {
      await this.session.page.getByText(SELECTORS.pendingBadge).first().waitFor({ timeout: 10_000 });
      return true;
    }).catch(() => false);

    return { status: confirmed ? 'sent' : 'ambiguous' };
  }

  /**
   * Close whatever conversation is open, and keep watching until the overlay has stayed empty for a few checks: a
   * conversation LinkedIn restores after the profile loads is closed too. A bubble holding an unsent draft is never
   * closed, so it stays and the caller's own check refuses to continue.
   */
  private async clearRestoredConversations(): Promise<void> {
    let quiet = 0;
    for (let round = 0; round < OVERLAY_SETTLE_MAX_ROUNDS && quiet < OVERLAY_SETTLE_QUIET_ROUNDS; round += 1) {
      await this.session.page.waitForTimeout(OVERLAY_SETTLE_MS);
      const before = await this.openConversationCount();
      await this.closeOpenConversations();
      quiet = before === 0 && (await this.openConversationCount()) === 0 ? quiet + 1 : 0;
    }
  }

  /** Visible text of a conversation bubble's header (recipient name + status). */
  private async readConversationHeader(bubble: Locator): Promise<string> {
    return bubble.locator('header').first().innerText({ timeout: 1_000 }).catch(() => '');
  }

  /**
   * Every name the open bubble associates with its recipient: header lines for
   * an existing thread, plus the recipient pill for a brand-new compose.
   */
  private async readConversationRecipients(bubble: Locator): Promise<string[]> {
    const header = await this.readConversationHeader(bubble);
    const headerNames = header
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '' && !/^(status is|active |new message$|open the options|minimize |close your )/i.test(line));
    const pills = await bubble.locator(SELECTORS.composeRecipients).allInnerTexts().catch(() => []);
    return [...headerNames, ...pills.map((pill) => pill.trim()).filter((pill) => pill !== '')];
  }

  /**
   * Wait until a visible conversation actually belongs to `recipientName`.
   * LinkedIn can surface the previous conversation for a moment after the
   * profile's Message action is clicked; returning as soon as *any* editor
   * exists is what delivered one person's text into another's thread.
   */
  private async findConversation(recipientName: string, attempts = 50): Promise<ConversationScope | undefined> {
    const page = this.session.page;
    const pattern = new RegExp(escapeRegExp(recipientName), 'i');
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      for (const frame of page.frames()) {
        // Filter by the recipient identity first so the returned locator is
        // pinned to that person, not to a position that changes as bubbles come
        // and go.
        const bubbles = frame
          .locator(SELECTORS.conversationBubble)
          .filter({ visible: true })
          .filter({ has: frame.locator(`header, ${SELECTORS.composeRecipients}`, { hasText: pattern }) });
        const count = await bubbles.count().catch(() => 0);
        for (let i = 0; i < count; i += 1) {
          const bubble = bubbles.nth(i);
          // Re-read line by line: a substring match alone must not pass.
          if (namesRecipient(await this.readConversationRecipients(bubble), recipientName)) {
            return { bubble };
          }
        }
      }
      await page.waitForTimeout(300);
    }
    return undefined;
  }

  /** Recipients of every visible conversation, for a useful failure message. */
  private async openConversationRecipients(selector: string = SELECTORS.conversationBubble): Promise<string[]> {
    const names: string[] = [];
    for (const frame of this.session.page.frames()) {
      const bubbles = frame.locator(selector).filter({ visible: true });
      const count = await bubbles.count().catch(() => 0);
      for (let i = 0; i < count; i += 1) {
        names.push(...await this.readConversationRecipients(bubbles.nth(i)));
      }
    }
    return [...new Set(names)];
  }

  private wrongRecipient(recipientName: string, open: string[]): AppError {
    return new AppError(
      'WRONG_RECIPIENT',
      open.length > 0
        ? `LinkedIn opened the conversation with ${open.join(', ')} instead of ${recipientName}`
        : `could not confirm a conversation with ${recipientName}`,
      'Nothing was sent. Call close_overlay, then retry. If it keeps opening a different thread, message this person manually.',
      { step: 'message-recipient', expected: recipientName, open },
    );
  }

  async clearDraft(slug: string, recipientName: string): Promise<{ cleared: boolean; text?: string }> {
    await this.navigate(LINKEDIN.profile(slug), 'draft-clear');
    this.assertOnProfile(slug);
    await this.clearRestoredConversations();
    let conversation = await this.findConversation(recipientName);
    if (conversation === undefined) {
      await this.session.page.getByRole('link', { name: SELECTORS.messageButton }).first().click({ timeout: 10_000 });
      conversation = await this.findConversation(recipientName);
    }
    if (conversation === undefined) throw this.wrongRecipient(recipientName, await this.openConversationRecipients());
    const editor = conversation.bubble.locator(SELECTORS.messageEditor).first();
    await editor.waitFor({ timeout: 15_000 });
    const current = (await editor.innerText()).trim();
    if (current === '') return { cleared: false };
    await editor.fill('');
    if ((await editor.innerText()).trim() !== '') {
      throw new AppError('STALE_THREAD', 'the conversation draft could not be cleared', 'Finish or discard that draft in LinkedIn, then retry.', { step: 'draft-clear' });
    }
    return { cleared: true, text: current };
  }

  async setDraft(slug: string, recipientName: string, text: string): Promise<{ ok: true; text: string }> {
    await this.navigate(LINKEDIN.profile(slug), 'draft-set');
    this.assertOnProfile(slug);
    await this.clearRestoredConversations();
    let conversation = await this.findConversation(recipientName);
    if (conversation === undefined) {
      await this.session.page.getByRole('link', { name: SELECTORS.messageButton }).first().click({ timeout: 10_000 });
      conversation = await this.findConversation(recipientName);
    }
    if (conversation === undefined) throw this.wrongRecipient(recipientName, await this.openConversationRecipients());
    const editor = conversation.bubble.locator(SELECTORS.messageEditor).first();
    await editor.waitFor({ timeout: 15_000 });
    const current = (await editor.innerText()).trim();
    if (current !== '' && current !== text.trim()) {
      throw new AppError('STALE_THREAD', 'the conversation already holds a different unsent draft', 'Clear it first, then retry.', { step: 'draft-set' });
    }
    await editor.fill(text);
    if ((await editor.innerText()).trim() !== text.trim()) {
      throw new AppError('STALE_THREAD', 'the conversation draft could not be set', 'Nothing was sent. Check LinkedIn, then retry.', { step: 'draft-set' });
    }
    return { ok: true, text };
  }

  async sendMessage(slug: string, text: string, recipientName: string): Promise<MessageOutcome> {
    assertSendableText(text, 'message');
    await this.navigate(LINKEDIN.profile(slug), 'message-precheck');
    // Bind the send to the profile we asked for. Without this, a redirect or a
    // slow navigation can leave us typing into whoever is on screen.
    this.assertOnProfile(slug);
    // Close any conversation left open by an earlier send, including the one LinkedIn restores a moment after the
    // profile loads. This is not trusted on its own: the recipient check below is the actual guard.
    await this.clearRestoredConversations();
    if ((await this.openConversationCount()) > 0) {
      throw new AppError(
        'STALE_THREAD',
        'a LinkedIn conversation was already open and could not be closed',
        'Nothing was sent: that thread may belong to someone else. Call close_overlay, then retry. If it reports a kept draft or a conversation still open, finish or discard that thread manually in LinkedIn.',
        { step: 'message-precheck', slug },
      );
    }

    let deliveredBefore = 0;
    await withArtifacts(this.session.page, this.artifactsDir, 'message', async () => {
      const page = this.session.page;
      // The profile's Message action is an anchor, not a button — matching a
      // button role never finds it, which is why sends used to time out here.
      await page.getByRole('link', { name: SELECTORS.messageButton }).first().click({ timeout: 10_000 });

      const conversation = await this.findConversation(recipientName);
      if (!conversation) throw this.wrongRecipient(recipientName, await this.openConversationRecipients());

      // Every element below is scoped to the verified bubble: the editor and the
      // Send button cannot be borrowed from another conversation.
      const editor = conversation.bubble.locator(SELECTORS.messageEditor).first();
      await editor.waitFor({ timeout: 15_000 });
      await editor.fill(text);

      // Belt and braces: confirm the bubble still names the recipient in the
      // instant before the click. A mid-send switch aborts instead of delivering.
      if (!namesRecipient(await this.readConversationRecipients(conversation.bubble), recipientName)) {
        throw this.wrongRecipient(recipientName, await this.openConversationRecipients());
      }
      // What the thread already shows, so only a *new* matching bubble can confirm this send.
      try {
        deliveredBefore = deliveredCount(await conversation.bubble.locator(SELECTORS.sentMessageBody).allInnerTexts(), text);
      } catch (err) {
        // Without the baseline a later match could be an old message: do not click.
        throw new AppError('SELECTOR_FAILED', 'could not read the conversation before sending', 'Nothing was sent. Call close_overlay and retry.', { step: 'message-precheck', cause: err instanceof Error ? err.message : String(err) });
      }
      await conversation.bubble.getByRole('button', { name: SELECTORS.sendButton }).first().click({ timeout: 10_000 });
    });

    const confirmed = await withArtifacts(this.session.page, this.artifactsDir, 'message-confirm', async () => {
      const conversation = await this.findConversation(recipientName, 17);
      if (!conversation) throw new Error('the verified conversation disappeared before delivery could be confirmed');
      // Confirm a new delivered bubble with the full text, not the draft editor: a composer that
      // still holds the text must never read as "sent".
      const bodies = conversation.bubble.locator(SELECTORS.sentMessageBody);
      for (let poll = 0; poll < CONFIRM_POLLS; poll += 1) {
        const now = deliveredCount(await bodies.allInnerTexts().catch(() => []), text);
        if (now > deliveredBefore) return true;
        await this.session.page.waitForTimeout(CONFIRM_POLL_MS);
      }
      return false;
    }).catch(() => false);

    // Keep the delivered thread on disk whether or not the click confirmed, so a
    // wrong-thread send is visible after the fact instead of only inferred.
    const artifactPath = await captureArtifacts(this.session.page, this.artifactsDir, 'message-sent').catch(() => undefined);
    return artifactPath
      ? { status: confirmed ? 'sent' : 'ambiguous', artifactPath }
      : { status: confirmed ? 'sent' : 'ambiguous' };
  }

  async getJobDescription(url: string): Promise<{ description: string }> {
    if (!/^https?:\/\/([a-z0-9-]+\.)*linkedin\.com\/jobs\//i.test(url)) {
      throw new AppError('INVALID_INPUT', 'the URL is not a LinkedIn job posting', 'Pass the job\'s linkedin.com/jobs/view/… URL.');
    }
    return withArtifacts(this.session.page, this.artifactsDir, 'job-detail', async () => {
      await ensureSession(this.session);
      await this.session.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await this.session.page.waitForTimeout(1_500);
      const html = await this.session.page.content();
      const parsed = parseJobDetailHtml(html);
      if (parsed.description === '') {
        throw new AppError(
          'SELECTOR_FAILED',
          'the job page contained no recognizable description',
          'Open the posting manually; the description may be behind a login wall or a changed layout. No campaign was created.',
          { step: 'job-detail', url },
        );
      }
      return parsed;
    });
  }


  /** The vanity name a profile URL points at, if it points at a profile at all. */
  private profileSlugFromUrl(url: string): string | undefined {
    try {
      const match = /^\/in\/([^/?#]+)/.exec(new URL(url).pathname);
      return match?.[1] ? decodeURIComponent(match[1]) : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Open the conversation and read the page. This never types, never clicks
   * Send, and never records an outcome: capture is a human-confirmed step in the
   * tool layer, not something the browser decides.
   */
  async readThread(slug: string, recipientName: string): Promise<ThreadMessage[]> {
    return (await this.readThreadFull(slug, recipientName)).messages;
  }

  async readThreadFull(slug: string, recipientName: string, opts?: ReadThreadOptions): Promise<ThreadRead> {
    await this.navigate(LINKEDIN.profile(slug), 'thread-precheck');
    this.assertOnProfile(slug);
    // Verify the conversation header links back to the same profile URL
    const profileUrlFromThread = await this.session.page.locator('a[href*="linkedin.com/in/"]').first().getAttribute('href').catch(() => undefined);
    if (profileUrlFromThread && !profileUrlFromThread.includes(slug)) {
      throw new AppError('STALE_THREAD', `the open conversation links to a different profile (${profileUrlFromThread})`, 'Call close_overlay, then retry.');
    }
    // Whatever an earlier send or read left open would otherwise win the search below: LinkedIn reuses the open
    // bubble instead of opening this person's, and the read fails naming the previous person. A bubble holding
    // unsent text is kept (drafts are never discarded), and the recipient check still guards the read.
    await this.clearRestoredConversations();
    let read: ThreadRead;
    // An error thrown by the caller's own `stopWhen` is not a LinkedIn page failure; it is rethrown as it was.
    let stopError: { error: unknown } | undefined;
    const stopWhen = opts?.stopWhen;
    const guardedOpts: ReadThreadOptions | undefined = opts && stopWhen
      ? { ...opts, stopWhen: (messages) => { try { return stopWhen(messages); } catch (error) { stopError = { error }; throw error; } } }
      : opts;
    try {
      read = await withArtifacts(this.session.page, this.artifactsDir, 'thread-read', async () => {
        const page = this.session.page;
        await page.getByRole('link', { name: SELECTORS.messageButton }).first().click({ timeout: 10_000 });
        const conversation = await this.findConversation(recipientName);
        if (!conversation) throw this.wrongRecipient(recipientName, await this.openConversationRecipients());
        // A brand-new thread has no delivered body; waiting briefly lets an
        // existing thread render its history without failing the read.
        await conversation.bubble.locator(SELECTORS.sentMessageBody).first().waitFor({ timeout: 5_000 }).catch(() => undefined);
        // Parse only the verified bubble's own HTML. The page and the #interop-outlet shadow root can also hold
        // another person's open bubble (one with an unsent draft is kept open), whose messages must never be read as
        // this person's. Playwright locators pierce the shadow root, so the bubble's outerHTML includes its list.
        const bubble = conversation.bubble;
        const snapshot = async (): Promise<ThreadMessage[]> => parseThreadHtml(await this.readBubbleHtml(bubble, recipientName));
        // Without options only the rendered window is read, exactly as before.
        if (!opts) return { messages: await snapshot(), reachedTop: false };
        return this.loadOlderMessages(bubble, snapshot, guardedOpts ?? opts);
      });
    } catch (err) {
      // A failed read must not leave the thread it ran into open for the next person's read or send.
      await this.closeOpenConversations().catch(() => undefined);
      throw stopError ? stopError.error : err;
    }
    await this.closeOpenConversations();
    return read;
  }

  /**
   * Scroll the open conversation's message list to the top, one batch at a time, until `stopWhen` holds, a cap is
   * hit, or two scrolls in a row add nothing (the top). Read-only: it only changes the list's scroll position.
   */
  private async loadOlderMessages(bubble: Locator, snapshot: () => Promise<ThreadMessage[]>, opts: ReadThreadOptions): Promise<ThreadRead> {
    const page = this.session.page;
    const maxMessages = opts.maxMessages ?? DEFAULT_MAX_MESSAGES;
    const maxSteps = opts.maxSteps ?? DEFAULT_MAX_STEPS;
    const selectors = { list: SELECTORS.messageList, scroller: SELECTORS.messageListScroller, item: SELECTORS.messageListItem };
    // The list is looked up inside the verified bubble, never as the first list in the document: that may be another
    // person's open bubble.
    const count = (): Promise<number> => bubble.evaluate(
      (el, sel) => el.querySelector(sel.list)?.querySelectorAll(sel.item).length ?? -1,
      selectors,
      { timeout: BUBBLE_EVALUATE_TIMEOUT_MS },
    );
    // The message count behind `messages`: measured just before each parse, so a batch that renders after a wait
    // times out is still seen as growth on a later step instead of being mistaken for "nothing new".
    let parsedCount = await count();
    let messages = await snapshot();
    // -1: the list is not on the page, so nothing is known about the top.
    if (parsedCount < 0) return { messages, reachedTop: false };
    let idle = 0;
    for (let step = 0; ; step += 1) {
      if (opts.stopWhen?.(messages)) return { messages, reachedTop: false };
      // The cap is checked between steps, so `messages` can exceed `maxMessages` by up to one batch.
      if (messages.length >= maxMessages || step >= maxSteps) return { messages, reachedTop: false };
      // Nudge off the top first, so a list already at 0 still fires a real scroll event on every step.
      await bubble.evaluate((el, sel) => {
        const list = el.querySelector(sel.list);
        const scroller = list?.closest(sel.scroller) ?? list?.parentElement ?? list;
        if (scroller) {
          scroller.scrollTop = 1;
          scroller.scrollTop = 0;
        }
      }, selectors, { timeout: BUBBLE_EVALUATE_TIMEOUT_MS });
      let now = await count();
      for (let waited = 0; waited < OLDER_BATCH_WAIT_MS && now === parsedCount; waited += OLDER_BATCH_POLL_MS) {
        await page.waitForTimeout(OLDER_BATCH_POLL_MS);
        now = await count();
      }
      if (now < 0) return { messages, reachedTop: false };
      if (now === parsedCount) {
        // Nothing changed since the last parse. Two such steps in a row are the top.
        idle += 1;
        if (idle >= 2) return { messages, reachedTop: true };
        continue;
      }
      idle = 0;
      parsedCount = now;
      messages = await snapshot();
    }
  }

  /**
   * The verified bubble's own HTML. Fails closed: a bubble that cannot be read is an error, never a reason to parse the
   * whole page, which can hold another person's conversation.
   */
  private async readBubbleHtml(bubble: Locator, recipientName: string): Promise<string> {
    const html = await bubble.evaluate((el) => el.outerHTML, undefined, { timeout: BUBBLE_EVALUATE_TIMEOUT_MS }).catch(() => undefined);
    if (typeof html !== 'string' || html === '') {
      throw new AppError('SELECTOR_FAILED', `could not read the open conversation with ${recipientName}`, 'Call close_overlay, then retry.');
    }
    return html;
  }

  /** Expand the Messaging dock on the feed and read its Focused list. Never clicks a conversation. */
  async readInboxList(): Promise<InboxRow[]> {
    await this.navigate(LINKEDIN.feed, 'inbox-list');
    const html = await withArtifacts(this.session.page, this.artifactsDir, 'inbox-list-read', async () => {
      const page = this.session.page;
      // The dock lives in the #interop-outlet shadow root; Playwright's CSS locators pierce it.
      const outlet = page.locator('#interop-outlet');
      const cards = outlet.locator('.msg-conversation-card');
      // Give the dock time to render in whatever state LinkedIn restored. Clicking its header before it has
      // settled would collapse a dock that is already open.
      await cards.first().waitFor({ timeout: 8_000 }).catch(() => undefined);
      if (!(await cards.first().isVisible().catch(() => false))) {
        // Collapsed: click only the dock header, which expands the list. A conversation row is never touched.
        await outlet.getByText('Messaging', { exact: true }).first().click({ timeout: 10_000 });
        await cards.first().waitFor({ timeout: 10_000 }).catch(() => undefined);
      }
      // Only the Focused inbox is read, never "Other". Switching tabs is not opening a conversation.
      const focused = page.locator('#interop-outlet').getByRole('tab', { name: 'Focused' }).first();
      if ((await focused.getAttribute('aria-selected').catch(() => 'true')) === 'false') await focused.click({ timeout: 5_000 });
      await page.locator('#interop-outlet .msg-conversation-card').first().waitFor({ timeout: 10_000 }).catch(() => undefined);
      return page.evaluate(() => document.querySelector('#interop-outlet')?.shadowRoot?.innerHTML ?? '');
    });
    return parseInboxListHtml(html);
  }

  /**
   * Dismiss the messaging overlay without touching the profile or sending
   * anything. A bubble whose composer already holds text is left open and its
   * recipient is reported in `drafts`, so closing a stuck thread can never
   * silently discard someone's unsent message. Minimized bubbles are included.
   */
  async closeOverlay(): Promise<OverlayState> {
    const before = await this.countConversations(SELECTORS.allConversationBubble);
    // A frame that could not be inspected makes any "nothing is open" claim a guess.
    if (!before.complete) {
      return { closed: false, complete: false, remaining: 0, recipients: [], drafts: [] };
    }
    if (before.count === 0) {
      return { closed: true, complete: true, remaining: 0, recipients: [], drafts: [] };
    }
    return withArtifacts(this.session.page, this.artifactsDir, 'close-overlay', async () => {
      const drafts = await this.closeOpenConversations({ includeMinimized: true });
      const after = await this.countConversations(SELECTORS.allConversationBubble);
      return {
        closed: after.complete && after.count === 0,
        complete: after.complete,
        remaining: after.count,
        recipients: after.count === 0 ? [] : await this.openConversationRecipients(SELECTORS.allConversationBubble),
        drafts,
      };
    });
  }

  private assertOnProfile(slug: string): void {
    const actual = this.profileSlugFromUrl(this.session.page.url());
    if (actual !== undefined && actual.toLowerCase() === slug.toLowerCase()) return;
    throw new AppError(
      'WRONG_PROFILE',
      `LinkedIn opened ${actual ? `/in/${actual}/` : 'an unrecognized page'} instead of /in/${slug}/`,
      'Nothing was sent. Re-run the send; if it keeps landing elsewhere, open the profile manually and check that the stored slug is correct.',
      { step: 'message-precheck', expected: slug, actual: actual ?? null },
    );
  }

  private async openConversationCount(): Promise<number> {
    // Count only bubbles a person can actually see. LinkedIn leaves dismissed
    // overlays mounted in the DOM, and an invisible leftover would otherwise
    // block every send until the browser restarts.
    const result = await this.countConversations(SELECTORS.conversationBubble);
    return result.count;
  }

  /**
   * Count visible bubbles in every frame. `complete` is false when a frame could
   * not be inspected, so a caller that reports its result can avoid claiming a
   * clean state it did not actually observe.
   */
  private async countConversations(selector: string): Promise<{ count: number; complete: boolean }> {
    let frames;
    try {
      frames = this.session.page.frames();
    } catch {
      return { count: 0, complete: false };
    }
    let count = 0;
    for (const frame of frames) {
      try {
        count += await frame.locator(selector).filter({ visible: true }).count();
      } catch {
        return { count, complete: false };
      }
    }
    return { count, complete: true };
  }

  /** Text currently in a bubble's composer, for draft preservation. */
  private async conversationDraft(bubble: Locator): Promise<string> {
    try {
      const editor = bubble.locator(SELECTORS.messageEditor).first();
      if (!(await editor.isVisible())) return '';
      return (await editor.innerText({ timeout: 1_000 })).trim();
    } catch {
      return '';
    }
  }

  /**
   * Close each open messaging bubble with its own close control. Escape alone is
   * not enough: LinkedIn's overlay handles it inconsistently, and when it does
   * nothing the leftover thread keeps winning the composer search.
   *
   * A bubble holding text in its composer is skipped and its recipient returned:
   * dismissing a conversation also discards an unsent draft. Returns the
   * recipients whose drafts were preserved.
   */
  private async closeOpenConversations(opts: { includeMinimized?: boolean } = {}): Promise<string[]> {
    const page = this.session.page;
    const selector = opts.includeMinimized ? SELECTORS.allConversationBubble : SELECTORS.conversationBubble;
    const drafts: string[] = [];
    for (let attempt = 0; attempt < 3; attempt += 1) {
      let open = 0;
      let attempted = 0;
      let closed = 0;
      // The overlay may be mounted in a child frame as well as the main document.
      for (const frame of page.frames()) {
        const bubbles = frame.locator(selector).filter({ visible: true });
        const count = await bubbles.count().catch(() => 0);
        open += count;
        for (let i = count - 1; i >= 0; i -= 1) {
          const bubble = bubbles.nth(i);
          if ((await this.conversationDraft(bubble)) !== '') {
            const name = (await this.readConversationRecipients(bubble))[0];
            if (name && !drafts.includes(name)) drafts.push(name);
            continue;
          }
          attempted += 1;
          const close = bubble.getByRole('button', { name: SELECTORS.closeConversationButton }).first();
          if (await this.clickIfVisible(close)) closed += 1;
        }
      }
      if (open === 0) break;
      // Escape is page-wide, so it is never pressed once a draft has been found:
      // the keyboard could dismiss the very conversation we are preserving.
      if (drafts.length === 0 && closed < attempted) await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
    }
    return drafts;
  }

  /** Click a control when it is actually there and enabled. */
  private async clickIfVisible(locator: Locator): Promise<boolean> {
    try {
      if (!(await locator.isVisible())) return false;
      if (typeof locator.isEnabled === 'function' && !(await locator.isEnabled())) return false;
      await locator.click({ timeout: 3_000 });
      return true;
    } catch {
      return false;
    }
  }
}
