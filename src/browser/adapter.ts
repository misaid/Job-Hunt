import type { Degree, InviteOutcome, MessageOutcome, MediaKind, MediaSource, RawJob, RawPerson, RawProfile, Relationship, SessionInfo, ThreadMessage } from '../types.js';
import type { Locator } from 'playwright';
import type { MediaSink } from '../media/sink.js';
import { mediaImagesSelector, personCardSelector, pickMediaImageIndex } from '../media/locate.js';
import { companyMediaKey, personMediaKey } from '../media/paths.js';
import { ensureSession, type SessionHandle } from './session.js';
import { LINKEDIN, SELECTORS } from './linkedin.js';
import { captureArtifacts, withArtifacts } from './artifacts.js';
import { withRetry } from './retry.js';
import { looksLikeNoResultsPage, looksLikeSearchPage, parseJobDetailHtml, parseJobsHtml, parseProfileHtml, parseSearchHtml, parseThreadHtml, parseInboxListHtml, type InboxRow } from './parsers.js';
import { selectRecentJobs } from '../domain/jobs.js';
import { isCompanyPageUrl, parseCompanyIdFromHtml, parseSoleCompanySlugFromSearchHtml } from '../domain/company.js';
import { AppError } from '../errors.js';
import { assertSendableText } from '../domain/validation.js';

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
}

export interface JobSearchResult {
  jobs: RawJob[];
  hiddenRemote: number;
}

