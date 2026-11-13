import { loadConfig } from './config.js';
import { launchSession, hasSessionCookie } from './browser/session.js';
import { LINKEDIN } from './browser/linkedin.js';
import { ensureNoMcp } from './runtime/script-guard.js';

const POLL_MS = 2_000;

async function main(): Promise<void> {
  const config = loadConfig();
  ensureNoMcp(config);
  console.error(`Opening Chromium with profile ${config.profileDir}`);
  console.error('Sign in to LinkedIn in the window. This command exits automatically once the session is stored.');
  const handle = await launchSession(config.profileDir, false);
  const deadline = Date.now() + config.loginTimeoutMs;
  try {
    await handle.page.goto(LINKEDIN.login, { waitUntil: 'domcontentloaded' });
    while (Date.now() < deadline) {
      const cookies = await handle.context.cookies(LINKEDIN.base);
      if (hasSessionCookie(cookies.map(({ name, value }) => ({ name, value })))) {
        console.log('Session stored. You can close the browser window and start the MCP server.');
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    throw new Error('Timed out waiting for a LinkedIn login. Run `jobhunt login` again and complete the sign-in (the service must be stopped first).');
  } finally {
    await handle.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
