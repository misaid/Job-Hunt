import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright';
import { loadConfig } from '../src/config.js';
import { LINKEDIN } from '../src/browser/linkedin.js';
import { ensureSession, hasSessionCookie, launchSession, waitForSignIn } from './lib/session.js';
import { errorText } from '../src/util.js';

const USAGE = 'usage: tsx scripts/capture-fixture.ts [--headed] <search|companies|company|profile|jobs> <companyId|name|slug|"keywords|location">';

/**
 * LinkedIn's job search takes a geoId, not a place name. A numeric location is used as the geoId as it is;
 * a place name goes through LinkedIn's own place lookup (the page is already on linkedin.com, so the fetch
 * carries the session) and takes the exact match, else the first hit.
 */
async function resolveGeoId(page: Page, location: string): Promise<string> {
  if (/^\d+$/.test(location)) return location;
  const hits = await page.evaluate(async (url) => {
    const response = await fetch(url);
    return (await response.json()) as Array<{ id?: unknown; displayName?: unknown }>;
  }, LINKEDIN.geoLookup(location));
  const wanted = location.trim().toLowerCase();
  const usable = hits.filter((hit): hit is { id: string; displayName: string } =>
    typeof hit.id === 'string' && typeof hit.displayName === 'string');
  const hit = usable.find((candidate) => candidate.displayName.toLowerCase() === wanted) ?? usable[0];
  if (!hit) throw new Error(`LinkedIn did not recognise the location "${location}"; try a fuller name or pass a numeric geoId`);
  return hit.id;
}

async function urlFor(kind: string, argument: string, page: Page): Promise<string> {
  if (kind === 'search') return LINKEDIN.searchPeople(argument, false, 1);
  if (kind === 'companies') return LINKEDIN.companyLookup(argument);
  if (kind === 'company') return LINKEDIN.companyPage(argument);
  if (kind === 'profile') return LINKEDIN.profile(argument);
  if (kind === 'jobs') {
    const [keywords, location] = argument.split('|');
    if (!keywords || !location) {
      throw new Error('jobs needs "keywords|location", for example "data engineer|Edmonton, Alberta, Canada" (a numeric geoId also works as the location)');
    }
    const geoId = await resolveGeoId(page, location.trim());
    return LINKEDIN.jobsSearch(keywords.trim(), geoId, 7);
  }
  throw new Error(`unknown kind "${kind}"; expected search, companies, company, profile, or jobs`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const headed = args.includes('--headed');
  const [kind, argument] = args.filter((arg) => arg !== '--headed');
  if (!kind || !argument) {
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }
  const config = loadConfig();
  const handle = await launchSession(config.profileDir, !headed);
  try {
    if (headed) {
      console.error('Sign in to LinkedIn in the window if it asks. This continues once the session is stored.');
      const cookies = await handle.context.cookies(LINKEDIN.base);
      if (!hasSessionCookie(cookies.map(({ name, value }) => ({ name, value })))) {
        await waitForSignIn(handle, config.loginTimeoutMs);
        console.error('Session stored.');
      }
    }
    await ensureSession(handle);
    await handle.page.goto(await urlFor(kind, argument, handle.page), { waitUntil: 'domcontentloaded' });
    await handle.page.waitForTimeout(4000);
    const out = path.join('tests', 'fixtures', 'raw', `${kind}-captured.html`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, await handle.page.content());
    console.log(`Saved ${out} (tests/fixtures/raw/ is gitignored because it holds real profile data).`);
    console.log(`Sanitize a copy by hand, then commit it as tests/fixtures/${kind}.html instead.`);
  } finally {
    await handle.close();
  }
}

main().catch((err) => {
  console.error(errorText(err));
  process.exitCode = 1;
});
