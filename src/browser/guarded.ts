import type { Browser } from './adapter.js';
import type { BrowserMutex } from '../runtime/browser-mutex.js';

/** Every Browser method; `satisfies` fails the type check if a name is not a Browser key, and the Record below fails if one is missing. */
export const BROWSER_METHODS = [
  'info', 'ensure', 'searchPeople', 'resolveCompanyId', 'captureCompanyMedia', 'getProfile', 'checkRelationship',
  'searchJobs', 'sendInvite', 'sendMessage', 'clearDraft', 'setDraft', 'readThread', 'readThreadFull', 'readInboxList', 'closeOverlay', 'getJobDescription', 'isReady', 'getProfileContext',
] as const satisfies readonly (keyof Browser)[];

type Covered = (typeof BROWSER_METHODS)[number];
// Compile error here if the Browser interface gains a method that is not listed above.
type AssertAllCovered = Exclude<keyof Browser, Covered> extends never ? true : never;
const _allCovered: AssertAllCovered = true;
void _allCovered;

/** Routine priority is inherited from `runAsRoutine` (ambient); calls outside it are interactive. */
export function withBrowserMutex(browser: Browser, mutex: BrowserMutex): Browser {
  const wrapped: Record<string, unknown> = {};
  for (const name of BROWSER_METHODS) {
    wrapped[name] = (...args: unknown[]) =>
      mutex.run(name, () => (browser[name] as (...a: unknown[]) => Promise<unknown>).apply(browser, args));
  }
  return wrapped as unknown as Browser;
}