export interface Browser {
  info(): Promise<SessionInfo>;
  ensure(): Promise<SessionInfo>;
  searchPeople(input: SearchInput): Promise<RawPerson[]>;
  resolveCompanyId(input: { company: string; companyUrl?: string }): Promise<string>;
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
  /**
   * Read the existing conversation with this person, without sending anything.
   * Returns [] when the thread has no delivered messages yet.
   */
  readThread(slug: string, recipientName: string): Promise<ThreadMessage[]>;
  /**
   * Read the Messaging dock's conversation list (who, latest snippet, who sent it) without opening any
   * thread, so nothing is marked as read. Returns every row; the caller decides which ones matter.
   */
  readInboxList(): Promise<InboxRow[]>;
  /** Read a job posting's description text. */
  getJobDescription(url: string): Promise<{ description: string }>;
  isReady(): Promise<{ ready: boolean; info?: SessionInfo }>;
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

export class PlaywrightBrowser implements Browser {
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
  private async captureScopedMedia(kind: MediaKind, key: string, source: MediaSource, scope: string): Promise<void> {
    try {
      await this.media.capture({ kind, key, source }, async (absPath) => {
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
    }
  }

  async resolveCompanyId(input: { company: string; companyUrl?: string }): Promise<string> {
    const asPage = input.companyUrl && isCompanyPageUrl(input.companyUrl) ? input.companyUrl.split('?')[0] as string : undefined;
    if (asPage) {
      const companyHtml = await this.navigate(asPage, 'company');
      await this.captureScopedMedia('company', companyMediaKey(input.company), 'company_page', 'main');
      const id = parseCompanyIdFromHtml(companyHtml);
      if (id) return id;
    } else {
      // A companies search yields slugs, not ids, and only when it is unambiguous.
      const slug = parseSoleCompanySlugFromSearchHtml(await this.navigate(LINKEDIN.companyLookup(input.company), 'company-search'));
      if (slug) {
        const companyPageHtml = await this.navigate(LINKEDIN.companyPage(slug), 'company');
        await this.captureScopedMedia('company', companyMediaKey(input.company), 'company_page', 'main');
        const id = parseCompanyIdFromHtml(companyPageHtml);
        if (id) return id;
      }
    }
    throw new AppError(
      'COMPANY_NOT_FOUND',
      `Could not resolve a LinkedIn company id for "${input.company}"`,
      'Open the company\'s LinkedIn page in a browser and pass its URL as companyUrl, for example https://www.linkedin.com/company/acme/.',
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

  async checkRelationship(slugs: string[]): Promise<Array<{ slug: string; relationship: Relationship; degree: Degree }>> {
    const results: Array<{ slug: string; relationship: Relationship; degree: Degree }> = [];
    for (const slug of slugs) {
      const profile = await this.getProfile(slug);
      results.push({ slug, relationship: profile.relationship, degree: profile.degree });
    }
    return results;
  }

  async searchJobs(input: SearchJobsInput): Promise<JobSearchResult> {
    return withArtifacts(this.session.page, this.artifactsDir, 'jobs', async () => {
      const html = await this.navigate(LINKEDIN.jobsSearch(input.keywords, input.location), 'jobs-navigate');
      const parsed = parseJobsHtml(html, this.now());
      // A page with no cards is either genuinely empty or no longer matches our
      // selectors. Only an explicit no-results marker may mean "no jobs".
      if (parsed.length === 0 && !looksLikeNoResultsPage(html)) {
        throw new Error('the jobs page contained no recognizable postings');
      }
      return selectRecentJobs(parsed, input.limit === undefined ? {} : { limit: input.limit });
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
      if (await this.session.page.locator(SELECTORS.inviteDialog).first().isVisible().catch(() => false)) return;
    }
    throw new AppError(
      'INVITE_UNAVAILABLE',
      'could not open the invitation dialog',
      'The profile offered no usable Connect control. Nothing was sent.',
      { step: 'invite-open' },
    );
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
  private async openConversationRecipients(): Promise<string[]> {
    const names: string[] = [];
    for (const frame of this.session.page.frames()) {
      const bubbles = frame.locator(SELECTORS.conversationBubble).filter({ visible: true });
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
      'Nothing was sent. Close the messaging overlay in LinkedIn, then retry. If it keeps opening a different thread, message this person manually.',
      { step: 'message-recipient', expected: recipientName, open },
    );
  }

  async sendMessage(slug: string, text: string, recipientName: string): Promise<MessageOutcome> {
    assertSendableText(text, 'message');
    await this.navigate(LINKEDIN.profile(slug), 'message-precheck');
    // Bind the send to the profile we asked for. Without this, a redirect or a
    // slow navigation can leave us typing into whoever is on screen.
    this.assertOnProfile(slug);
    // Close any conversation left open by an earlier send. This narrows the
    // window in which LinkedIn can restore the previous thread, but it is not
    // trusted on its own: the recipient check below is the actual guard.
    await this.closeOpenConversations();
    if ((await this.openConversationCount()) > 0) {
      throw new AppError(
        'STALE_THREAD',
        'a LinkedIn conversation was already open and could not be closed',
        'Nothing was sent: that thread may belong to someone else. Close the messaging overlay in LinkedIn, then retry.',
        { step: 'message-precheck', slug },
      );
    }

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
      await conversation.bubble.getByRole('button', { name: SELECTORS.sendButton }).first().click({ timeout: 10_000 });
    });

    const confirmed = await withArtifacts(this.session.page, this.artifactsDir, 'message-confirm', async () => {
      const conversation = await this.findConversation(recipientName, 17);
      if (!conversation) throw new Error('the verified conversation disappeared before delivery could be confirmed');
      // Confirm the delivered bubble itself, not the draft editor: a composer
      // that still holds the text must never read as "sent".
      await conversation.bubble
        .locator(SELECTORS.sentMessageBody)
        .filter({ hasText: text.slice(0, 40) })
        .first()
        .waitFor({ timeout: 15_000 });
      return true;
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
    await this.navigate(LINKEDIN.profile(slug), 'thread-precheck');
    this.assertOnProfile(slug);
    // Verify the conversation header links back to the same profile URL
    const profileUrlFromThread = await this.session.page.locator('a[href*="linkedin.com/in/"]').first().getAttribute('href').catch(() => undefined);
    if (profileUrlFromThread && !profileUrlFromThread.includes(slug)) {
      throw new AppError('STALE_THREAD', `the open conversation links to a different profile (${profileUrlFromThread})`, 'Close the overlay and retry.');
    }
    const html = await withArtifacts(this.session.page, this.artifactsDir, 'thread-read', async () => {
      const page = this.session.page;
      await page.getByRole('link', { name: SELECTORS.messageButton }).first().click({ timeout: 10_000 });
      const conversation = await this.findConversation(recipientName);
      if (!conversation) throw this.wrongRecipient(recipientName, await this.openConversationRecipients());
      // A brand-new thread has no delivered body; waiting briefly lets an
      // existing thread render its history without failing the read.
      await conversation.bubble.locator(SELECTORS.sentMessageBody).first().waitFor({ timeout: 5_000 }).catch(() => undefined);
      // The conversation overlay now lives in the #interop-outlet shadow root, which page.content() leaves out.
      const overlay = await page.evaluate(() => document.querySelector('#interop-outlet')?.shadowRoot?.innerHTML ?? '').catch(() => '');
      return `${await page.content()}\n${overlay}`;
    });
    await this.closeOpenConversations();
    return parseThreadHtml(html);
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
    return this.session.page
      .locator(SELECTORS.conversationBubble)
      .filter({ visible: true })
      .count()
      .catch(() => 0);
  }

  /**
   * Close each open messaging bubble with its own close control. Escape alone is
   * not enough: LinkedIn's overlay handles it inconsistently, and when it does
   * nothing the leftover thread keeps winning the composer search.
   */
  private async closeOpenConversations(): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const bubbles = this.session.page.locator(SELECTORS.conversationBubble).filter({ visible: true });
      const count = await bubbles.count().catch(() => 0);
      if (count === 0) return;
      let dismissed = false;
      for (let i = count - 1; i >= 0; i -= 1) {
        const bubble = bubbles.nth(i);
        const close = bubble.getByRole('button', { name: SELECTORS.closeConversationButton }).first();
        if (!(await close.isVisible().catch(() => false))) continue;
        await close.click({ timeout: 3_000 }).catch(() => undefined);
        dismissed = true;
      }
      if (!dismissed) await this.session.page.keyboard.press('Escape');
      await this.session.page.waitForTimeout(300);
    }
  }
}
