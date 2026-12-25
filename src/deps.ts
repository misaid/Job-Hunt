import { loadConfig, type Config } from './config.js';
import { SqliteStateStore } from './store/sqlite-state.js';
import { Store } from './store/repository.js';
import type { Browser } from './browser/contract.js';
import { BROWSER_METHODS } from './browser/guarded.js';
import { runtime } from './runtime/runtime.js';
import { createMediaSink, type MediaSink } from './media/sink.js';
import { sleep } from './util.js';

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
export function buildStandbyDeps(config: Config = loadConfig()): Deps {
  const now = (): Date => new Date();
  const store = new Store({ stateFile: new SqliteStateStore(config.dbPath, now), now });
  return {
    store,
    browser: standbyBrowser(),
    media: createMediaSink(store, config),
    config,
    now,
    sleep,
    random: Math.random,
  };
}
