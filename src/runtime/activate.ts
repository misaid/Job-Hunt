import { AppError } from '../errors.js';
import { PlaywrightBrowser } from '../browser/adapter.js';
import { withBrowserMutex } from '../browser/guarded.js';
import { launchSession, type SessionHandle } from '../browser/session.js';
import type { MutableDeps } from '../deps.js';
import { acquireInstanceLock, type InstanceLock } from './instance-lock.js';
import { BrowserMutex } from './browser-mutex.js';
import { runtime } from './runtime.js';

export interface ActivateOptions {
  /** A lock the caller already acquired (startup). Otherwise activate acquires one. */
  lock?: InstanceLock;
  /** Injectable so tests never launch a real browser. */
  launch?: (profileDir: string, headless: boolean) => Promise<SessionHandle>;
}

/**
 * Turn a standby (or freshly built) deps object into an active one, in place: tools captured `deps`
 * at registration, so the browser and session are assigned onto the same object.
 */
export async function activate(deps: MutableDeps, opts: ActivateOptions = {}): Promise<void> {
  let lock = opts.lock;
  if (!lock) {
    const res = acquireInstanceLock(deps.config.dataDir, deps.now);
    if (res.status !== 'acquired') {
      throw new AppError(
        'MCP_RUNNING',
        res.status === 'held'
          ? `Another LinkedIn outreach MCP (pid ${res.holder.pid}) still holds the lock.`
          : 'Another LinkedIn outreach MCP is starting and holds the lock.',
        'Stay in standby; ask the owner, then call take_over again.',
      );
    }
    lock = res.lock;
  }
  let session: SessionHandle;
  try {
    session = await (opts.launch ?? launchSession)(deps.config.profileDir, true);
  } catch (err) {
    lock.release();
    throw err;
  }
  const mutex = new BrowserMutex({ onBusyChange: (busy) => runtime.setBusy(busy) });
  const raw = new PlaywrightBrowser(session, deps.config.artifactsDir, deps.now, deps.media);
  deps.browser = withBrowserMutex(raw, mutex);
  deps.session = session;
  runtime.setActive(lock);
}
