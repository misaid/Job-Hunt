import path from 'node:path';
import type {
  Browser, JobSearchResult, OverlayState, ReadThreadOptions, SearchInput, SearchJobsInput, ThreadRead,
} from '../adapter.js';
import type {
  Degree, EmploymentContext, InviteOutcome, MediaKind, MediaRecord, MediaSource, MessageOutcome, RecentPostContext,
  RawJob, RawPerson, RawProfile, Relationship, SessionInfo, ThreadMessage,
} from '../../types.js';
import { AppError, LOGIN_STEPS } from '../../errors.js';
import { assertSendableText } from '../../domain/validation.js';
import { deliveredCount } from '../adapter.js';
import { DEFAULT_POSTED_WITHIN_DAYS, isWantedJob, selectRecentJobs } from '../../domain/jobs.js';
import { collectJobCards } from '../job-paging.js';
import { companyMediaKey, personMediaKey } from '../../media/paths.js';
import type { MediaSink } from '../../media/sink.js';
import {
  companyIdFromUrl, companySlugFromUrl, isCompanyPageUrl, parseCompanyIdFromHtml, parseSoleCompanySlugFromSearchHtml,
} from '../../domain/company.js';
import { expandRegion } from '../regions.js';
import { captureArtifacts, withArtifacts } from '../artifacts.js';
import { collectConnections, SCROLL_TO_BOTTOM_EXPRESSION } from '../connections.js';
import { mediaImagesSelector, personCardSelector, pickMediaImageIndex } from '../../media/locate.js';
import { LINKEDIN, SELECTORS } from '../linkedin.js';
import {
  looksLikeNoResultsPage, looksLikeSearchPage, parseEmployment, parseInboxListHtml, parseJobDetailHtml,
  parseJobsHtml, parseProfileHtml, parseRecentPosts, parseSearchHtml, parseThreadHtml, type InboxRow,
} from '../parsers.js';
import { CdpPage, encodeSelectorSpec } from './page.js';
import type { CdpTransport } from './transport.js';

const PAGE_SIZE = 10;
const MAX_AGE_MS = 5 * 60 * 1000;
const READY_MAX_AGE_MS = 5_000;
const CONVERSATION_POLL_MS = 300;
const CONVERSATION_TIMEOUT_MS = 15_000;
const MESSAGE_OPEN_ATTEMPT_MS = 1_500;
const MESSAGE_OPEN_MAX_ATTEMPTS = 3;
const ACTIVITY_FATAL = new Set(['SESSION_EXPIRED', 'RATE_LIMITED', 'MCP_STANDBY', 'BROWSER_BUSY', 'SHUTTING_DOWN']);
/** Match the headless browser's exact link role/name so a sticky upsell link is never chosen. */
const MESSAGE_CONTROL = {
  role: 'link', nameRegex: SELECTORS.messageButton.source, nameFlags: SELECTORS.messageButton.flags,
};
const CONFIRM_POLL_MS = 500;
const CONFIRM_TIMEOUT_MS = 15_000;
/** How long a Send click gets to visibly register before it is judged swallowed and tried once more. */
const SEND_REGISTER_MS = 3_000;
const SEND_REGISTER_POLL_MS = 250;
const DEFAULT_MAX_MESSAGES = 200;
const DEFAULT_MAX_STEPS = 25;
const OLDER_BATCH_WAIT_MS = 2_000;
const OLDER_BATCH_POLL_MS = 250;

type SelectorSpec = string | RegExp | Record<string, unknown>;

interface ConversationScope {
  /** Stable in-page handle; scoped reads use `pinned` instead of a mutable bubble index. */
  pin: string;
}

interface GeoHit { id: string; displayName: string }

export interface CdpExtensionBrowserOptions {
  now?: () => Date;
  artifactsDir?: string;
  media?: MediaSink;
  /** Pause before each extra page of job results; tests pass a no-op. */
  jobPagePause?: () => Promise<void>;
}

/** A `Browser` backed by the owned Chrome tab rather than a Playwright-launched browser. */
export class CdpExtensionBrowser implements Browser {
  private readonly page: CdpPage;
  private readonly now: () => Date;
  private readonly artifactsDir: string;
  private readonly media: MediaSink;
  private readonly jobPagePause: () => Promise<void>;
  private readonly geoCache = new Map<string, GeoHit>();
  private cachedInfo?: SessionInfo;
  private lastCheck?: number;

  constructor(transport: CdpTransport, opts: CdpExtensionBrowserOptions = {}) {
    this.page = new CdpPage(transport);
    this.now = opts.now ?? (() => new Date());
    this.artifactsDir = opts.artifactsDir ?? path.join(process.cwd(), 'artifacts');
    this.media = opts.media ?? { capture: async () => undefined };
    this.jobPagePause = opts.jobPagePause ?? (async () => { await new Promise((resolve) => setTimeout(resolve, 1_500)); });
  }

  private async checkSession(maxAgeMs: number): Promise<SessionInfo> {
    const checkedAt = this.now().getTime();
    if (this.cachedInfo?.valid && this.lastCheck !== undefined && checkedAt - this.lastCheck < maxAgeMs) {
      return this.cachedInfo;
    }
    const session = await this.page.sessionCookie(LINKEDIN.base);
    if (!session || session.value.length < 100) {
      throw new AppError(
        'SESSION_EXPIRED',
        'LinkedIn session cookie is missing; no session cookie was found in the owned Chrome tab.',
        `To sign in again, ${LOGIN_STEPS}. Then retry.`,
      );
    }
    // Reusing the owned LinkedIn tab must not navigate away from an open draft. Only move
    // when the tab is not on LinkedIn at all; a login wall is checked in place below.
    const current = await this.page.url().catch(() => '');
    let landed = typeof current === 'string' ? current : '';
    if (!landed.startsWith(`${LINKEDIN.base}/`)) {
      await this.page.goto(LINKEDIN.feed);
      const navigated = await this.page.url().catch(() => '');
      landed = typeof navigated === 'string' ? navigated : '';
    }
    if (/\/(login|authwall|checkpoint|uas\/)/.test(landed)) {
      throw new AppError('SESSION_EXPIRED', 'LinkedIn redirected to the login wall.', `To refresh the session, ${LOGIN_STEPS}. Then retry.`);
    }
    const info: SessionInfo = { valid: true, capturedAt: this.now().toISOString() };
    this.cachedInfo = info;
    this.lastCheck = checkedAt;
    return info;
  }

  info(): Promise<SessionInfo> { return this.checkSession(MAX_AGE_MS); }

  ensure(): Promise<SessionInfo> { return this.info(); }

  async isReady(): Promise<{ ready: boolean; info?: SessionInfo }> {
    try {
      return { ready: true, info: await this.checkSession(READY_MAX_AGE_MS) };
    } catch {
      return { ready: false };
    }
  }

  private async navigate(url: string, step: string): Promise<string> {
    try {
      return await withArtifacts(this.page, this.artifactsDir, step, async () => {
        await this.ensure();
        await this.page.goto(url);
        return this.page.html();
      }, { now: this.now });
    } catch (err) {
      // Tag the step so the send flow can tell "offline during the read-only precheck" (nothing sent)
      // from "offline after the write began" (unconfirmed).
      if (err instanceof AppError && err.code === 'EXTENSION_OFFLINE' && err.details.step === undefined) {
        throw new AppError(err.code, err.message, err.remedy, { ...err.details, step });
      }
      throw err;
    }
  }

