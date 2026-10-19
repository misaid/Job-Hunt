import type { Degree, InviteOutcome, MessageOutcome, RawPerson, RawProfile, Relationship, SessionInfo } from '../types.js';
import { ensureSession, type SessionHandle } from './session.js';
import { LINKEDIN } from './linkedin.js';
import { withArtifacts } from './artifacts.js';
import { withRetry } from './retry.js';
import { parseProfileHtml, parseSearchHtml } from './parsers.js';

export interface SearchInput {
  company: string;
  firstDegreeOnly?: boolean;
  limit?: number;
}

export interface Browser {
  info(): Promise<SessionInfo>;
  ensure(): Promise<SessionInfo>;
  searchPeople(input: SearchInput): Promise<RawPerson[]>;
  listConnections(company: string): Promise<RawPerson[]>;
  getProfile(slug: string): Promise<RawProfile>;
  checkRelationship(slugs: string[]): Promise<Array<{ slug: string; relationship: Relationship; degree: Degree }>>;
  sendInvite(slug: string, note?: string): Promise<InviteOutcome>;
  sendMessage(slug: string, text: string): Promise<MessageOutcome>;
}

export class PlaywrightBrowser implements Browser {
  constructor(private readonly session: SessionHandle, private readonly artifactsDir: string) {}

  info(): Promise<SessionInfo> {
    return ensureSession(this.session);
  }

  ensure(): Promise<SessionInfo> {
    return ensureSession(this.session);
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

  async searchPeople(input: SearchInput): Promise<RawPerson[]> {
    const html = await this.navigate(LINKEDIN.searchPeople(input.company, input.firstDegreeOnly ?? false), 'search');
    const people = parseSearchHtml(html);
    return input.limit === undefined ? people : people.slice(0, input.limit);
  }

  listConnections(company: string): Promise<RawPerson[]> {
    return this.searchPeople({ company, firstDegreeOnly: true });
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

  // sendInvite / sendMessage are added in Task 5.
  sendInvite(): Promise<InviteOutcome> { throw new Error('not implemented'); }
  sendMessage(): Promise<MessageOutcome> { throw new Error('not implemented'); }
}
