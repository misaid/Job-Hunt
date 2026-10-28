import { loadConfig } from '../src/config.js';
import { buildStandbyDeps } from '../src/deps.js';
import { launchSession } from '../src/browser/session.js';
import { PlaywrightBrowser } from '../src/browser/adapter.js';
import { ensureNoMcp } from '../src/runtime/script-guard.js';
import { rankPerson } from '../src/domain/ranking.js';

async function main(): Promise<void> {
  if (process.env.LINKEDIN_SMOKE !== '1') {
    console.error('Refusing to touch LinkedIn without LINKEDIN_SMOKE=1. This script is read-only.');
    process.exitCode = 1;
    return;
  }
  const flagIndex = process.argv.indexOf('--company');
  const company = flagIndex === -1 ? undefined : process.argv[flagIndex + 1];
  if (!company || company.startsWith('--')) {
    console.error('usage: LINKEDIN_SMOKE=1 npm run smoke -- --company "Acme"');
    process.exitCode = 1;
    return;
  }
  const config = loadConfig();
  ensureNoMcp(config);
  const deps = buildStandbyDeps(config);
  const session = await launchSession(config.profileDir, true);
  deps.browser = new PlaywrightBrowser(session, config.artifactsDir, deps.now, deps.media);
  try {
    await deps.browser.ensure();
    const companyId = await deps.browser.resolveCompanyId({ company });
    const people = await deps.browser.searchPeople({ companyId, limit: 5 });
    console.log(`${people.length} people found at ${company}:`);
    for (const person of people) {
      const score = rankPerson({ headline: person.headline, roleTitle: 'Engineer', degree: person.degree });
      console.log(`- ${person.name} | ${person.headline} | degree ${person.degree ?? '?'} | score ${score.total}`);
    }
    console.log('Read-only smoke run complete. Nothing was sent.');
  } finally {
    await session.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
