const UNAVAILABLE = 'Could not read extension status.';
const POLL_MS = 2_000;
const POLL_SECONDS = POLL_MS / 1_000;

let pollTimer = null;
let inFlight = null;
let visibilityHandler = null;

function put(id, value) {
  const node = document.getElementById(id);
  if (node !== null) node.textContent = value;
}

function setState(state) {
  document.getElementById('overall')?.setAttribute('data-state', state);
}

function labelForOverall(status) {
  if (status.nativeBridge === 'reconnecting') return { text: 'Reconnecting…', state: 'warn', detail: 'Bridge is retrying the connection' };
  // A live native port plus an attached owned tab is enough to act; CDP is verified on the first MCP call.
  const ready = (status.nativeBridge === 'connected' || status.nativeBridge === 'connecting')
    && status.ownedTab === 'open'
    && status.debugger === 'attached'
    && status.tabGroup === 'jobhunt';
  return ready
    ? { text: 'Ready', state: 'ok', detail: 'One owned LinkedIn tab' }
    : { text: 'Needs attention', state: 'error', detail: 'Check the row below' };
}

function isStaleContext(error) {
  return /extension context invalidated/i.test(error);
}

function renderFailure(error) {
  const stale = isStaleContext(error);
  if (stale) stopPolling();
  put('overall', stale ? 'Reload popup' : 'Retrying…');
  put('status-detail', stale
    ? 'Close and reopen this popup after reloading the extension'
    : `Background did not answer; checking again in ${POLL_SECONDS}s`);
  for (const id of ['native-bridge', 'owned-tab', 'debugger', 'tab-group']) put(id, '—');
  put('last-error', stale ? 'Extension context invalidated.' : UNAVAILABLE);
  put('last-updated', 'Last check failed');
  put('version', '—');
  setState(stale ? 'error' : 'warn');
}

export function renderStatus(response, forcedError = undefined) {
  const status = response?.ok === true ? response.status : null;
  if (status === null) {
    renderFailure(forcedError ?? response?.error?.message ?? UNAVAILABLE);
    return;
  }

  const overall = labelForOverall(status);
  put('overall', overall.text);
  put('status-detail', overall.detail);
  setState(overall.state);

  put('native-bridge', status.nativeBridge === 'connected' ? 'Connected'
    : status.nativeBridge === 'reconnecting' ? 'Reconnecting…' : 'Connecting…');
  put('owned-tab', status.ownedTab === 'open' ? `Open · ${status.ownedTabId ?? ''}`.trim() : 'Not open');
  put('debugger', status.debugger === 'attached' ? 'Attached' : 'Detached');
  put('tab-group', status.tabGroup === 'jobhunt' ? 'jobhunt' : 'Missing');
  put('last-error', status.lastError === null || status.lastError === undefined || status.lastError === '' ? 'None' : String(status.lastError));
  put('last-updated', 'Updated just now');
  put('version', status.version ? `v${status.version}` : '—');
}

export function refreshStatus() {
  if (inFlight !== null) return inFlight;
  inFlight = (async () => {
    try {
      const response = await chrome.runtime.sendMessage({ type: 'jobhunt:status' });
      renderStatus(response);
    } catch (err) {
      // Only a stale extension context is terminal; other misses are retried.
      renderStatus(null, err instanceof Error ? err.message : String(err));
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

export function startPolling(intervalMs = POLL_MS) {
  stopPolling();
  pollTimer = setInterval(() => { void refreshStatus(); }, intervalMs);
}

export function stopPolling() {
  if (pollTimer !== null) clearInterval(pollTimer);
  pollTimer = null;
  if (visibilityHandler !== null) document.removeEventListener('visibilitychange', visibilityHandler);
  visibilityHandler = null;
}

if (document.getElementById('overall') !== null) {
  void refreshStatus();
  startPolling();
  visibilityHandler = () => {
    if (document.visibilityState === 'visible') void refreshStatus();
  };
  document.addEventListener('visibilitychange', visibilityHandler);
}