  private async diagnose(step: string, err: unknown): Promise<never> {
    if (err instanceof AppError) {
      await captureArtifacts(this.page, this.artifactsDir, step, { now: this.now }).catch(() => undefined);
      throw err;
    }
    throw await withArtifacts(this.page, this.artifactsDir, step, async () => { throw err; }, { now: this.now })
      .catch((wrapped: unknown) => wrapped);
  }

  async searchPeople(input: SearchInput): Promise<RawPerson[]> {
    const limit = input.limit ?? 25;
    const maxPages = input.maxPages ?? 3;
    const pace = input.pace ?? (async () => { await new Promise((resolve) => setTimeout(resolve, 2_000)); });
    const seen = new Set<string>();
    const people: RawPerson[] = [];
    for (let page = 1; page <= maxPages && people.length < limit; page += 1) {
      if (page > 1) await pace();
      const html = await this.navigate(LINKEDIN.searchPeople(input.companyId, input.firstDegreeOnly ?? false, page), `search-${page}`);
      const found = parseSearchHtml(html);
      const endOfResults = looksLikeNoResultsPage(html) || (page > 1 && looksLikeSearchPage(html));
      if (found.length === 0 && !endOfResults) {
        await this.diagnose(`search-parse-${page}`, new AppError(
          'SELECTOR_FAILED',
          'the people page contained no recognizable results',
          'LinkedIn may have changed its people page or limited this request. Nothing was saved.',
          { step: `search-parse-${page}` },
        ));
      }
      const fresh = found.filter((person) => !seen.has(person.profileSlug));
      if (fresh.length === 0) break;
      for (const person of fresh) {
        seen.add(person.profileSlug);
        people.push(person);
        await this.captureScopedMedia('person', personMediaKey(person.profileSlug), 'search', personCardSelector(person.profileSlug));
      }
      if (found.length < PAGE_SIZE) break;
    }
    return people.slice(0, limit);
  }

  async resolveCompanyId(input: { company: string; companyUrl?: string }): Promise<string> {
    const fromUrl = input.companyUrl ? companyIdFromUrl(input.companyUrl) : null;
    if (fromUrl) return fromUrl;
    if (input.companyUrl && isCompanyPageUrl(input.companyUrl)) {
      const html = await this.navigate(input.companyUrl.split('?')[0] as string, 'company');
      await this.captureScopedMedia('company', companyMediaKey(input.company), 'company_page', 'main');
      const id = parseCompanyIdFromHtml(html, companySlugFromUrl(input.companyUrl));
      if (id) return id;
    } else {
      const slug = parseSoleCompanySlugFromSearchHtml(await this.navigate(LINKEDIN.companyLookup(input.company), 'company-search'));
      if (slug) {
        const html = await this.navigate(LINKEDIN.companyPage(slug), 'company');
        await this.captureScopedMedia('company', companyMediaKey(input.company), 'company_page', 'main');
        const id = parseCompanyIdFromHtml(html, slug);
        if (id) return id;
      }
    }
    throw new AppError(
      'COMPANY_NOT_FOUND',
      `Could not resolve a LinkedIn company id for "${input.company}"`,
      'Pass the company page URL as companyUrl, or set the numeric id directly with companyId on create_campaign or update_campaign.',
    );
  }

  async getProfile(slug: string): Promise<RawProfile> {
    const html = await this.navigate(LINKEDIN.profile(slug), 'profile');
    await this.captureScopedMedia('person', personMediaKey(slug), 'profile', 'main');
    return parseProfileHtml(html, slug);
  }

  async checkRelationship(slugs: string[]): Promise<Array<{ slug: string; relationship: Relationship; degree: Degree }>> {
    if (slugs.length === 0) return [];
    // Parity with headless: one Connections page load, then bounded scrolling for lazy-loaded cards.
    await this.navigate(LINKEDIN.connections, 'connections');
    const rows = await collectConnections({
      content: () => this.page.content(),
      scrollToBottom: async () => { await this.page.eval(SCROLL_TO_BOTTOM_EXPRESSION); },
      pause: (ms) => this.page.eval(`new Promise(resolve => setTimeout(() => resolve(true), ${ms}))`, ms + 1_000),
    }, slugs);
    const connected = new Set(rows.map((row) => row.profileSlug.toLowerCase()));
    return slugs.map((slug) => {
      const isConnected = connected.has(slug.toLowerCase());
      return { slug, relationship: isConnected ? 'connected' : 'none', degree: isConnected ? 1 : null };
    });
  }

  private pickGeoHit(hits: GeoHit[], text: string): GeoHit | undefined {
    const wanted = text.trim().toLowerCase();
    const name = (hit: GeoHit): string => hit.displayName.toLowerCase();
    return (
      hits.find((hit) => name(hit) === wanted)
      ?? hits.find((hit) => name(hit).startsWith(`${wanted},`))
      ?? hits.find((hit) => name(hit).startsWith(wanted))
      ?? hits[0]
    );
  }

  private async geoLookup(query: string): Promise<GeoHit[]> {
    const unusable = (why: string): AppError => new AppError(
      'SELECTOR_FAILED',
      `LinkedIn's location lookup gave an unusable answer (${why})`,
      'LinkedIn may be limiting requests or may have changed this lookup. Wait a few minutes and retry. Nothing was searched.',
      { step: 'jobs-location' },
    );
    let response: { status: number; body: string };
    try {
      response = await this.page.eval<{ status: number; body: string }>(
        `fetch(${JSON.stringify(LINKEDIN.geoLookup(query))}).then(async r => ({ status: r.status, body: await r.text() }))`,
        15_000,
      );
    } catch (err) {
      throw unusable(err instanceof Error ? err.message.split('\n')[0] ?? 'request failed' : 'request failed');
    }
    if (response.status >= 400) throw unusable(`HTTP ${response.status}`);
    let body: unknown;
    try {
      body = JSON.parse(response.body);
    } catch {
      throw unusable('not JSON');
    }
    if (!Array.isArray(body)) throw unusable('not a list');
    return body.flatMap((item: unknown) => {
      const { id, displayName } = (item ?? {}) as { id?: unknown; displayName?: unknown };
      return typeof id === 'string' && /^\d+$/.test(id) && typeof displayName === 'string' ? [{ id, displayName }] : [];
    });
  }

