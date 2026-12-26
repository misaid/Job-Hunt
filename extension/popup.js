const UNAVAILABLE = 'Could not read extension status.';
const POLL_MS = 2_000;
const POLL_SECONDS = POLL_MS / 1_000;
const GOAL_KEYS = ['applied', 'invites', 'messages'];
const RING_CIRCUMFERENCE = 2 * Math.PI * 17;

let pollTimer = null;
let inFlight = null;
let visibilityHandler = null;

function put(id, value) {
  const node = document.getElementById(id);
  if (node !== null) node.textContent = value;
}

function setState(state) {
  document.getElementById('overall')?.setAttribute('data-state', state);
  document.getElementById('status-detail')?.setAttribute('data-state', state);
}

function setDetailsOpen(open) {
  const details = document.getElementById('details');
  if (details === null) return;
  details.setAttribute('data-open', String(open));
  document.getElementById('details-toggle')?.setAttribute('aria-expanded', String(open));
}

function markRow(id, ok) {
  document.getElementById(id)?.closest('.row')?.setAttribute('data-ok', ok === null ? 'unknown' : String(ok));
}

function goalState(value, goal) {
  if (goal > 0 && value >= goal) return 'done';
  return value > 0 ? 'progress' : 'idle';
}

function count(value) {
  return Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
}

function setRingText(ring, selector, text) {
  const node = ring.querySelector(selector);
  if (node !== null) node.textContent = text;
}

function emptyRingArc(ring) {
  const arc = ring.querySelector('.ring-arc');
  if (arc !== null && 'style' in arc) {
    // Keep the markup's empty state so the next value fills forward, not backward.
    arc.style.strokeDasharray = String(RING_CIRCUMFERENCE);
    arc.style.strokeDashoffset = String(RING_CIRCUMFERENCE);
  }
}

function renderRing(key, entry) {
  const ring = document.querySelector(`[data-ring="${key}"]`);
  if (ring === null) return;

  const value = count(entry?.value);
  const goal = count(entry?.goal);
  if (value === null || goal === null) {
    ring.setAttribute('data-goal', 'idle');
    ring.removeAttribute('hidden');
    setRingText(ring, '.ring-value', '— / —');
    setRingText(ring, '.ring-note', '');
    ring.querySelector('.ring-check')?.setAttribute('aria-hidden', 'true');
    emptyRingArc(ring);
    return;
  }

  // A goal of 0 is intentionally hidden, matching the dashboard rather than showing a ring that can never fill.
  if (goal === 0) {
    ring.setAttribute('hidden', '');
    ring.setAttribute('data-goal', 'idle');
    setRingText(ring, '.ring-value', `${value} / 0`);
    setRingText(ring, '.ring-note', '');
    ring.querySelector('.ring-check')?.setAttribute('aria-hidden', 'true');
    emptyRingArc(ring);
    return;
  }
  ring.removeAttribute('hidden');

  const state = goalState(value, goal);
  const fraction = Math.min(1, value / goal);
  ring.setAttribute('data-goal', state);
  setRingText(ring, '.ring-value', `${value} / ${goal}`);
  setRingText(ring, '.ring-note', state === 'done' ? 'goal met' : '');
  ring.querySelector('.ring-check')?.setAttribute('aria-hidden', state === 'done' ? 'false' : 'true');
  const arc = ring.querySelector('.ring-arc');
  if (arc !== null && 'style' in arc) {
    arc.style.strokeDasharray = String(RING_CIRCUMFERENCE);
    arc.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - fraction));
  }
}

function setAttentionRow(key, visible) {
  document.querySelector(`[data-row="${key}"]`)?.toggleAttribute('hidden', !visible);
}

function renderSummary(summary) {
  const goals = summary?.goals;
  document.body.setAttribute('data-summary', goals === undefined || goals === null ? 'none' : 'ready');
  for (const key of GOAL_KEYS) renderRing(key, goals?.[key]);

  const needs = count(summary?.needsAttention);
  put('needs-attention', needs === null ? '—' : `${needs} approval${needs === 1 ? '' : 's'}`);

  const replies = count(summary?.repliesWaiting);
  put('replies-waiting', replies === null ? '—' : String(replies));

  const waiting = count(summary?.browserQueue?.waiting);
  const holding = summary?.browserQueue?.holding;
  put('browser-queue', typeof holding === 'string' && holding.length > 0 && waiting !== null
    ? `${holding} · ${waiting} waiting`
    : waiting !== null && waiting > 0 ? `${waiting} waiting` : waiting === 0 ? 'Idle' : '—');

  const showNeeds = needs !== null && needs > 0;
  const showReplies = replies !== null && replies > 0;
  const showQueue = (waiting !== null && waiting > 0) || (typeof holding === 'string' && holding.length > 0);
  setAttentionRow('needs-attention', showNeeds);
  setAttentionRow('replies-waiting', showReplies);
  setAttentionRow('browser-queue', showQueue);
}

