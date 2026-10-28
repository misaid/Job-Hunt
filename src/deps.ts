import { loadConfig, type Config } from './config.js';
import { StateFile } from './store/state.js';
import { Store } from './store/repository.js';
import { launchSession, type SessionHandle } from './browser/session.js';
import { PlaywrightBrowser, type Browser } from './browser/adapter.js';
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
}

export interface BuiltDeps extends Deps {
  session: SessionHandle;
}

/** The shape tools hold on to: `activate` fills `browser` and `session` in place after a take-over. */
export type MutableDeps = Deps & { session?: SessionHandle };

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

const BROWSER_METHODS = [
  'info', 'ensure', 'searchPeople', 'resolveCompanyId', 'getProfile', 'checkRelationship',
  'searchJobs', 'sendInvite', 'sendMessage', 'readThread', 'readInboxList', 'getJobDescription', 'isReady',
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
  const store = new Store({ stateFile: new StateFile(config.statePath), now });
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
