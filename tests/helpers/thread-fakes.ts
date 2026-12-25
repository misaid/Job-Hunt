import type { StateDoc } from '../../src/store/state.js';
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

/** Put a stored conversation snapshot on a person, as a read of their thread would have left it. Writes no interaction. */
export function saveThread(
  store: { update<T>(fn: (doc: StateDoc) => T): T },
  personId: string,
  messages: ThreadMessage[],
  readAt: Date = new Date(),
): void {
  store.update((doc) => {
    const person = doc.people.find((p) => p.id === personId);
    if (!person) throw new Error(`No person with id ${personId}`);
    person.thread = { readAt: readAt.toISOString(), messages: messages.map((message) => ({ ...message })) };
  });
}