function labelForOverall(status) {
  if (status.nativeBridge === 'reconnecting') return { text: 'Reconnecting…', state: 'warn', detail: 'Bridge is retrying the connection' };
  if (status.nativeBridge === 'connecting') return { text: 'Connecting…', state: 'warn', detail: 'Waiting for the native bridge' };
  // A live native port plus an attached owned tab is enough to act; CDP is verified on the first MCP call.
  const ready = status.nativeBridge === 'connected'
    && status.ownedTab === 'open'
    && status.debugger === 'attached'
    && status.tabGroup === 'jobhunt';
  return ready
    ? { text: 'Ready', state: 'ok', detail: '' }
    : { text: 'Needs attention', state: 'error', detail: 'Open Debug to see which check failed' };
}

function isStaleContext(error) {
  return /extension context invalidated/i.test(error);
}

function renderUnavailable({ title, detail, error, state }) {
  put('overall', title);
  put('status-detail', detail);
  for (const id of ['native-bridge', 'owned-tab', 'debugger', 'tab-group']) put(id, '—');
  put('last-error', error);
  put('last-updated', 'Last check failed');
  put('version', '—');
  put('details-summary', 'Status unavailable');
  for (const id of ['native-bridge', 'owned-tab', 'debugger', 'tab-group']) markRow(id, null);
  document.getElementById('details')?.setAttribute('data-error', 'true');
  renderSummary(null);
  setState(state);
}

function renderFailure(error) {
  const stale = isStaleContext(error);
  if (stale) stopPolling();
  renderUnavailable({
    title: stale ? 'Reload popup' : 'Retrying…',
    detail: stale
      ? 'Close and reopen this popup after reloading the extension'
      : `Background did not answer; checking again in ${POLL_SECONDS}s`,
    error: stale ? 'Extension context invalidated.' : UNAVAILABLE,
    state: stale ? 'error' : 'warn',
  });
}

function renderStaleBackground() {
  // Chrome resolves sendMessage with null when no listener answers, which is
  // what a service worker still running pre-status code does after an unpacked
  // extension edit. Retrying forever hides the one action that fixes it.
  stopPolling();
  renderUnavailable({
    title: 'Reload extension',
    detail: 'Reload the bridge at chrome://extensions, then reopen this popup',
    error: 'Background has no status listener',
    state: 'error',
  });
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
  const hasError = !(status.lastError === null || status.lastError === undefined || status.lastError === '');
  put('last-error', hasError ? String(status.lastError) : 'None');
  document.getElementById('details')?.setAttribute('data-error', String(hasError));
  put('last-updated', 'Updated just now');
  put('version', status.version ? `v${status.version}` : '—');

  const checks = {
    'native-bridge': status.nativeBridge === 'connected',
    'owned-tab': status.ownedTab === 'open',
    'debugger': status.debugger === 'attached',
    'tab-group': status.tabGroup === 'jobhunt',
  };
  for (const [id, ok] of Object.entries(checks)) markRow(id, ok);
  // A bridge that is still dialing is a wait, not a fault.
  if (status.nativeBridge !== 'connected') markRow('native-bridge', 'warn');
  const passing = Object.values(checks).filter(Boolean).length;
  put('details-summary', passing === 4 ? 'All 4 checks passing' : `${4 - passing} of 4 need attention`);

  renderSummary(status.summary);
}

async function activeTabId() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs?.[0]?.id;
}

function renderPage(panel) {
  const card = document.getElementById('page-card');
  if (card === null) return;
  if (!panel) {
    card.setAttribute('data-state', 'idle');
    put('page-main', 'No application form on this tab');
    put('page-sub', 'Open a job application to fill it.');
    return;
  }
  card.setAttribute('data-state', panel.blocked ? 'warn' : 'ok');
  put('page-main', `${panel.ats} · ${panel.stage}`);
  put('page-sub', panel.blocked ? 'You take over on this step.' : `${panel.fields} fields, ${panel.mapped} mapped${panel.minimized ? ' · panel minimized, click its pill to restore' : ''}`);
}

async function refreshPage() {
  try {
    const tabId = await activeTabId();
    if (tabId === undefined) { renderPage(null); return; }
    const reply = await chrome.tabs.sendMessage(tabId, { type: 'jobhunt:panel-state' });
    renderPage(reply?.ok === true ? reply.panel : null);
  } catch {
    renderPage(null);
  }
}

export function refreshStatus() {
  if (inFlight !== null) return inFlight;
  inFlight = (async () => {
    try {
      if (typeof chrome.tabs?.query === 'function') void refreshPage();
      const response = await chrome.runtime.sendMessage({ type: 'jobhunt:status' });
      if (response === null || response === undefined) {
        renderStaleBackground();
        return;
      }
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
  document.getElementById('details-toggle')?.addEventListener('click', () => {
    setDetailsOpen(document.getElementById('details')?.getAttribute('data-open') !== 'true');
  });
  void refreshStatus();
  startPolling();
  visibilityHandler = () => {
    if (document.visibilityState === 'visible') void refreshStatus();
  };
  document.addEventListener('visibilitychange', visibilityHandler);
}
