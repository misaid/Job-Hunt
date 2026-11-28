import path from 'node:path';
import type {
  Browser, JobSearchResult, OverlayState, ReadThreadOptions, SearchInput, SearchJobsInput, ThreadRead,
} from '../adapter.js';
import type {
  Degree, EmploymentContext, InviteOutcome, MessageOutcome, RecentPostContext, RawJob, RawPerson, RawProfile,
  Relationship, SessionInfo, ThreadMessage,
} from '../../types.js';
import { AppError, LOGIN_STEPS } from '../../errors.js';
import { assertSendableText } from '../../domain/validation.js';
import { deliveredCount } from '../adapter.js';
import { selectRecentJobs } from '../../domain/jobs.js';
import { companyMediaKey } from '../../media/paths.js';
import type { MediaSink } from '../../media/sink.js';
import {
  companyIdFromUrl, companySlugFromUrl, isCompanyPageUrl, parseCompanyIdFromHtml, parseSoleCompanySlugFromSearchHtml,
} from '../../domain/company.js';
import { expandRegion } from '../regions.js';
import { captureArtifacts } from '../artifacts.js';
import { LINKEDIN, SELECTORS } from '../linkedin.js';
import {
  looksLikeNoResultsPage, looksLikeSearchPage, parseEmployment, parseInboxListHtml, parseJobDetailHtml,
  parseJobsHtml, parseProfileHtml, parseRecentPosts, parseSearchHtml, parseThreadHtml, type InboxRow,
} from '../parsers.js';
import { CdpPage } from './page.js';
import type { CdpTransport } from './transport.js';

const PAGE_SIZE = 10;
const MAX_AGE_MS = 5 * 60 * 1000;
const OVERLAY_SETTLE_MS = 1_000;
const ACTIVITY_FATAL = new Set(['SESSION_EXPIRED', 'RATE_LIMITED', 'MCP_STANDBY', 'BROWSER_BUSY', 'SHUTTING_DOWN']);
const MESSAGE_CONTROL = 'a[aria-label="Message"], button[aria-label="Message"], a:has-text("Message"), button:has-text("Message")';
const SEND_CONTROL = 'button[aria-label^="Send"], button:has-text("Send")';
const NOTE_TEXTAREA = 'textarea[name="message"], div[role="dialog"] textarea';
const PENDING_BADGE = 'div[role="dialog"]:has-text("pending"), .artdeco-pill:has-text("pending")';
const CONFIRM_POLL_MS = 500;
const CONFIRM_POLLS = 30;

interface GeoHit { id: string; displayName: string }

export interface CdpExtensionBrowserOptions {
  now?: () => Date;
  artifactsDir?: string;
  media?: MediaSink;
}

/** A `Browser` backed by the owned Chrome tab rather than a Playwright-launched browser. */
export class CdpExtensionBrowser implements Browser {
  private readonly page: CdpPage;
  private readonly now: () => Date;
  private readonly artifactsDir: string;
  private readonly media: MediaSink;
  private readonly geoCache = new Map<string, GeoHit>();
  private cachedInfo?: SessionInfo;
  private lastCheck?: number;

  constructor(transport: CdpTransport, opts: CdpExtensionBrowserOptions = {}) {
    this.page = new CdpPage(transport);
    this.now = opts.now ?? (() => new Date());
    this.artifactsDir = opts.artifactsDir ?? path.join(process.cwd(), 'artifacts');
    this.media = opts.media ?? { capture: async () => undefined };
  }

  async info(): Promise<SessionInfo> {
    const last = this.lastCheck ?? 0;
    if (this.cachedInfo?.valid && Date.now() - last < MAX_AGE_MS) return this.cachedInfo;
    const cookies = await this.page.cookies(LINKEDIN.base);
    const session = cookies.find((cookie) => cookie.name === 'li_at');
    if (!session || session.value.length < 100) {
      throw new AppError(
        'SESSION_EXPIRED',
        'LinkedIn session cookie is missing; no session cookie was found in the owned Chrome tab.',
        `To sign in again, ${LOGIN_STEPS}. Then retry.`,
      );
    }
    await this.page.goto(LINKEDIN.feed);
    const landed = await this.page.url();
    if (/\/(login|authwall|checkpoint|uas\/)/.test(landed)) {
      throw new AppError('SESSION_EXPIRED', 'LinkedIn redirected to the login wall.', `To refresh the session, ${LOGIN_STEPS}. Then retry.`);
    }
    const info: SessionInfo = { valid: true, capturedAt: this.now().toISOString() };
    this.cachedInfo = info;
    this.lastCheck = Date.now();
    return info;
  }

