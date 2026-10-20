import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { launchSession, ensureSession } from '../src/browser/session.js';
import { LINKEDIN } from '../src/browser/linkedin.js';

function urlFor(kind: string, argument: string): string {
  if (kind === 'search') return LINKEDIN.searchPeople(argument, false, 1);
  if (kind === 'companies') return LINKEDIN.companyLookup(argument);
  if (kind === 'company') return LINKEDIN.companyPage(argument);
  if (kind === 'profile') return LINKEDIN.profile(argument);
  if (kind === 'jobs') {
    const [keywords, location] = argument.split('|');
    if (!keywords || !location) {
      throw new Error('jobs needs "keywords|location", for example "data engineer|Edmonton, Alberta"');
    }
    return LINKEDIN.jobsSearch(keywords, location);
  }
  throw new Error(`unknown kind "${kind}"; expected search, companies, company, profile, or jobs`);
}

async function main(): Promise<void> {
  const [, , kind, argument] = process.argv;
  if (!kind || !argument) {
    console.error('usage: tsx scripts/capture-fixture.ts <search|companies|company|profile|jobs> <companyId|name|slug|"keywords|location">');
    process.exitCode = 1;
    return;
  }
  const config = loadConfig();
  const handle = await launchSession(config.profileDir, true);
  try {
    await ensureSession(handle);
    await handle.page.goto(urlFor(kind, argument), { waitUntil: 'domcontentloaded' });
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
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
