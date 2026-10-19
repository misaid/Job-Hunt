import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { launchSession, ensureSession } from '../src/browser/session.js';
import { LINKEDIN } from '../src/browser/linkedin.js';

async function main(): Promise<void> {
  const [, , kind, argument] = process.argv;
  if (!kind || !argument) {
    console.error('usage: tsx scripts/capture-fixture.ts <search|profile> <company|slug>');
    process.exitCode = 1;
    return;
  }
  const config = loadConfig();
  const handle = await launchSession(config.profileDir, true);
  try {
    await ensureSession(handle);
    const url = kind === 'search' ? LINKEDIN.searchPeople(argument, false) : LINKEDIN.profile(argument);
    await handle.page.goto(url, { waitUntil: 'domcontentloaded' });
    await handle.page.waitForTimeout(4000);
    const out = path.join('tests', 'fixtures', `${kind}-captured.html`);
    fs.writeFileSync(out, await handle.page.content());
    console.log(`Saved ${out}. Review it and remove any names, photos, or identifiers you do not want committed.`);
  } finally {
    await handle.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
