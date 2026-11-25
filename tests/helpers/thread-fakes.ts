import type { ThreadMessage } from '../../src/types.js';

/**
 * Give a fake browser a `readThreadFull` built on its `readThread`, so tests that only script `readThread` keep working
 * now that `check_replies` reads through `readThreadFull`. The lookup is live, so a test that replaces `readThread` later
 * is still honoured. The fake reached the top of the conversation and ignores the stop condition.
 */
export function withFullThreadRead<T extends { readThread: (slug: string, name: string) => Promise<ThreadMessage[]> }>(browser: T): T & {
  readThreadFull: (slug: string, name: string) => Promise<{ messages: ThreadMessage[]; reachedTop: boolean }>;
} {
  return Object.assign(browser, {
    readThreadFull: async (slug: string, name: string) => ({ messages: await browser.readThread(slug, name), reachedTop: true }),
  });
}
