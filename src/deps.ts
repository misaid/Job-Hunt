import { loadConfig, type Config } from './config.js';
import { openStateStore } from './store/migrate-to-sqlite.js';
import { Store } from './store/repository.js';
import type { SessionHandle } from './browser/session.js';
import type { Browser } from './browser/adapter.js';
import { runtime } from './runtime/runtime.js';
import { createMediaSink, type MediaSink } from './media/sink.js';

export interface Deps {
  store: Store;
  browser: Browser;
  media: MediaSink;
  config: Config;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
  /**
   * Runs a send (pacing check, delay, consume, browser call) as one unit, ahead of every other browser
   * action. Production wires this to the browser mutex; without it sends queue on a per-store chain.
   */
  serialize?: <T>(label: string, fn: () => Promise<T>) => Promise<T>;
}

/** The shape tools hold on to: `activate` fills `browser` and `session` in place when it becomes active. */
export type MutableDeps = Deps & { session?: SessionHandle };

const BROWSER_METHODS = [
  'info', 'ensure', 'searchPeople', 'resolveCompanyId', 'captureCompanyMedia', 'getProfile', 'checkRelationship',
  'searchJobs', 'sendInvite', 'sendMessage', 'clearDraft', 'setDraft', 'readThread', 'readThreadFull', 'readInboxList', 'closeOverlay', 'getJobDescription', 'isReady', 'getProfileContext',
] as const satisfies readonly (keyof Browser)[];

/** A browser whose every method rejects with MCP_STANDBY, so a leaked call can never reach LinkedIn. */
function standbyBrowser(): Browser {
  const stub: Record<string, unknown> = {};
  for (const name of BROWSER_METHODS) {
    stub[name] = async () => {
      throw runtime.standbyError();
    };
  }
  return stub as unknown as Browser;
}

/** Store and config only, no browser session. `browser` is a stub until `activate` replaces it. */
export function buildStandbyDeps(config: Config = loadConfig()): MutableDeps {
  const now = (): Date => new Date();
  // SQLite state; a legacy state.json is migrated into state.db on first open.
  const store = new Store({ stateFile: openStateStore(config, now), now });
  return {
    store,
    browser: standbyBrowser(),
    media: createMediaSink(store, config),
    config,
    now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    random: Math.random,
  };
}