  ensure(): Promise<SessionInfo> { return this.info(); }

  async isReady(): Promise<{ ready: boolean; info?: SessionInfo }> {
    try {
      return { ready: true, info: await this.info() };
    } catch {
      return { ready: false };
    }
  }

  private async navigate(url: string, step: string): Promise<string> {
    await this.ensure();
    try {
      await this.page.goto(url);
      return await this.page.html();
    } catch (err) {
      await captureArtifacts(this.page, this.artifactsDir, step).catch(() => undefined);
      throw err;
    }
  }

  private async diagnose(step: string, err: unknown): Promise<never> {
    await captureArtifacts(this.page, this.artifactsDir, step).catch(() => undefined);
    throw err;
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
      const id = parseCompanyIdFromHtml(html, companySlugFromUrl(input.companyUrl));
      if (id) return id;
    } else {
      const slug = parseSoleCompanySlugFromSearchHtml(await this.navigate(LINKEDIN.companyLookup(input.company), 'company-search'));
      if (slug) {
        const id = parseCompanyIdFromHtml(await this.navigate(LINKEDIN.companyPage(slug), 'company'), slug);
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
    return parseProfileHtml(html, slug);
  }

  async checkRelationship(slugs: string[]): Promise<Array<{ slug: string; relationship: Relationship; degree: Degree }>> {
    const results: Array<{ slug: string; relationship: Relationship; degree: Degree }> = [];
    for (const slug of slugs) {
      const profile = await this.getProfile(slug);
      results.push({ slug, relationship: profile.relationship, degree: profile.degree });
    }
    return results;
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
    let body: unknown;
    try {
      body = await this.page.eval<unknown>(`fetch(${JSON.stringify(LINKEDIN.geoLookup(query))}).then(r => r.json())`, 15_000);
    } catch (err) {
      throw unusable(err instanceof Error ? err.message.split('\n')[0] ?? 'request failed' : 'request failed');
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
    const html = await this.navigate(LINKEDIN.jobsSearch(input.keywords, place.id), 'jobs');
    const landed = await this.page.url();
    if (!landed.includes(`geoId=${place.id}`)) {
      throw new AppError(
        'SELECTOR_FAILED',
        `LinkedIn did not apply the location "${place.displayName}" to the job search`,
        'LinkedIn changed its job search page, so the results would be for a different place and were not returned. Nothing was saved.',
        { step: 'jobs-location' },
      );
    }
    const parsed: RawJob[] = parseJobsHtml(html, this.now());
    if (parsed.length === 0 && !looksLikeNoResultsPage(html)) {
      throw new AppError('SELECTOR_FAILED', 'the jobs page contained no recognizable postings', 'Open LinkedIn manually and retry.', { step: 'jobs' });
    }
    return { ...selectRecentJobs(parsed, input.limit === undefined ? {} : { limit: input.limit }), searchedLocation: place.displayName };
  }

  async getJobDescription(url: string): Promise<{ description: string }> {
    if (!/^https?:\/\/([a-z0-9-]+\.)*linkedin\.com\/jobs\//i.test(url)) {
      throw new AppError('INVALID_INPUT', 'the URL is not a LinkedIn job posting', 'Pass the job\'s linkedin.com/jobs/view/… URL.');
    }
    const html = await this.navigate(url, 'job-detail');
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

  private async readConversationRecipients(): Promise<string[]> {
    const header = await this.page.text('header').catch(() => []);
    const pills = await this.page.text(SELECTORS.composeRecipients).catch(() => []);
    return [...header, ...pills].map((line) => line.trim()).filter((line) => line !== '');
  }

  private async openConversation(recipientName: string): Promise<void> {
    try {
      if ((await this.page.count(MESSAGE_CONTROL)) === 0) {
        throw new AppError('SELECTOR_FAILED', 'the profile had no Message control', 'Open the profile manually and retry.', { step: 'message-open' });
      }
      await this.page.click(MESSAGE_CONTROL);
      const open = await this.readConversationRecipients();
      if (!this.namesRecipient(open, recipientName)) await this.diagnose('message-recipient', this.wrongRecipient(recipientName, open));
    } catch (err) {
      if (err instanceof AppError && err.code === 'WRONG_RECIPIENT') throw err;
      await this.diagnose('message-open', err);
    }
  }

  private async openThread(slug: string, recipientName: string): Promise<void> {
    await this.navigate(LINKEDIN.profile(slug), 'thread-precheck');
    await this.assertOnProfile(slug);
    await this.openConversation(recipientName);
  }

  async readThread(slug: string, recipientName: string): Promise<ThreadMessage[]> {
    await this.openThread(slug, recipientName);
    return parseThreadHtml(await this.page.html());
  }

  async readThreadFull(slug: string, recipientName: string, opts?: ReadThreadOptions): Promise<ThreadRead> {
    await this.openThread(slug, recipientName);
    let messages = parseThreadHtml(await this.page.html());
    if (opts === undefined) return { messages, reachedTop: false };
    const maxMessages = opts.maxMessages ?? 200;
    const maxSteps = opts.maxSteps ?? 25;
    let reachedTop = false;
    let stagnant = 0;
    for (let step = 0; step < maxSteps; step += 1) {
      if (opts.stopWhen?.(messages) || messages.length >= maxMessages) break;
      const before = messages.map((message) => JSON.stringify(message)).join('\n');
      await this.page.scrollTop(SELECTORS.messageListScroller, 0);
      await new Promise((resolve) => setTimeout(resolve, 250));
      const next = parseThreadHtml(await this.page.html());
      const after = next.map((message) => JSON.stringify(message)).join('\n');
      stagnant = after === before ? stagnant + 1 : 0;
      messages = next;
      if (stagnant >= 2) { reachedTop = true; break; }
    }
    return { messages: messages.slice(0, maxMessages), reachedTop };
  }

  async readInboxList(): Promise<InboxRow[]> {
    return parseInboxListHtml(await this.navigate(LINKEDIN.feed, 'inbox'));
  }

  async sendInvite(slug: string, note?: string): Promise<InviteOutcome> {
    if (note !== undefined && note.trim() !== '') assertSendableText(note, 'connection note');
    const html = await this.navigate(LINKEDIN.profile(slug), 'invite-precheck');
    const { relationship } = parseProfileHtml(html, slug);
    if (relationship === 'connected') return { status: 'already_connected' };
    if (relationship === 'pending') return { status: 'already_pending' };
    try {
      const connect = SELECTORS.connectControl(slug);
      if ((await this.page.count(connect)) === 0) {
        throw new AppError('INVITE_UNAVAILABLE', 'could not find this person\'s Connect control', 'The profile may lead with Follow. Nothing was sent.', { step: 'invite-open' });
      }
      await this.page.click(connect);
      if (note !== undefined && note.trim() !== '') {
        if (!(await this.page.waitForSelector(NOTE_TEXTAREA, 10_000))) {
          throw new AppError('NOTE_UNAVAILABLE', 'LinkedIn did not offer a note box for this invitation', 'You may be out of free custom notes. Nothing was sent.');
        }
        await this.page.type(NOTE_TEXTAREA, note);
      }
      if (!(await this.page.waitForSelector(SEND_CONTROL, 10_000))) {
        throw new AppError('INVITE_UNAVAILABLE', 'the invitation dialog had no Send control', 'Nothing was sent. Open the profile manually and retry.', { step: 'invite-send' });
      }
      await this.page.click(SEND_CONTROL);
      const confirmed = await this.page.waitForSelector(PENDING_BADGE, 10_000);
      return { status: confirmed ? 'sent' : 'ambiguous' };
    } catch (err) {
      await this.diagnose('invite', err);
      throw err;
    }
  }

  async sendMessage(slug: string, text: string, recipientName: string): Promise<MessageOutcome> {
    assertSendableText(text, 'message');
    await this.navigate(LINKEDIN.profile(slug), 'message-precheck');
    await this.assertOnProfile(slug);
    if ((await this.page.count(SELECTORS.conversationBubble)) > 0) {
      await this.page.press('Escape');
      if ((await this.page.count(SELECTORS.conversationBubble)) > 0) {
        throw new AppError('STALE_THREAD', 'a LinkedIn conversation was already open and could not be closed', 'Nothing was sent: that thread may belong to someone else. Call close_overlay, then retry.', { step: 'message-precheck', slug });
      }
    }
    try {
      await this.page.click(MESSAGE_CONTROL);
      const open = await this.readConversationRecipients();
      if (!this.namesRecipient(open, recipientName)) await this.diagnose('message-recipient', this.wrongRecipient(recipientName, open));
      if (!(await this.page.waitForSelector(SELECTORS.messageEditor, 15_000))) {
        throw new AppError('SELECTOR_FAILED', 'the conversation had no message editor', 'Nothing was typed. Call close_overlay and retry.', { step: 'message-editor' });
      }
      await this.page.type(SELECTORS.messageEditor, text);
      if (!this.namesRecipient(await this.readConversationRecipients(), recipientName)) {
        await this.diagnose('message-recipient', this.wrongRecipient(recipientName, await this.readConversationRecipients()));
      }
      const before = deliveredCount(await this.page.text(SELECTORS.sentMessageBody).catch(() => []), text);
      await this.page.click(SEND_CONTROL);
      let confirmed = false;
      for (let poll = 0; poll < CONFIRM_POLLS; poll += 1) {
        const bodies = await this.page.text(SELECTORS.sentMessageBody).catch(() => []);
        if (deliveredCount(bodies, text) > before) { confirmed = true; break; }
        await new Promise((resolve) => setTimeout(resolve, CONFIRM_POLL_MS));
      }
      const artifactPath = await captureArtifacts(this.page, this.artifactsDir, 'message-sent').catch(() => undefined);
      return artifactPath ? { status: confirmed ? 'sent' : 'ambiguous', artifactPath } : { status: confirmed ? 'sent' : 'ambiguous' };
    } catch (err) {
      await this.diagnose('message', err);
      throw err;
    }
  }

  async closeOverlay(): Promise<OverlayState> {
    const before = await this.page.count(SELECTORS.allConversationBubble);
    if (before === 0) return { closed: true, complete: true, remaining: 0, recipients: [], drafts: [] };
    const recipients = await this.readConversationRecipients();
    const drafts: string[] = [];
    for (const name of recipients) {
      const editors = await this.page.text(SELECTORS.messageEditor).catch(() => []);
      if (editors.some((value) => value.trim() !== '')) drafts.push(name);
    }
    await this.page.press('Escape');
    const remaining = await this.page.count(SELECTORS.allConversationBubble);
    return {
      closed: remaining === 0,
      complete: true,
      remaining,
      recipients: remaining === 0 ? [] : recipients,
      drafts,
    };
  }

  async captureCompanyMedia(input: { company: string; pageUrl: string }): Promise<void> {
    await this.navigate(input.pageUrl.split('?')[0] as string, 'company');
    const landed = await this.page.url();
    if (/\/(login|authwall|checkpoint|uas\/)/.test(landed)) {
      throw new AppError('SESSION_EXPIRED', 'LinkedIn redirected to a login or verification page.', `To refresh the session, ${LOGIN_STEPS}. Then retry.`);
    }
    await this.media.capture(
      { kind: 'company', key: companyMediaKey(input.company), source: 'company_page' },
      async (absPath) => { await this.page.screenshot({ path: absPath, fullPage: true }); },
    );
  }
}
