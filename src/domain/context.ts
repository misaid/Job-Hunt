import { DAY_MS } from '../config.js';
import type { Deps } from '../deps.js';
import type { Person } from '../types.js';

/** True when context was never refreshed, is older than `maxAgeMs`, or carries an unusable or future timestamp. */
export function isContextStale(person: Person, now: Date, maxAgeMs: number = 7 * DAY_MS): boolean {
  if (person.contextRefreshedAt === undefined) return true;
  const refreshed = Date.parse(person.contextRefreshedAt);
  if (Number.isNaN(refreshed) || refreshed > now.getTime()) return true;
  return now.getTime() - refreshed > maxAgeMs;
}

/**
 * Re-read a person's current role and recent posts when stale (or forced). Never throws on a read
 * failure: the stored context stays as it was and the unchanged person comes back.
 */
export async function refreshPersonContext(deps: Deps, personId: string, opts: { force?: boolean } = {}): Promise<Person> {
  const person = deps.store.getPerson(personId);
  if (opts.force !== true && !isContextStale(person, deps.now())) return person;
  try {
    const ctx = await deps.browser.getProfileContext(person.profileSlug, { postLimit: 5 });
    return deps.store.setPersonContext(personId, ctx);
  } catch {
    return deps.store.getPerson(personId);
  }
}
