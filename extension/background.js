export const ownedTabGroup = 'jobhunt';

const LINKEDIN = 'https://www.linkedin.com/feed/';
const TAB_KEY = 'jobhunt.ownedTabId';
const NATIVE_HOST = 'com.jobhunt.bridge';
const MAX_PARTIALS = 64;
const PARTIAL_TTL_MS = 60_000;

let tabId = null;
let port = null;
let initializing = null;
let ensuring = null;
let portAttempts = 0;
let nativeBridge = 'connecting';
let debuggerAttached = false;
let attachError = null;
let lastError = null;
let summary = null;
const partials = new Map();

function errorText(err) {
  const message = err instanceof Error ? err.message : String(err);
  return message.length > 160 ? `${message.slice(0, 157)}…` : message;
}

const SUMMARY_GOALS = ['applied', 'invites', 'messages'];

function summaryCount(value) {
  return Number.isInteger(value) && value >= 0 && value <= 1_000_000 ? value : null;
}

/** Only the popup's five fields survive; nothing else in a dashboard payload can reach the extension. */
function sanitizeSummary(value) {
  if (value === null || typeof value !== 'object') return null;
  const goals = {};
  for (const key of SUMMARY_GOALS) {
    const entry = value.goals?.[key];
    const current = summaryCount(entry?.value);
    const goal = summaryCount(entry?.goal);
    if (current === null || goal === null) return null;
    goals[key] = { value: current, goal };
  }
  const needsAttention = summaryCount(value.needsAttention);
  const repliesWaiting = summaryCount(value.repliesWaiting);
  const waiting = summaryCount(value.browserQueue?.waiting);
  const holding = typeof value.browserQueue?.holding === 'string' ? value.browserQueue.holding.trim().slice(0, 80) : null;
  if (needsAttention === null || repliesWaiting === null || waiting === null) return null;
  return { goals, needsAttention, repliesWaiting, browserQueue: { holding, waiting } };
}

async function initialize() {
  if (initializing === null) {
    initializing = (async () => {
      const stored = await chrome.storage.session.get(TAB_KEY);
      tabId = typeof stored[TAB_KEY] === 'number' ? stored[TAB_KEY] : null;
    })();
  }
  return initializing;
}

async function persistTab() {
  if (tabId === null) await chrome.storage.session.remove(TAB_KEY);
  else await chrome.storage.session.set({ [TAB_KEY]: tabId });
}

async function groupId(windowId) {
  const groups = await chrome.tabGroups.query({ windowId });
  return groups.find((group) => group.title === ownedTabGroup)?.id;
}

async function openOwnedTab() {
  const created = await chrome.tabs.create({ url: LINKEDIN, active: false });
  tabId = created.id;
  await persistTab();
  const existing = await groupId(created.windowId);
  if (existing !== undefined) {
    await chrome.tabs.group({ tabIds: [tabId], groupId: existing });
    return;
  }
  const newGroupId = await chrome.tabs.group({ tabIds: [tabId] });
  await chrome.tabGroups.update(newGroupId, { title: ownedTabGroup, color: 'grey' });
}

async function attach() {
  if (tabId === null) return;
  const target = { tabId };
  try {
    await chrome.debugger.attach(target, '1.3');
    debuggerAttached = true;
    attachError = null;
    return;
  } catch (err) {
    // Only the benign "already attached" race is recoverable, and only after a command proves the link works.
    if (!/already attached/i.test(err instanceof Error ? err.message : String(err))) {
      debuggerAttached = false;
      attachError = errorText(err);
      return;
    }
  }
  try {
    await chrome.debugger.sendCommand(target, 'Runtime.evaluate', { expression: '1' });
    debuggerAttached = true;
    attachError = null;
  } catch (err) {
    debuggerAttached = false;
    attachError = errorText(err);
  }
}

async function ensureTab() {
  await initialize();
  if (ensuring === null) {
    ensuring = (async () => {
      if (tabId !== null) {
        try {
          await chrome.tabs.get(tabId);
          await attach();
          return;
        } catch {
          tabId = null;
          debuggerAttached = false;
          await persistTab();
        }
      }
      await openOwnedTab();
      await attach();
    })().finally(() => { ensuring = null; });
  }
  return ensuring;
}

function manifestVersion() {
  try {
    return chrome.runtime.getManifest?.().version ?? '';
  } catch {
    return '';
  }
}

async function statusSnapshot() {
  try {
    await initialize();
    let ownedTab = 'missing';
    let ownedTabId = null;
    let tabGroup = 'missing';
    if (tabId !== null) {
      try {
        const tab = await chrome.tabs.get(tabId);
        ownedTab = 'open';
        ownedTabId = tabId;
        if ((await groupId(tab.windowId)) !== undefined) tabGroup = ownedTabGroup;
      } catch {
        tabId = null;
        debuggerAttached = false;
        await persistTab();
      }
    }
    return {
      nativeBridge,
      ownedTab,
      ownedTabId,
      debugger: ownedTab === 'open' && debuggerAttached ? 'attached' : 'detached',
      tabGroup,
      lastError: lastError ?? attachError,
      version: manifestVersion(),
      summary,
    };
  } catch (err) {
    // A status read must stay useful even when storage/tab APIs fail; otherwise
    // every popup poll gets `ok: false` and looks permanently unavailable.
    return {
      nativeBridge,
      ownedTab: 'missing',
      ownedTabId: null,
      debugger: 'detached',
      tabGroup: 'missing',
      lastError: errorText(err),
      version: manifestVersion(),
      summary,
    };
  }
}

