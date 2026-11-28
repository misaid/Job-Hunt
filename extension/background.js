export const ownedTabGroup = 'jobhunt';

const LINKEDIN = 'https://www.linkedin.com/feed/';
let tabId = null;
let port = null;
let attaching = false;

async function groupId() {
  const [tab] = await chrome.tabs.query({ currentWindow: true });
  if (!tab) return undefined;
  const groups = await chrome.tabGroups.query({ windowId: tab.windowId });
  return groups.find((g) => g.title === ownedTabGroup)?.id;
}

async function openOwnedTab() {
  const [created] = await chrome.tabs.create({ url: LINKEDIN, active: false });
  tabId = created.id;
  const existing = await groupId();
  if (existing !== undefined) {
    await chrome.tabs.group({ tabIds: [tabId], groupId: existing });
    return;
  }
  const newGroupId = await chrome.tabs.group({ tabIds: [tabId] });
  await chrome.tabGroups.update(newGroupId, { title: ownedTabGroup, color: 'grey' });
}

async function attach() {
  if (tabId === null || attaching) return;
  attaching = true;
  try {
    await chrome.debugger.attach({ tabId }, '1.3');
  } catch {
    // Already attached by this extension or a previous attempt.
  } finally {
    attaching = false;
  }
}

async function ensureTab() {
  if (tabId !== null) {
    try {
      await chrome.tabs.get(tabId);
      await attach();
      return;
    } catch {
      tabId = null;
    }
  }
  await openOwnedTab();
  await attach();
}

async function handleMessage(msg) {
  await ensureTab();
  if (tabId === null) {
    port?.postMessage({ id: msg.id, error: { message: 'owned tab unavailable' } });
    return;
  }
  try {
    const result = await chrome.debugger.sendCommand({ tabId }, msg.method, msg.params ?? {});
    port?.postMessage({ id: msg.id, result });
  } catch (err) {
    port?.postMessage({ id: msg.id, error: { message: err instanceof Error ? err.message : String(err) } });
  }
}

chrome.runtime.onStartup.addListener(() => ensureTab());
chrome.runtime.onInstalled.addListener(() => ensureTab());
chrome.tabs.onRemoved.addListener((removed) => {
  if (removed === tabId) {
    tabId = null;
    return ensureTab();
  }
});
chrome.debugger.onDetach.addListener((source) => {
  if (source.tabId === tabId) return attach();
});

function connectPort() {
  port = chrome.runtime.connectNative('com.jobhunt.bridge');
  port.onMessage.addListener((msg) => handleMessage(msg));
  port.onDisconnect.addListener(() => {
    port = null;
    setTimeout(connectPort, 500);
  });
}
connectPort();
