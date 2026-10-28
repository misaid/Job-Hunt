import { AppError } from '../errors.js';
import type { InstanceLock, LockHolder } from './instance-lock.js';

const ALWAYS_ALLOWED = new Set(['mcp_status', 'take_over']);

export const STANDBY_REMEDY = 'Ask the owner, then call take_over.';

interface State {
  mode: 'active' | 'standby';
  holder: LockHolder | null;
  lock: InstanceLock | null;
  dashboardUrl: string | null;
}

let state: State = { mode: 'active', holder: null, lock: null, dashboardUrl: null };

function describe(h: LockHolder): string {
  return `pid ${h.pid}, started ${h.startedAt || 'at an unknown time'}, last active ${h.lastActivityAt || 'at an unknown time'}`;
}

export const runtime = {
  mode(): 'active' | 'standby' {
    return state.mode;
  },
  holder(): LockHolder | null {
    return state.holder;
  },
  dashboardUrl(): string | null {
    return state.mode === 'standby' ? (state.holder?.dashboardUrl ?? null) : state.dashboardUrl;
  },
  standbyError(): AppError {
    const h = state.holder;
    const who = h ? `another LinkedIn outreach MCP owns the browser (${describe(h)})` : 'another LinkedIn outreach MCP owns the browser';
    return new AppError('MCP_STANDBY', `This MCP is on standby: ${who}.`, STANDBY_REMEDY, h ? { pid: h.pid } : {});
  },
  guard(toolName: string): void {
    if (state.mode === 'active') {
      runtime.touch();
      return;
    }
    if (ALWAYS_ALLOWED.has(toolName)) return;
    throw runtime.standbyError();
  },
  touch(): void {
    state.lock?.touch();
  },
  setStandby(holder: LockHolder): void {
    state = { mode: 'standby', holder, lock: null, dashboardUrl: null };
  },
  setActive(lock: InstanceLock): void {
    state = { mode: 'active', holder: null, lock, dashboardUrl: state.dashboardUrl };
  },
  setDashboardUrl(url: string | null): void {
    state.dashboardUrl = url;
    state.lock?.setDashboardUrl(url);
  },
  setBusy(busy: boolean): void {
    state.lock?.setBusy(busy);
  },
  /** Release the instance lock if this process holds one. Safe in standby (nothing to release). */
  releaseLock(): void {
    state.lock?.release();
    state.lock = null;
  },
};

export function resetRuntimeForTests(): void {
  state = { mode: 'active', holder: null, lock: null, dashboardUrl: null };
}
