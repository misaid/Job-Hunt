export const ownedTabGroup = 'jobhunt';

const LINKEDIN = 'https://www.linkedin.com/feed/';
const TAB_KEY = 'jobhunt.ownedTabId';
const NATIVE_HOST = 'com.jobhunt.bridge';

let tabId = null;
let port = null;
let initializing = null;
let ensuring = null;
let portAttempts = 0;
const partials = new Map();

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
  const [created] = await chrome.tabs.create({ url: LINKEDIN, active: false });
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
  try {
    await chrome.debugger.attach({ tabId }, '1.3');
  } catch {
    // Already attached by this extension or a previous attempt.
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
          await persistTab();
        }
      }
      await openOwnedTab();
      await attach();
    })().finally(() => { ensuring = null; });
  }
  return ensuring;
}

function response(source, id, body) {
  // A stale port that has since been replaced must not receive another port's reply.
  if (port === source) source.postMessage({ id, ...body });
}

function collect(msg) {
  const chunk = msg?.__jobhuntChunk;
  if (chunk === undefined) return msg;
  if (
    typeof chunk?.id !== 'string' || !Number.isInteger(chunk.seq) || !Number.isInteger(chunk.total)
    || chunk.seq < 0 || chunk.total <= 0 || chunk.seq >= chunk.total || typeof chunk.data !== 'string'
  ) return undefined;
  let entry = partials.get(chunk.id);
  if (entry === undefined) {
    entry = { parts: new Map(), total: chunk.total };
    partials.set(chunk.id, entry);
  }
  if (entry.total !== chunk.total) return undefined;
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
    response(source, full.id, { result });
  } catch (err) {
    response(source, full.id, { error: { message: err instanceof Error ? err.message : String(err) } });
  }
}

chrome.runtime.onStartup.addListener(() => ensureTab());
chrome.runtime.onInstalled.addListener(() => ensureTab());
chrome.tabs.onRemoved.addListener(async (removed) => {
  if (removed !== tabId) return;
  tabId = null;
  await persistTab();
  await ensureTab();
});
chrome.debugger.onMessage.addListener((_source, method, params) => {
  port?.postMessage({ method, params });
});
chrome.debugger.onDetach.addListener(async (source, reason) => {
  if (source.tabId !== tabId) return;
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
  source.onMessage.addListener((msg) => handleMessage(msg, source));
  source.onDisconnect.addListener(() => {
    if (port !== source) return;
    port = null;
    const delay = Math.min(500 * 2 ** portAttempts, 5_000);
    portAttempts += 1;
    setTimeout(connectPort, delay);
  });
}
connectPort();
