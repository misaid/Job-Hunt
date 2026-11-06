import { DAY_MS } from '../config.js';
import type { Deps } from '../deps.js';
import type { Person } from '../types.js';
import { AppError } from '../errors.js';

/** True when context was never refreshed, is older than `maxAgeMs`, or carries an unusable or future timestamp. */
export function isContextStale(person: Person, now: Date, maxAgeMs: number = 7 * DAY_MS): boolean {
  if (person.contextRefreshedAt === undefined) return true;
  const refreshed = Date.parse(person.contextRefreshedAt);
  if (Number.isNaN(refreshed) || refreshed > now.getTime()) return true;
  return now.getTime() - refreshed > maxAgeMs;
}

/** After any attempt, 'auto' refreshes leave LinkedIn alone this long: each attempt is two visible page loads. */
export const CONTEXT_ATTEMPT_THROTTLE_MS = 6 * 60 * 60 * 1000;

function attemptedRecently(person: Person, now: Date): boolean {
  if (person.contextAttemptedAt === undefined) return false;
  const at = Date.parse(person.contextAttemptedAt);
  if (Number.isNaN(at) || at > now.getTime()) return false;
  return now.getTime() - at < CONTEXT_ATTEMPT_THROTTLE_MS;
}

/**
 * Re-read a person's current role and recent posts when stale (or forced). Never throws on a read
 * failure: the stored context stays as it was and the unchanged person comes back. Every attempt is
 * recorded in contextAttemptedAt, and an unforced refresh skips the browser for 6 hours after one, so a
 * failing or empty profile is not re-visited on every packet, prompt and scheduled draft.
 */
export async function refreshPersonContext(deps: Deps, personId: string, opts: { force?: boolean } = {}): Promise<Person> {
  const person = deps.store.getPerson(personId);
  const now = deps.now();
  if (opts.force !== true && (!isContextStale(person, now) || attemptedRecently(person, now))) return person;
  try {
    const ctx = await deps.browser.getProfileContext(person.profileSlug, { postLimit: 5 });
    deps.store.markContextAttempt(personId, now);
    return deps.store.setPersonContext(personId, ctx);
  } catch (err) {
    // These never reached LinkedIn (standby MCP, browser held by another job, shutting down), so there is no attempt to throttle.
    const notReached = err instanceof AppError && (err.code === 'MCP_STANDBY' || err.code === 'BROWSER_BUSY' || err.code === 'SHUTTING_DOWN');
    if (!notReached) deps.store.markContextAttempt(personId, now);
    return deps.store.getPerson(personId);
  }
}