function response(source, id, body) {
  // A stale port that has since been replaced must not receive another port's reply.
  if (port === source) source.postMessage({ id, ...body });
}

function collect(msg) {
  const chunk = msg?.__jobhuntChunk;
  if (chunk === undefined) return msg;
  const id = typeof chunk?.id === 'string' ? chunk.id : undefined;
  if (
    id === undefined || !Number.isInteger(chunk.seq) || !Number.isInteger(chunk.total)
    || chunk.seq < 0 || chunk.total <= 0 || chunk.seq >= chunk.total || typeof chunk.data !== 'string'
  ) {
    // A malformed piece must not poison a valid partial already stored under the same id.
    if (id !== undefined) partials.delete(id);
    return undefined;
  }
  const now = Date.now();
  for (const [key, value] of partials) {
    if (now - value.at > PARTIAL_TTL_MS) partials.delete(key);
  }
  let entry = partials.get(id);
  if (entry === undefined) {
    // Unfinished chunk streams are rare; evict the oldest rather than let a bad host grow forever.
    if (partials.size >= MAX_PARTIALS) {
      const oldest = partials.keys().next().value;
      if (oldest !== undefined) partials.delete(oldest);
    }
    entry = { parts: new Map(), total: chunk.total, at: now };
    partials.set(id, entry);
  }
  if (entry.total !== chunk.total) {
    partials.delete(id);
    return undefined;
  }
  entry.parts.set(chunk.seq, chunk.data);
  if (entry.parts.size < entry.total) return undefined;
  partials.delete(chunk.id);
  try {
    const pieces = Array.from({ length: entry.total }, (_, i) => {
      const binary = atob(entry.parts.get(i) ?? '');
      return Uint8Array.from(binary, (char) => char.charCodeAt(0));
    });
    const bytes = new Uint8Array(pieces.reduce((sum, piece) => sum + piece.length, 0));
    let at = 0;
    for (const piece of pieces) { bytes.set(piece, at); at += piece.length; }
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return undefined;
  }
}

async function handleMessage(msg, source) {
  portAttempts = 0;
  const full = collect(msg);
  // A chunk part is not a CDP envelope until the whole message has arrived.
  if (full === undefined) return;
  if (full === null || typeof full.id !== 'string' || typeof full.method !== 'string') {
    response(source, typeof full?.id === 'string' ? full.id : 'unknown', {
      error: { message: 'invalid CDP envelope' },
    });
    return;
  }
  try {
    await ensureTab();
    if (tabId === null) throw new Error('owned tab unavailable');
    const result = await chrome.debugger.sendCommand({ tabId }, full.method, full.params ?? {});
    lastError = null;
    // The port existing is not proof the host authenticated and reached CDP; a correlated
    // reply is. Keep the popup honest until this point.
    nativeBridge = 'connected';
    response(source, full.id, { result });
  } catch (err) {
    lastError = errorText(err);
    response(source, full.id, { error: { message: errorText(err) } });
  }
}

chrome.runtime.onStartup.addListener(() => ensureTab());
chrome.runtime.onInstalled.addListener(() => ensureTab());
chrome.tabs.onRemoved.addListener(async (removed) => {
  if (removed !== tabId) return;
  tabId = null;
  debuggerAttached = false;
  await persistTab();
  await ensureTab();
});
chrome.debugger.onEvent.addListener((_source, method, params) => {
  port?.postMessage({ method, params });
});
chrome.debugger.onDetach.addListener(async (source, reason) => {
  if (source.tabId !== tabId) return;
  debuggerAttached = false;
  if (reason === 'canceled_by_user') {
    const old = tabId;
    tabId = null;
    await persistTab();
    await chrome.tabs.remove(old).catch(() => undefined);
    await ensureTab();
    return;
  }
  await attach();
});

function connectPort() {
  const source = chrome.runtime.connectNative(NATIVE_HOST);
  port = source;
  nativeBridge = 'connecting';
  lastError = null;
  source.onMessage.addListener((msg) => {
    if (msg?.type === 'jobhunt:summary') {
      // A summary is data for the popup, never a CDP envelope. Validate before caching it.
      if (msg.summary === null) summary = null;
      else {
        const next = sanitizeSummary(msg.summary);
        if (next !== null) {
          summary = next;
          // A valid summary proves the host reached the bridge service and the
          // dashboard. That is ready for read-only use without waiting for CDP.
          nativeBridge = 'connected';
          lastError = null;
        }
      }
      return;
    }
    return handleMessage(msg, source);
  });
  source.onDisconnect.addListener(() => {
    if (port !== source) return;
    port = null;
    // CDP ids restart with the host process. Never let a partial from the old
    // process complete a same-id reply after reconnect.
    partials.clear();
    nativeBridge = 'reconnecting';
    summary = null;
    lastError = 'Native host disconnected; retrying…';
    const delay = Math.min(500 * 2 ** portAttempts, 5_000);
    portAttempts += 1;
    setTimeout(connectPort, delay);
  });
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== 'jobhunt:status') return false;
  statusSnapshot().then(
    (status) => sendResponse({ ok: true, status }),
    (err) => sendResponse({ ok: false, error: { message: errorText(err) } }),
  );
  return true;
});

connectPort();
