const UNAVAILABLE = 'Could not read extension status.';

function put(id, value) {
  const node = document.getElementById(id);
  if (node !== null) node.textContent = value;
}

function labelForOverall(status) {
  if (status.nativeBridge === 'reconnecting') return { text: 'Reconnecting…', state: 'warn', detail: 'Bridge is retrying the connection' };
  const ready = status.nativeBridge === 'connected'
    && status.ownedTab === 'open'
    && status.debugger === 'attached'
    && status.tabGroup === 'jobhunt';
  return ready
    ? { text: 'Ready', state: 'ok', detail: 'One owned LinkedIn tab' }
    : { text: 'Needs attention', state: 'error', detail: 'Check the row below' };
}

export function renderStatus(response, forcedError = undefined) {
  const status = response?.ok === true ? response.status : null;
  if (status === null) {
    const error = forcedError ?? response?.error?.message ?? UNAVAILABLE;
    put('overall', 'Unavailable');
    put('status-detail', 'Background did not answer');
    for (const id of ['native-bridge', 'owned-tab', 'debugger', 'tab-group']) put(id, '—');
    put('last-error', error);
    put('extension-id', '—');
    put('version', '—');
    document.getElementById('overall')?.setAttribute('data-state', 'error');
    return;
  }

  const overall = labelForOverall(status);
  put('overall', overall.text);
  put('status-detail', overall.detail);
  document.getElementById('overall')?.setAttribute('data-state', overall.state);

  put('native-bridge', status.nativeBridge === 'connected' ? 'Connected'
    : status.nativeBridge === 'reconnecting' ? 'Reconnecting…' : 'Connecting…');
  put('owned-tab', status.ownedTab === 'open' ? `Open · ${status.ownedTabId ?? ''}`.trim() : 'Not open');
  put('debugger', status.debugger === 'attached' ? 'Attached' : 'Detached');
  put('tab-group', status.tabGroup === 'jobhunt' ? 'jobhunt' : 'Missing');
  put('last-error', status.lastError === null || status.lastError === undefined || status.lastError === '' ? 'None' : String(status.lastError));
  put('extension-id', String(status.extensionId ?? '—'));
  put('version', status.version ? `v${status.version}` : '—');
}

export async function refreshStatus() {
  try {
    const response = await chrome.runtime.sendMessage({ type: 'jobhunt:status' });
    renderStatus(response);
  } catch {
    renderStatus(null, UNAVAILABLE);
  }
}

if (document.getElementById('overall') !== null) void refreshStatus();