  private async resolveLocation(location: string): Promise<GeoHit> {
    const text = location.trim();
    const key = text.toLowerCase();
    const cached = this.geoCache.get(key);
    if (cached) return cached;
    let hit = this.pickGeoHit(await this.geoLookup(text), text);
    if (!hit && text.includes(',')) {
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

  async searchJobs(input: SearchJobsInput): Promise<JobSearchResult> {
    const place = await this.resolveLocation(input.location);
    const days = input.postedWithinDays ?? DEFAULT_POSTED_WITHIN_DAYS;
    // One reading of the clock for the whole search: card ages and the cutoff must agree to the millisecond.
    const at = this.now();
    const html = await this.navigate(LINKEDIN.jobsSearch(input.keywords, place.id, days), 'jobs');
    const landed = await this.page.url();
    if (!landed.includes(`geoId=${place.id}`)) {
      await this.diagnose('jobs', new AppError(
        'SELECTOR_FAILED',
        `LinkedIn did not apply the location "${place.displayName}" to the job search`,
        'LinkedIn changed its job search page, so the results would be for a different place and were not returned. Nothing was saved.',
        { step: 'jobs-location' },
      ));
    }
    const parsed: RawJob[] = parseJobsHtml(html, at);
    if (parsed.length === 0 && !looksLikeNoResultsPage(html)) {
      await this.diagnose('jobs', new AppError(
        'SELECTOR_FAILED', 'the jobs page contained no recognizable postings', 'Open LinkedIn manually and retry.', { step: 'jobs' },
      ));
    }
    const limit = input.limit === undefined ? {} : { limit: input.limit };
    const window = { postedWithinDays: days, now: at };
    const cards = await collectJobCards({
      loadPage: async (start) => {
        if (start === 0) return html;
        const pageHtml = await this.navigate(LINKEDIN.jobsSearch(input.keywords, place.id, days, start), 'jobs-page');
        // A later page that lost the place holds another city's jobs; refuse it like the first page would be.
        if (!(await this.page.url()).includes(`geoId=${place.id}`)) throw new Error('a later results page lost the location');
        return pageHtml;
      },
      parse: (pageHtml) => parseJobsHtml(pageHtml, at),
      counts: (card) => isWantedJob(card, window),
      ...limit,
      pace: this.jobPagePause,
    });
    return {
      ...selectRecentJobs(cards, { ...limit, ...window }),
      searchedLocation: place.displayName,
    };
  }

  async getJobDescription(url: string): Promise<{ description: string }> {
    if (!/^https?:\/\/([a-z0-9-]+\.)*linkedin\.com\/jobs\//i.test(url)) {
      throw new AppError('INVALID_INPUT', 'the URL is not a LinkedIn job posting', 'Pass the job\'s linkedin.com/jobs/view/… URL.');
    }
    const html = await this.navigate(url, 'job-detail');
    const parsed = parseJobDetailHtml(html);
    if (parsed.description === '') {
      await this.diagnose('job-detail', new AppError(
        'SELECTOR_FAILED',
        'the job page contained no recognizable description',
        'Open the posting manually; the description may be behind a login wall or a changed layout. No campaign was created.',
        { step: 'job-detail', url },
      ));
    }
    return parsed;
  }

  async getProfileContext(slug: string, opts: { postLimit: number }): Promise<{ employment: EmploymentContext | null; posts: RecentPostContext[] }> {
    const limit = Math.min(5, Math.max(0, Math.floor(Number.isFinite(opts.postLimit) ? opts.postLimit : 0)));
    const observedAt = this.now().toISOString();
    const profileHtml = await this.navigate(LINKEDIN.profile(slug), 'profile-context');
    const employment = parseEmployment(profileHtml, observedAt);
    let posts: RecentPostContext[] = [];
    try {
      const activityHtml = await this.navigate(LINKEDIN.profileActivity(slug), 'profile-activity');
      const landed = await this.page.url();
      if (landed.includes('/login') || landed.includes('/authwall')) {
        throw new AppError('SESSION_EXPIRED', 'LinkedIn redirected to the login wall.', `To refresh the session, ${LOGIN_STEPS}. Then retry.`);
      }
      posts = parseRecentPosts(activityHtml, observedAt, limit).slice(0, limit);
    } catch (err) {
      if (err instanceof AppError && ACTIVITY_FATAL.has(err.code)) throw err;
      posts = [];
    }
    return { employment, posts };
  }

  private profileSlugFromUrl(url: string): string | undefined {
    try {
      const match = /^\/in\/([^/?#]+)/.exec(new URL(url).pathname);
      return match?.[1] ? decodeURIComponent(match[1]) : undefined;
    } catch {
      return undefined;
    }
  }

  private async assertOnProfile(slug: string): Promise<void> {
    const actual = this.profileSlugFromUrl(await this.page.url());
    if (actual === undefined || actual.toLowerCase() !== slug.toLowerCase()) {
      throw new AppError(
        'WRONG_PROFILE',
        `LinkedIn opened ${actual ? `/in/${actual}/` : 'an unrecognized page'} instead of /in/${slug}/`,
        'Nothing was sent. Re-run the operation; if it keeps landing elsewhere, open the profile manually and check the stored slug.',
        { step: 'profile-precheck', expected: slug, actual: actual ?? null },
      );
    }
  }

  private normaliseName(value: string): string {
    return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  }

  private namesRecipient(candidates: string[], recipientName: string): boolean {
    const target = this.normaliseName(recipientName);
    if (target === '') return false;
    return candidates.map((candidate) => this.normaliseName(candidate)).some((candidate) => candidate === target);
  }

  private encodeSpec(spec: SelectorSpec): unknown {
    return encodeSelectorSpec(spec);
  }

  /** Scope a selector to a raw bubble spec (by selector/index or by pin). */
  private scopedWithin(bubble: Record<string, unknown>, spec: SelectorSpec): Record<string, unknown> {
    const encoded = this.encodeSpec(spec);
    const inner = typeof encoded === 'string' ? { selector: encoded } : encoded;
    return { within: bubble, ...(inner as Record<string, unknown>) };
  }

  /** Scope every read/write to the pinned bubble verified for this operation. */
  private scoped(scope: ConversationScope, spec: SelectorSpec): Record<string, unknown> {
    return this.scopedWithin({ pinned: scope.pin }, spec);
  }

  private deadline(ms: number): number { return this.now().getTime() + ms; }

  /** Remaining CDP budget, or undefined once the wall-clock deadline has passed. */
  private remaining(deadline: number): number | undefined {
    const left = deadline - this.now().getTime();
    return left > 0 ? Math.max(1, left) : undefined;
  }

  private async waitForConversation(ms: number, deadline?: number): Promise<void> {
    const wait = deadline === undefined ? ms : Math.min(ms, this.remaining(deadline) ?? 0);
    if (wait <= 0) return;
    await new Promise((resolve) => setTimeout(resolve, wait));
  }

  private async release(scope: ConversationScope): Promise<void> {
    await this.page.release(scope.pin).catch(() => undefined);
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

  private async readConversationRecipients(bubble: Record<string, unknown>, deadline?: number): Promise<string[]> {
    const headerBudget = deadline === undefined ? undefined : this.remaining(deadline);
    if (deadline !== undefined && headerBudget === undefined) return [];
    const header = await this.page.text(this.scopedWithin(bubble, 'header'), headerBudget).catch(() => []);
    const headerNames = header
      .flatMap((line) => line.split('\n'))
      .map((line) => line.trim())
      .filter((line) => line !== '' && !/^(status is|active |new message$|open the options|minimize |close your )/i.test(line));
    const pillBudget = deadline === undefined ? undefined : this.remaining(deadline);
    if (deadline !== undefined && pillBudget === undefined) return headerNames;
    const pills = await this.page.text(this.scopedWithin(bubble, SELECTORS.composeRecipients), pillBudget).catch(() => []);
    return [...headerNames, ...pills.map((pill) => pill.trim()).filter((pill) => pill !== '')];
  }

  /** Recipients of every visible bubble, for a useful failure message. */
  private async openConversationRecipients(selector: string = SELECTORS.conversationBubble, deadline?: number): Promise<string[]> {
    const countBudget = deadline === undefined ? undefined : this.remaining(deadline);
    if (deadline !== undefined && countBudget === undefined) return [];
    const names: string[] = [];
    const count = await this.page.count(selector, countBudget).catch(() => 0);
    for (let index = 0; index < count; index += 1) {
      names.push(...await this.readConversationRecipients({ selector, index }, deadline));
    }
    return [...new Set(names)];
  }

  /**
   * Pin every write to one visible bubble whose header or recipient pill names
   * the requested person exactly. A wrong bubble may be transient, so keep
   * polling until the deadline while LinkedIn finishes opening the thread.
   */
  private async findConversation(recipientName: string, deadline = this.deadline(CONVERSATION_TIMEOUT_MS)): Promise<ConversationScope | undefined> {
    for (;;) {
      const budget = this.remaining(deadline);
      if (budget === undefined) return undefined;
      const count = await this.page.count(SELECTORS.conversationBubble, budget).catch(() => 0);
      if (count > 0) {
        for (let index = 0; index < count; index += 1) {
          const bubble = { selector: SELECTORS.conversationBubble, index };
          const recipients = await this.readConversationRecipients(bubble, deadline);
          if (!this.namesRecipient(recipients, recipientName)) continue;
          const remainingForPin = this.remaining(deadline);
          if (remainingForPin === undefined) return undefined;
          try {
            const pin = await this.page.pin(bubble, 0, remainingForPin);
            const scope = { pin };
            // Pinning re-resolves the selector, so verify the pinned node itself before any input event.
            if (this.namesRecipient(await this.readConversationRecipients({ pinned: pin }, deadline), recipientName)) {
              return scope;
            }
            await this.release(scope);
          } catch {
            // The bubble changed between verification and pinning; evaluate the next candidate.
            continue;
          }
        }
        // LinkedIn can briefly surface the previous thread after Message is clicked. Keep polling
        // for the verified recipient until the deadline instead of failing on a stale bubble.
      }
      await this.waitForConversation(CONVERSATION_POLL_MS, deadline);
    }
  }

  /**
   * Cancel any discard confirmation that restored with the draft, then re-read the pinned editor and
   * recipient before reusing the draft. Never accepts a bubble that changed between verification and use.
   */
  private async reuseVerifiedDraft(
    scope: ConversationScope,
    recipientName: string,
    text: string,
    deadline = this.deadline(CONVERSATION_TIMEOUT_MS),
  ): Promise<boolean> {
    await this.page.cancelDiscardDialog().catch(() => false);
    const budget = this.remaining(deadline);
    if (budget === undefined) return false;
    const pinnedDrafts = await this.page.text(this.scoped(scope, SELECTORS.messageEditor), budget).catch(() => []);
    if (pinnedDrafts.find((value) => value.trim() !== '')?.trim() !== text.trim()) return false;
    return this.namesRecipient(await this.readConversationRecipients({ pinned: scope.pin }, deadline), recipientName);
  }

  /**
   * Reuse a bubble already holding the exact approved text. Closing such a bubble would discard
   * the user's draft, so send it in place instead of treating it as stale.
   */
  private async findConversationWithDraft(
    recipientName: string,
    text: string,
    deadline = this.deadline(CONVERSATION_TIMEOUT_MS),
  ): Promise<ConversationScope | undefined> {
    const budget = this.remaining(deadline);
    if (budget === undefined) return undefined;
    const count = await this.page.count(SELECTORS.conversationBubble, budget).catch(() => 0);
    for (let index = 0; index < count; index += 1) {
      const bubble = { selector: SELECTORS.conversationBubble, index };
      const recipients = await this.readConversationRecipients(bubble, deadline);
      if (!this.namesRecipient(recipients, recipientName)) continue;
      const editor = this.scopedWithin(bubble, SELECTORS.messageEditor);
      const drafts = await this.page.text(editor, budget).catch(() => []);
      if (drafts.find((value) => value.trim() !== '')?.trim() !== text.trim()) continue;
      const pinBudget = this.remaining(deadline);
      if (pinBudget === undefined) return undefined;
      try {
        const pin = await this.page.pin(bubble, 0, pinBudget);
        const scope = { pin };
        if (await this.reuseVerifiedDraft(scope, recipientName, text, deadline)) return scope;
        await this.release(scope);
      } catch {
        // The bubble changed between verification and pinning; evaluate the next candidate.
      }
    }
    return undefined;
  }

  /**
   * Click the profile's Message link and wait for a verified bubble. LinkedIn sometimes ignores the
   * first click after an overlay is cleared, so retry a bounded number of times before failing.
   */
  private async clickMessageAndFindConversation(
    recipientName: string,
    deadline = this.deadline(CONVERSATION_TIMEOUT_MS),
  ): Promise<ConversationScope | undefined> {
    for (let attempt = 0; attempt < MESSAGE_OPEN_MAX_ATTEMPTS; attempt += 1) {
      if (this.remaining(deadline) === undefined) return undefined;
      if ((await this.page.count(MESSAGE_CONTROL)) === 0) {
        throw new AppError('SELECTOR_FAILED', 'the profile had no Message control', 'Open the profile manually and retry.', { step: 'message-open' });
      }
      await this.page.clickFirstActionable(MESSAGE_CONTROL);
      const attemptDeadline = Math.min(deadline, this.deadline(MESSAGE_OPEN_ATTEMPT_MS));
      const conversation = await this.findConversation(recipientName, attemptDeadline);
      if (conversation !== undefined) return conversation;
    }
    return undefined;
  }

  private async openConversation(recipientName: string): Promise<ConversationScope> {
    try {
      const deadline = this.deadline(CONVERSATION_TIMEOUT_MS);
      const conversation = await this.clickMessageAndFindConversation(recipientName, deadline);
      if (conversation === undefined) {
        throw this.wrongRecipient(recipientName, await this.openConversationRecipients(undefined, deadline));
      }
      return conversation;
    } catch (err) {
      if (err instanceof AppError && err.code === 'WRONG_RECIPIENT') throw err;
      return await this.diagnose('message-open', err);
    }
  }

  /** Match the headless browser's guard against a conversation left open for a different profile. */
  private async assertThreadProfile(slug: string): Promise<void> {
    const links = await this.page.resolve('a[href*="linkedin.com/in/"]').catch(() => []);
    const actual = links[0]?.href === undefined ? undefined : this.profileSlugFromUrl(links[0].href);
    if (actual !== undefined && actual.toLowerCase() !== slug.toLowerCase()) {
      throw new AppError(
        'STALE_THREAD',
        `the open conversation links to a different profile (/in/${actual}/)`,
        'Call close_overlay, then retry.',
        { step: 'thread-precheck', expected: slug, actual },
      );
    }
  }

  /** Close whatever LinkedIn restored on profile load; closeOverlay keeps unsent drafts intact. */
  private async clearRestoredConversations(): Promise<OverlayState> {
    return await this.closeOverlay().catch(() => ({ closed: false, complete: false, remaining: 0, recipients: [], drafts: [] }));
  }

  private async openThread(slug: string, recipientName: string): Promise<ConversationScope> {
    await this.navigate(LINKEDIN.profile(slug), 'thread-precheck');
    await this.assertOnProfile(slug);
    await this.assertThreadProfile(slug);
    await this.clearRestoredConversations();
    const scope = await this.openConversation(recipientName);
    // A restored thread can render its history a moment after the bubble appears.
    await this.page.waitForSelector(this.scoped(scope, SELECTORS.sentMessageBody), 5_000).catch(() => undefined);
    return scope;
  }

  async readThread(slug: string, recipientName: string): Promise<ThreadMessage[]> {
    let scope: ConversationScope | undefined;
    try {
      return await withArtifacts(this.page, this.artifactsDir, 'thread-read', async () => {
        const opened = await this.openThread(slug, recipientName);
        scope = opened;
        return parseThreadHtml(await this.page.htmlOf({ pinned: opened.pin }));
      }, { now: this.now });
    } finally {
      if (scope !== undefined) await this.release(scope);
      await this.closeOverlay().catch(() => undefined);
    }
  }

  async readThreadFull(slug: string, recipientName: string, opts?: ReadThreadOptions): Promise<ThreadRead> {
    let scope: ConversationScope | undefined;
    // A caller's stopWhen error is not a LinkedIn page failure; preserve it exactly as headless does.
    let stopError: { error: unknown } | undefined;
    const stopWhen = opts?.stopWhen;
    const guardedOpts: ReadThreadOptions | undefined = opts && stopWhen
      ? { ...opts, stopWhen: (messages) => {
        try {
          return stopWhen(messages);
        } catch (error) {
          stopError = { error };
          throw error;
        }
      } }
      : opts;
    try {
      return await withArtifacts(this.page, this.artifactsDir, 'thread-read', async () => {
        const opened = await this.openThread(slug, recipientName);
        scope = opened;
        const snapshot = async (): Promise<ThreadMessage[]> => parseThreadHtml(await this.page.htmlOf({ pinned: opened.pin }));
        if (opts === undefined) return { messages: await snapshot(), reachedTop: false };
        const maxMessages = opts.maxMessages ?? DEFAULT_MAX_MESSAGES;
        const maxSteps = opts.maxSteps ?? DEFAULT_MAX_STEPS;
        // Count the rendered items inside the verified bubble, not the parsed text. Measure it before the first
        // parse, exactly like headless, so a batch that lands between the two is still seen as later growth.
        const count = (): Promise<number> => this.page.count(this.scoped(opened, SELECTORS.messageListItem)).catch(() => -1);
        let parsedCount = await count();
        let messages = await snapshot();
        if (parsedCount < 0) return { messages, reachedTop: false };
        let reachedTop = false;
        let idle = 0;
        const scroller = this.scoped(opened, SELECTORS.messageListScroller);
        for (let step = 0; ; step += 1) {
          // Check the caller's predicate before the caps, including after the final loaded batch, like headless.
          if (guardedOpts?.stopWhen?.(messages)) break;
          if (messages.length >= maxMessages || step >= maxSteps) break;
          // Nudge off the top first: a list already at 0 emits no scroll event when set to 0 again.
          await this.page.scrollTop(scroller, 1);
          await this.page.scrollTop(scroller, 0);
          let now = await count();
          for (let waited = 0; waited < OLDER_BATCH_WAIT_MS && now === parsedCount; waited += OLDER_BATCH_POLL_MS) {
            await new Promise((resolve) => setTimeout(resolve, OLDER_BATCH_POLL_MS));
            now = await count();
          }
          if (now < 0) break;
          if (now === parsedCount) {
            idle += 1;
            if (idle >= 2) { reachedTop = true; break; }
            continue;
          }
          idle = 0;
          parsedCount = now;
          messages = await snapshot();
        }
        // The cap is checked between steps, so a loaded window may overshoot it just as it does in headless.
        return { messages, reachedTop };
      }, { now: this.now });
    } catch (err) {
      throw stopError ? stopError.error : err;
    } finally {
      if (scope !== undefined) await this.release(scope);
      await this.closeOverlay().catch(() => undefined);
    }
  }

  async readInboxList(): Promise<InboxRow[]> {
    return withArtifacts(this.page, this.artifactsDir, 'inbox-list-read', async () => {
      await this.navigate(LINKEDIN.feed, 'inbox');
      const card = '.msg-conversation-card';
      // Wait for the dock to render in whatever state LinkedIn restored. Clicking its header before
      // the cards appear would collapse a dock that is already open.
      await this.page.waitForSelector(card, 8_000).catch(() => undefined);
      // LinkedIn restores the Messaging dock collapsed after a conversation is open. Expand only
      // the dock header; a conversation row must never be opened just to read the inbox.
      if ((await this.page.count(card)) === 0) {
        await this.page.clickVerifiedNode('#msg-overlay-list-bubble-header__button');
        await this.page.waitForSelector(card, 10_000).catch(() => undefined);
      }
      const focused = { role: 'tab', nameRegex: '^focused', nameFlags: 'i' };
      const tabs = await this.page.resolve(focused).catch(() => []);
      if (tabs.some((tab) => /aria-selected="false"/.test(tab.html))) {
        await this.page.clickVerifiedNode(focused);
        await this.page.waitForSelector(card, 5_000).catch(() => undefined);
      }
      // Serialize the shadow root itself: the host's outerHTML contains no conversation cards.
      const html = await this.page.eval<string>(
        "document.querySelector('#interop-outlet')?.shadowRoot?.innerHTML ?? ''",
      );
      return parseInboxListHtml(html);
    }, { now: this.now });
  }

  /** Return the linked vanity only when the href names one, decoded and lowercased for exact comparison. */
  private inviteVanityFromHref(href: string): string | undefined {
    // Old markup carried ?vanityName=; current markup links the profile itself (/in/<slug>/).
    const match = /(?:^|[?&])vanityName=([^&#]*)/i.exec(href) ?? /\/in\/([^/?#]+)/i.exec(href);
    if (match === null) return undefined;
    const raw = match[1] ?? '';
    const value = (() => {
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    })();
    return value.toLowerCase();
  }

  /** A dropdown item is usable only when its vanityName matches the whole slug, not merely a prefix. */
  private inviteHrefMatchesSlug(href: string, slug: string): boolean {
    const vanity = this.inviteVanityFromHref(href);
    return vanity !== undefined && vanity === slug.toLowerCase();
  }

  /**
   * Profiles that lead with Follow keep Connect behind an exact-name More menu. Only the top card's
   * trigger and dropdown are used when that card exists; a Connect item naming another vanity is a stranger's.
   */
  private async openInviteFromMoreMenu(slug: string): Promise<boolean> {
    const scoped = (await this.page.count(SELECTORS.profileActions).catch(() => 0)) > 0;
    const more: SelectorSpec = {
      ...(scoped ? { within: SELECTORS.profileActions } : {}),
      role: 'button',
      nameRegex: SELECTORS.moreButton.source,
      nameFlags: SELECTORS.moreButton.flags,
    };
    // LinkedIn renders its actions after load events; give the exact-name trigger time to appear
    // even on newer profiles with no top-card actions row.
    await this.page.waitForSelector(more, 8_000).catch(() => undefined);
    const moreCount = await this.page.count(more).catch(() => 0);
    for (let index = 0; index < moreCount; index += 1) {
      await this.page.clickFirstActionable({ ...more, index }).catch(() => undefined);
      const dropdown: SelectorSpec = scoped
        ? { within: SELECTORS.profileActions, selector: SELECTORS.dropdownMenu }
        : SELECTORS.dropdownMenu;
      if (!(await this.page.waitForSelector(dropdown, 5_000))) continue;
      // Restrict resolution to dropdown items: an inner <span> has the same accessible name but no href.
      const item: SelectorSpec = {
        within: dropdown,
        selector: SELECTORS.dropdownItem,
        nameRegex: SELECTORS.connectMenuItem.source,
        nameFlags: SELECTORS.connectMenuItem.flags,
      };
      const candidates = await this.page.resolve(item).catch(() => []);
      const namesAnotherPerson = candidates.some((candidate) => {
        const vanity = this.inviteVanityFromHref(candidate?.href ?? '');
        return vanity !== undefined && vanity !== slug.toLowerCase();
      });
      for (let itemIndex = candidates.length - 1; itemIndex >= 0; itemIndex -= 1) {
        const href = candidates[itemIndex]?.href ?? '';
        if (!this.inviteHrefMatchesSlug(href, slug)) {
          // Headless tolerates a menuitem with no vanity. Accept it only inside the verified top card
          // when no sibling Connect item names somebody else; otherwise fail closed.
          // New markup has no top-card actions row, so `scoped` is false there: a lone href-less Connect
          // item in the menu this More click just opened is still accepted.
          if (this.inviteVanityFromHref(href) !== undefined || namesAnotherPerson || (!scoped && candidates.length !== 1)) continue;
        }
        await this.page.clickFirstActionable({ ...item, index: itemIndex }).catch(() => undefined);
        if (await this.page.waitForSelector(SELECTORS.inviteDialog, 5_000)) return true;
      }
      // A menu that held no Connect item must not block the next More trigger.
      await this.page.press('Escape').catch(() => undefined);
    }
    return false;
  }

  /**
   * Confirm through the dialog or the profile's own relationship badge, never a page-wide "pending"
   * string: unrelated feed/profile text must not turn an unconfirmed invite into "sent".
   */
  private async inviteConfirmed(slug: string): Promise<boolean> {
    const deadline = this.deadline(10_000);
    const scopedPending: SelectorSpec = {
      within: SELECTORS.inviteDialog,
      regex: SELECTORS.pendingBadge.source,
      flags: SELECTORS.pendingBadge.flags,
    };
    for (;;) {
      if ((await this.page.count(scopedPending)) > 0) return true;
      const { relationship } = parseProfileHtml(await this.page.html(), slug);
      if (relationship === 'pending') return true;
      const left = this.remaining(deadline);
      if (left === undefined) return false;
      await new Promise((resolve) => setTimeout(resolve, Math.min(250, left)));
    }
  }

  /** Dismiss the invitation dialog and throw when LinkedIn asks for the member's email to connect. */
  private async refuseEmailGate(): Promise<void> {
    const inDialog = { selector: SELECTORS.inviteDialog };
    const emailGate: SelectorSpec = {
      within: inDialog,
      regex: SELECTORS.inviteEmailGate.source,
      flags: SELECTORS.inviteEmailGate.flags,
    };
    const emailInput: SelectorSpec = { within: inDialog, selector: 'input[type="email"], input[name="email"]' };
    const gated = (await this.page.count(emailGate).catch(() => 0)) > 0
      || (await this.page.count(emailInput).catch(() => 0)) > 0;
    if (!gated) return;
    await this.page.clickFirstActionable({
      within: inDialog, role: 'button', nameRegex: '^dismiss$', nameFlags: 'i',
    }).catch(() => undefined);
    await this.page.press('Escape').catch(() => undefined);
    throw new AppError('INVITE_UNAVAILABLE', 'LinkedIn requires this member\'s email to connect', 'They only accept invitations from people who know their email. Nothing was sent; skip this person.', { step: 'invite-open', reason: 'email_required' });
  }

  async sendInvite(slug: string, note?: string): Promise<InviteOutcome> {
    if (note !== undefined && note.trim() !== '') assertSendableText(note, 'connection note');
    const html = await this.navigate(LINKEDIN.profile(slug), 'invite-precheck');
    const { relationship } = parseProfileHtml(html, slug);
    if (relationship === 'connected') return { status: 'already_connected' };
    if (relationship === 'pending') return { status: 'already_pending' };
    try {
      // LinkedIn renders the same Connect anchor more than once. The sticky-header copy can be
      // covered, so try visible copies from last to first like headless before the More menu.
      const connect: SelectorSpec = { selector: SELECTORS.connectControl(slug) };
      const connectCount = await this.page.count(connect).catch(() => 0);
      let opened = false;
      for (let index = connectCount - 1; index >= 0; index -= 1) {
        await this.page.clickFirstActionable({ ...connect, index }).catch(() => undefined);
        if (await this.page.waitForSelector(SELECTORS.inviteDialog, 5_000)) {
          opened = true;
          break;
        }
      }
      if (!opened && !(await this.openInviteFromMoreMenu(slug))) {
        throw new AppError('INVITE_UNAVAILABLE', 'could not open this person\'s Connect control', 'The profile may lead with Follow. Nothing was sent.', { step: 'invite-open' });
      }
      if (!(await this.page.waitForSelector(SELECTORS.inviteDialog, 10_000))) {
        throw new AppError('INVITE_UNAVAILABLE', 'the invitation dialog did not open', 'Nothing was sent. Open the profile manually and retry.', { step: 'invite-open' });
      }
      // Some members can only be invited by someone who knows their email. The dialog element exists
      // before its content renders, so wait for the content, then decide.
      await this.page.waitForSelector({
        within: { selector: SELECTORS.inviteDialog },
        regex: 'send without a note|enter their email|add a note|verify this member',
        flags: 'i',
      }, 5_000).catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 400));
      await this.refuseEmailGate();
      if (note !== undefined && note.trim() !== '') {
        // Scope the whole note path to the invitation dialog. A restored messaging composer also
        // exposes textarea[name="message"], and filling it would overwrite an unsent draft.
        const dialog: SelectorSpec = { selector: SELECTORS.inviteDialog };
        const addNote: SelectorSpec = {
          within: dialog,
          role: 'button',
          nameRegex: SELECTORS.addNoteButton.source,
          nameFlags: SELECTORS.addNoteButton.flags,
        };
        if ((await this.page.count(addNote).catch(() => 0)) > 0) {
          await this.page.clickFirstActionable(addNote).catch(() => undefined);
        }
        const noteField: SelectorSpec = { within: dialog, selector: SELECTORS.noteTextarea };
        const noteOffered = await this.page.waitForSelector(noteField, 10_000)
          && (await this.page.count(noteField)) > 0;
        if (!noteOffered) {
          throw new AppError(
            'NOTE_UNAVAILABLE',
            'LinkedIn did not offer a note box for this invitation',
            'You may be out of free custom notes. Retry without a note, or try again after the monthly reset. Nothing was sent.',
            { step: 'invite-note' },
          );
        }
        await this.page.fill(noteField, note);
      }
      // Scope to the invitation dialog: a restored messaging bubble also exposes a "Send" button,
      // and activating it would send a message to the wrong recipient.
      const sendControl: SelectorSpec = {
        within: SELECTORS.inviteDialog,
        role: 'button', nameRegex: SELECTORS.sendButton.source, nameFlags: SELECTORS.sendButton.flags,
      };
      if (!(await this.page.waitForSelector(sendControl, 10_000))) {
        throw new AppError('INVITE_UNAVAILABLE', 'the invitation dialog had no Send control', 'Nothing was sent. Open the profile manually and retry.', { step: 'invite-send' });
      }
      // Last look before Send: never press it in a dialog that wants the member's email.
      await this.refuseEmailGate();
      await this.page.clickVerifiedNode(sendControl);
      const confirmed = await this.inviteConfirmed(slug);
      return { status: confirmed ? 'sent' : 'ambiguous' };
    } catch (err) {
      await this.diagnose('invite', err);
      throw err;
    }
  }

  /** Clear only the unsent draft in a recipient-verified conversation. Never clicks Send. */
  async clearDraft(slug: string, recipientName: string): Promise<{ cleared: boolean; text?: string }> {
    await this.navigate(LINKEDIN.profile(slug), 'draft-clear');
    await this.assertOnProfile(slug);
    const deadline = this.deadline(CONVERSATION_TIMEOUT_MS);
    const overlay = await this.clearRestoredConversations();
    let scope: ConversationScope | undefined;
    if (overlay.drafts.length > 0) {
      const count = await this.page.count(SELECTORS.conversationBubble, this.remaining(deadline) ?? 1_000).catch(() => 0);
      for (let index = 0; index < count; index += 1) {
        const bubble = { selector: SELECTORS.conversationBubble, index };
        const recipients = await this.readConversationRecipients(bubble, deadline);
        if (!this.namesRecipient(recipients, recipientName)) continue;
        const drafts = await this.page.text(this.scopedWithin(bubble, SELECTORS.messageEditor), this.remaining(deadline) ?? 1_000).catch(() => []);
        if (drafts.every((value) => value.trim() === '')) continue;
        scope = { pin: await this.page.pin(bubble, 0, this.remaining(deadline) ?? 1_000) };
        break;
      }
    }
    if (scope === undefined) scope = await this.clickMessageAndFindConversation(recipientName, deadline);
    if (scope === undefined) {
      throw this.wrongRecipient(recipientName, await this.openConversationRecipients(undefined, deadline));
    }
    try {
      const editor = this.scoped(scope, SELECTORS.messageEditor);
      const current = (await this.page.text(editor, this.remaining(deadline) ?? 1_000).catch(() => []))
        .find((value) => value.trim() !== '')?.trim();
      if (current === undefined) return { cleared: false };
      await this.page.fill(editor, '');
      const after = await this.page.text(editor, this.remaining(deadline) ?? 1_000).catch(() => ['']);
      if (after.some((value) => value.trim() !== '')) {
        throw new AppError('STALE_THREAD', 'the conversation draft could not be cleared', 'Finish or discard that draft in LinkedIn, then retry.', { step: 'draft-clear' });
      }
      return { cleared: true, text: current };
    } finally {
      await this.release(scope);
    }
  }

  /** Put exact text into a recipient-verified conversation for repeatable draft-reuse tests. Never clicks Send. */
  async setDraft(slug: string, recipientName: string, text: string): Promise<{ ok: true; text: string }> {
    await this.navigate(LINKEDIN.profile(slug), 'draft-set');
    await this.assertOnProfile(slug);
    const deadline = this.deadline(CONVERSATION_TIMEOUT_MS);
    await this.clearRestoredConversations();
    const scope = await this.clickMessageAndFindConversation(recipientName, deadline);
    if (scope === undefined) throw this.wrongRecipient(recipientName, await this.openConversationRecipients(undefined, deadline));
    try {
      const editor = this.scoped(scope, SELECTORS.messageEditor);
      const current = (await this.page.text(editor, this.remaining(deadline) ?? 1_000).catch(() => []))
        .find((value) => value.trim() !== '')?.trim();
      if (current !== undefined && current !== text.trim()) {
        throw new AppError('STALE_THREAD', 'the conversation already holds a different unsent draft', 'Clear it first, then retry.', { step: 'draft-set' });
      }
      await this.page.fill(editor, text);
      const after = (await this.page.text(editor, this.remaining(deadline) ?? 1_000).catch(() => []))
        .find((value) => value.trim() !== '')?.trim();
      if (after !== text.trim()) {
        throw new AppError('STALE_THREAD', 'the conversation draft could not be set', 'Nothing was sent. Check LinkedIn, then retry.', { step: 'draft-set' });
      }
      return { ok: true, text };
    } finally {
      await this.release(scope);
    }
  }

  async sendMessage(slug: string, text: string, recipientName: string): Promise<MessageOutcome> {
    assertSendableText(text, 'message');
    await this.navigate(LINKEDIN.profile(slug), 'message-precheck');
    await this.assertOnProfile(slug);
    let scope: ConversationScope | undefined;
    try {
      const overlay = await this.clearRestoredConversations();
      const conversationDeadline = this.deadline(CONVERSATION_TIMEOUT_MS);
      if (overlay.drafts.length > 0) {
        if (!overlay.complete) {
          throw new AppError(
            'STALE_THREAD',
            `the conversation overlay could not be fully inspected while a draft was preserved (${overlay.drafts.join(', ')})`,
            'Nothing was sent. Finish or discard that draft in LinkedIn, call close_overlay, then retry.',
            { step: 'message-precheck', drafts: overlay.drafts, remaining: overlay.remaining },
          );
        }
        scope = await this.findConversationWithDraft(recipientName, text, conversationDeadline);
        if (scope === undefined) {
          throw new AppError(
            'STALE_THREAD',
            `another conversation is still open with an unsent draft (${overlay.drafts.join(', ')})`,
            'Nothing was sent. Finish or discard that draft in LinkedIn, call close_overlay, then retry.',
            { step: 'message-precheck', drafts: overlay.drafts },
          );
        }
      } else if (!overlay.complete) {
        // A fully inspected overlay may keep an empty bubble open; the pinned recipient check below
        // handles that. Only an inspection that could not account for the bubbles is unsafe to send after.
        throw new AppError(
          'SELECTOR_FAILED',
          'could not verify that no restored conversation was left open before sending',
          'Nothing was sent. Call close_overlay, then retry.',
          { step: 'message-precheck', remaining: overlay.remaining },
        );
      }
      if (scope === undefined) {
        scope = await this.clickMessageAndFindConversation(recipientName, conversationDeadline);
        if (scope === undefined) {
          throw this.wrongRecipient(recipientName, await this.openConversationRecipients(undefined, conversationDeadline));
        }
      }
      const editor = this.scoped(scope, SELECTORS.messageEditor);
      if (!(await this.page.waitForSelector(editor, 15_000))) {
        throw new AppError('SELECTOR_FAILED', 'the conversation had no message editor', 'Nothing was typed. Call close_overlay and retry.', { step: 'message-editor' });
      }
      // LinkedIn restores unsent drafts. Ctrl+A inside fill() would silently overwrite one, so reuse
      // an exact approved draft in place and refuse any other text.
      let currentDraft: string | undefined;
      try {
        currentDraft = (await this.page.text(editor)).find((value) => value.trim() !== '');
      } catch (err) {
        throw new AppError('SELECTOR_FAILED', 'could not read the conversation editor before sending', 'Nothing was typed. Call close_overlay and retry.', {
          step: 'message-precheck', cause: err instanceof Error ? err.message : String(err),
        });
      }
      // The draft may restore after the overlay inspection and before this read. Reuse it whenever it is
      // exactly the approved text, regardless of which path found the conversation; refuse any other text.
      if (currentDraft !== undefined) {
        if (currentDraft.trim() !== text.trim()) {
          throw new AppError(
            'STALE_THREAD',
            `the conversation with ${recipientName} holds a different unsent draft ("${currentDraft.slice(0, 80)}")`,
            'Nothing was sent. Finish or discard that draft in LinkedIn, call close_overlay, then retry.',
            { step: 'message-precheck', slug, drafts: [recipientName], preservedDraft: currentDraft },
          );
        }
        if (!(await this.reuseVerifiedDraft(scope, recipientName, text, conversationDeadline))) {
          throw new AppError(
            'STALE_THREAD',
            `the exact draft in the conversation with ${recipientName} changed before sending`,
            'Nothing was sent. Finish or discard that draft in LinkedIn, call close_overlay, then retry.',
            { step: 'message-precheck', slug, drafts: [recipientName], preservedDraft: currentDraft },
          );
        }
      } else {
        await this.page.fill(editor, text);
      }
      if (!this.namesRecipient(await this.readConversationRecipients({ pinned: scope.pin }), recipientName)) {
        throw this.wrongRecipient(recipientName, await this.openConversationRecipients());
      }
      let before = 0;
      try {
        before = deliveredCount(await this.page.text(this.scoped(scope, SELECTORS.sentMessageBody)), text);
      } catch (err) {
        throw new AppError('SELECTOR_FAILED', 'could not read the conversation before sending', 'Nothing was sent. Call close_overlay and retry.', {
          step: 'message-precheck', cause: err instanceof Error ? err.message : String(err),
        });
      }
      // LinkedIn's confirmation overlay can cover Send even after Cancel. The shim finds an
      // uncovered point inside the pinned control before CdpPage dispatches trusted mouse input.
      const sendButton = this.scoped(scope, { role: 'button', nameRegex: SELECTORS.sendButton.source, nameFlags: SELECTORS.sendButton.flags });
      await this.page.clickVerifiedNode(sendButton);
      // A click can be dispatched without LinkedIn acting on it, leaving the approved draft in the box with Send
      // enabled. Retry exactly once, and only while the editor still holds the exact text and nothing was delivered.
      if (await this.sendClickWasSwallowed(scope, text, before)) {
        await this.page.clickVerifiedNode(sendButton);
      }
      let confirmed = false;
      const confirmationDeadline = this.deadline(CONFIRM_TIMEOUT_MS);
      for (;;) {
        const budget = this.remaining(confirmationDeadline);
        if (budget === undefined) break;
        const bodies = await this.page.text(this.scoped(scope, SELECTORS.sentMessageBody), budget).catch(() => []);
        if (deliveredCount(bodies, text) > before) { confirmed = true; break; }
        await this.waitForConversation(CONFIRM_POLL_MS, confirmationDeadline);
      }
      const artifactPath = await captureArtifacts(this.page, this.artifactsDir, 'message-sent', { now: this.now }).catch(() => undefined);
      return artifactPath ? { status: confirmed ? 'sent' : 'ambiguous', artifactPath } : { status: confirmed ? 'sent' : 'ambiguous' };
    } catch (err) {
      await this.diagnose('message', err);
      throw err;
    } finally {
      if (scope !== undefined) await this.release(scope);
    }
  }

  /**
   * True only when, after the register window, the verified editor still holds exactly the approved text and no
   * new delivered body appeared. Any other state (editor cleared, bubble gone, unreadable, text changed, delivered)
   * means the click did something or the page can no longer be trusted, so the caller must not click again.
   */
  private async sendClickWasSwallowed(scope: ConversationScope, text: string, before: number): Promise<boolean> {
    const deadline = this.deadline(SEND_REGISTER_MS);
    const draftIntact = async (): Promise<boolean | undefined> => {
      const budget = this.remaining(this.deadline(CONFIRM_TIMEOUT_MS)) ?? CONFIRM_TIMEOUT_MS;
      try {
        const bodies = await this.page.text(this.scoped(scope, SELECTORS.sentMessageBody), budget);
        if (deliveredCount(bodies, text) > before) return false;
        const draft = (await this.page.text(this.scoped(scope, SELECTORS.messageEditor), budget)).find((value) => value.trim() !== '');
        return draft !== undefined && draft.trim() === text.trim();
      } catch {
        return undefined;
      }
    };
    for (;;) {
      const intact = await draftIntact();
      if (intact !== true) return false;
      if (this.remaining(deadline) === undefined) return true;
      await this.waitForConversation(SEND_REGISTER_POLL_MS, deadline);
    }
  }

  async closeOverlay(): Promise<OverlayState> {
    const deadline = this.deadline(CONVERSATION_TIMEOUT_MS);
    const inspect = async (): Promise<number> => {
      const budget = this.remaining(deadline);
      if (budget === undefined) throw new Error('overlay cleanup deadline exhausted');
      return this.page.count(SELECTORS.allConversationBubble, budget);
    };
    let before = 0;
    try {
      before = await inspect();
    } catch {
      return { closed: false, complete: false, remaining: 0, recipients: [], drafts: [] };
    }
    if (before === 0) return { closed: true, complete: true, remaining: 0, recipients: [], drafts: [] };

    const drafts: string[] = [];
    let complete = true;
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const count = await inspect();
        if (count === 0) break;
        for (let index = count - 1; index >= 0; index -= 1) {
          const bubble = { selector: SELECTORS.allConversationBubble, index };
          const editorBudget = this.remaining(deadline);
          if (editorBudget === undefined) throw new Error('overlay cleanup deadline exhausted');
          const editor = await this.page.text(this.scopedWithin(bubble, SELECTORS.messageEditor), editorBudget);
          if (editor.some((value) => value.trim() !== '')) {
            const name = (await this.readConversationRecipients(bubble, deadline))[0];
            if (name !== undefined && !drafts.includes(name)) drafts.push(name);
            continue;
          }
          const clickBudget = this.remaining(deadline);
          if (clickBudget === undefined) throw new Error('overlay cleanup deadline exhausted');
          await this.page.click(this.scopedWithin(bubble, {
            role: 'button', nameRegex: SELECTORS.closeConversationButton.source, nameFlags: SELECTORS.closeConversationButton.flags,
          }), 0, clickBudget).catch(() => undefined);
        }
        await this.waitForConversation(CONVERSATION_POLL_MS, deadline);
      }
    } catch {
      complete = false;
    }

    let remaining = 0;
    try {
      remaining = await inspect();
    } catch {
      complete = false;
    }
    let recipients: string[] = [];
    try {
      if (remaining > 0) recipients = await this.openConversationRecipients(SELECTORS.allConversationBubble, deadline);
    } catch {
      complete = false;
    }
    return {
      closed: complete && remaining === 0,
      complete,
      remaining,
      recipients: remaining === 0 ? [] : recipients,
      drafts,
    };
  }

  /**
   * Capture the best image inside `scope`, clipped to its rectangle. Never breaks the parent read:
   * `located` distinguishes "no usable image" from a sink/screenshot failure after one was found.
   */
  private async captureScopedMedia(
    kind: MediaKind, key: string, source: MediaSource, scope: string,
  ): Promise<{ record?: MediaRecord; located: boolean; error?: unknown }> {
    let located = false;
    try {
      const selector = mediaImagesSelector(scope);
      const images = await this.page.resolve(selector);
      const chosen = pickMediaImageIndex(images.map((image) => image.src), kind);
      if (chosen === undefined) return { located };
      located = true;
      // `chosen` indexes the visible list that resolve() returned, so pass it as the visible-list
      // index rather than as spec.index (which counts hidden nodes too and would pick another image).
      await this.page.scrollIntoView(selector, chosen);
      const rect = await this.page.rect(selector, chosen);
      const record = await this.media.capture({ kind, key, source }, async (absPath) => {
        await this.page.screenshot({ path: absPath, clip: rect });
      });
      return { record, located };
    } catch (err) {
      // A missing image or unwritable file must not fail the read doing the work.
      return { located, error: err };
    }
  }

  async captureCompanyMedia(input: { company: string; pageUrl: string }): Promise<void> {
    await this.navigate(input.pageUrl.split('?')[0] as string, 'company');
    const landed = await this.page.url();
    if (/\/(login|authwall|checkpoint|uas\/)/.test(landed)) {
      throw new AppError('SESSION_EXPIRED', 'LinkedIn redirected to a login or verification page.', `To refresh the session, ${LOGIN_STEPS}. Then retry.`);
    }
    const capture = await this.captureScopedMedia('company', companyMediaKey(input.company), 'company_page', 'main');
    if (capture.record !== undefined) return;
    if (capture.located) {
      const cause = capture.error instanceof Error ? capture.error.message : 'the media sink did not record a file';
      await this.diagnose('company-media', new AppError(
        'SELECTOR_FAILED',
        `the company logo was found but could not be captured (${cause})`,
        'The logo file could not be written. Nothing was sent.',
        { step: 'company-media', cause },
      ));
    }
    const inMain = await this.page.count('main img').catch(() => -1);
    const anywhere = await this.page.count('img').catch(() => -1);
    const title = (await this.page.title().catch(() => '')).slice(0, 60);
    if (/just a moment|security (check|verification)|verify you are|captcha/i.test(title)) {
      throw new AppError('RATE_LIMITED', `LinkedIn served a bot check ("${title}") at ${new URL(landed).pathname}.`, 'Wait a few hours before capturing more media; do not retry now.');
    }
    throw new AppError(
      'SELECTOR_FAILED',
      `No usable logo image on the company page (main img ${inMain}, page img ${anywhere}, title "${title}", at ${new URL(landed).pathname}).`,
      'Skip this company; its page has no logo to capture.',
    );
  }

}
