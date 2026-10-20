import { loadConfig, type Config } from './config.js';
import { StateFile } from './store/state.js';
import { Store } from './store/repository.js';
import { launchSession, type SessionHandle } from './browser/session.js';
import { PlaywrightBrowser, type Browser } from './browser/adapter.js';
import { createMediaSink, type MediaSink } from './media/sink.js';

export interface Deps {
  store: Store;
  browser: Browser;
  media: MediaSink;
  config: Config;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
}

export interface BuiltDeps extends Deps {
  session: SessionHandle;
}

export async function buildDeps(config: Config = loadConfig()): Promise<BuiltDeps> {
  const session = await launchSession(config.profileDir, true);
  const now = (): Date => new Date();
  const store = new Store({ stateFile: new StateFile(config.statePath), now });
  return {
    store,
    browser: new PlaywrightBrowser(session, config.artifactsDir, now, createMediaSink(store, config)),
    media: createMediaSink(store, config),
    config,
    now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    random: Math.random,
    session,
  };
}

export async function closeDeps(deps: BuiltDeps): Promise<void> {
  await deps.session.close();
}
