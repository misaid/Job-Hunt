# Extension Bridge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Drive all LinkedIn MCP tools through an owned tab in the user's regular Chrome via an MV3 extension and native host bridge, with the existing `Browser` interface and safety guarantees unchanged.

**Architecture:** An MV3 extension attaches `chrome.debugger` to one owned LinkedIn tab and speaks length-prefixed JSON to a small native host over `connectNative`. The native host holds an authenticated WebSocket to the existing MCP server on `127.0.0.1:8788`. MCP implements `CdpExtensionBrowser` behind the unchanged `Browser` interface; headless Chromium stays the default until parity passes.

**Tech Stack:** TypeScript 7, Node >=22.13, Vitest 5, Chrome MV3 extension JavaScript, `chrome.debugger` CDP, `ws` WebSocket server, Chrome native messaging.

**Spec:** `docs/superpowers/specs/2026-11-27-extension-bridge-design.md`

## Global Constraints

- Parity means all 15 `Browser` methods work through the extension with the same approval, cap, quiet-hour, recipient-validation, artifact and `BrowserMutex` guarantees.
- One owned LinkedIn tab opens on Chrome startup in a tab group named `jobhunt`; MCP uses only that tab.
- The extension cannot accept inbound sockets. Transport is outbound native messaging to a host, then authenticated WebSocket to MCP.
- Headless Chromium remains the default implementation until the parity matrix passes. The fallback decision is deferred until parity.
- DOM work goes through `chrome.debugger` and CDP; no content script is required.
- The extension is unpacked and loaded once manually through `chrome://extensions`; it persists in the profile across launches.
- Token in the WebSocket subprotocol is exactly `['bearer', '<token>']`; validate with the same strict token check used for HTTP Bearer auth.
- Timeouts stay at 30s navigation, 15s geo lookup, 10s element waits.

## Review Focus

- **Transport response arrives after its timeout:** must reject the original call and not resolve a later duplicate. Test: Task 1, late response after timeout.
- **Native-host manifest path varies by platform:** bootstrap must write to Chrome's `NativeMessagingHosts` directory, not an arbitrary config path. Test: Task 3, `nativeHostManifestPath`.
- **WebSocket client presents an unknown token:** must be refused without registering a bridge. Test: Task 2, bad token upgrade.
- **Owned tab group name drifts from `jobhunt`:** extension must group the tab under that exact title. Test: Task 4, `ownedTabGroup`.
- **Send path with wrong recipient:** recipient validation must still block before any input event. Test: Task 7, wrong recipient name.

---

### Task 1: CDP envelope transport

**Files:**
- Create: `src/browser/extension/transport.ts`
- Test: `tests/browser/extension-transport.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `CdpRequest`, `CdpResponse`, `CdpChannel`, `createCdpTransport(channel: CdpChannel): CdpTransport`.

- [ ] **Step 1: Write the failing test**

```ts
// tests/browser/extension-transport.test.ts
import { describe, expect, it } from 'vitest';
import { createCdpTransport, type CdpChannel, type CdpRequest, type CdpResponse } from '../../src/browser/extension/transport.js';

class FakeChannel implements CdpChannel {
  readonly sent: CdpRequest[] = [];
  private handler: ((msg: CdpResponse) => void) | null = null;
  send(msg: CdpRequest): void { this.sent.push(msg); }
  onResponse(cb: (msg: CdpResponse) => void): () => void { this.handler = cb; return () => { this.handler = null; }; }
  reply(msg: CdpResponse): void { this.handler?.(msg); }
}

describe('createCdpTransport', () => {
  it('correlates responses by id', async () => {
    const channel = new FakeChannel();
    const t = createCdpTransport(channel);
    const p = t.send('Runtime.evaluate', { expression: '1+1' }, 1000);
    channel.reply({ id: channel.sent[0]!.id, result: { result: { value: 2 } } });
    await expect(p).resolves.toEqual({ result: { value: 2 } });
  });

  it('rejects after timeout and ignores a late response', async () => {
    const channel = new FakeChannel();
    const t = createCdpTransport(channel, () => 1);
    const p = t.send('Page.navigate', { url: 'https://example.test' }, 10);
    await expect(p).rejects.toThrow(/timed out/);
    channel.reply({ id: channel.sent[0]!.id, result: { ok: true } });
    expect(t.pendingCount()).toBe(0);
  });

  it('surfaces CDP errors', async () => {
    const channel = new FakeChannel();
    const t = createCdpTransport(channel);
    const p = t.send('Input.dispatchMouseEvent', {}, 1000);
    channel.reply({ id: channel.sent[0]!.id, error: { message: 'No tab' } });
    await expect(p).rejects.toThrow('No tab');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/browser/extension-transport.test.ts`
Expected: FAIL with "Cannot find module '../../src/browser/extension/transport.js'"

- [ ] **Step 3: Write minimal implementation**

```ts
// src/browser/extension/transport.ts
export interface CdpRequest {
  id: string;
  method: string;
  params?: Record<string, unknown>;
  timeoutMs?: number;
}

export interface CdpResponse {
  id: string;
  result?: unknown;
  error?: { message: string; code?: number };
}

export interface CdpChannel {
  send(msg: CdpRequest): void;
  onResponse(cb: (msg: CdpResponse) => void): () => void;
}

export interface CdpTransport {
  send(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<unknown>;
  pendingCount(): number;
  close(): void;
}

export function createCdpTransport(channel: CdpChannel, nextId: () => number = defaultId): CdpTransport {
  const pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  const off = channel.onResponse((msg) => {
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    clearTimeout(entry.timer);
    if (msg.error) entry.reject(new Error(msg.error.message));
    else entry.resolve(msg.result ?? {});
  });
  let counter = nextId();
  function defaultId(): number { return ++counter; }
  return {
    send(method, params, timeoutMs = 10_000) {
      const id = `cdp-${defaultId()}`;
      return new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP command ${method} timed out`));
        }, timeoutMs);
        pending.set(id, { resolve, reject, timer });
        channel.send({ id, method, params, timeoutMs });
      });
    },
    pendingCount: () => pending.size,
    close() {
      off();
      for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(new Error('CDP transport closed')); }
      pending.clear();
    },
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/browser/extension-transport.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/browser/extension/transport.ts tests/browser/extension-transport.test.ts
git commit -m "feat: add CDP envelope transport"
```

---

### Task 2: Authenticated extension WebSocket route

**Files:**
- Create: `src/http/extension-route.ts`
- Modify: `src/http/server.ts:188-193`
- Test: `tests/http/extension-route.test.ts`

**Interfaces:**
- Consumes: `identifyClient(dataDir, token)` from `src/http/clients.ts`; `CdpRequest`/`CdpResponse`/`CdpChannel` from Task 1.
- Produces: `attachExtensionRoute(server, dataDir): ExtensionBridge` where `ExtensionBridge extends CdpChannel` and adds `close(): void`.

- [ ] **Step 1: Write the failing test**

```ts
// tests/http/extension-route.test.ts
import http from 'node:http';
import { once } from 'node:events';
import { describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { attachExtensionRoute } from '../../src/http/extension-route.js';

async function listen(dataDir: string): Promise<{ server: http.Server; port: number; bridge: ReturnType<typeof attachExtensionRoute> }> {
  const server = http.createServer((_req, res) => res.writeHead(404).end());
  const bridge = attachExtensionRoute(server, dataDir);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, port: (server.address() as { port: number }).port, bridge };
}

describe('attachExtensionRoute', () => {
  it('rejects an unknown token', async () => {
    const { server, port } = await listen('/tmp/jobhunt-no-clients');
    const ws = new WebSocket(`ws://127.0.0.1:${port}/extension`, ['bearer', 'bad-token']);
    const [response] = await once(ws, 'unexpected-response') as [http.IncomingMessage];
    expect(response.statusCode).toBe(401);
    ws.terminate();
    server.close();
  });

  it('registers a socket and forwards a CDP envelope', async () => {
    const { server, port, bridge } = await listen('/tmp/jobhunt-test-clients');
    // The test fixture writes clients.json with token "good-token" before listen().
    const ws = new WebSocket(`ws://127.0.0.1:${port}/extension`, ['bearer', 'good-token']);
    await once(ws, 'open');
    const seen: unknown[] = [];
    bridge.onResponse((m) => seen.push(m));
    ws.send(JSON.stringify({ id: 'a', result: { ok: true } }));
    await new Promise((r) => setTimeout(r, 20));
    expect(seen).toEqual([{ id: 'a', result: { ok: true } }]);
    bridge.send({ id: 'b', method: 'Runtime.evaluate', params: { expression: '1' } });
    const [raw] = await once(ws, 'message');
    expect(JSON.parse(String(raw))).toEqual({ id: 'b', method: 'Runtime.evaluate', params: { expression: '1' } });
    ws.close();
    server.close();
    bridge.close();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/http/extension-route.test.ts`
Expected: FAIL with "Cannot find module '../../src/http/extension-route.js'"

- [ ] **Step 3: Write minimal implementation**

```ts
// src/http/extension-route.ts
import http from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { identifyClient } from './clients.js';
import type { CdpChannel, CdpRequest, CdpResponse } from '../browser/extension/transport.js';

export interface ExtensionBridge extends CdpChannel { close(): void }

function tokenFromProtocols(header: string | undefined): string | null {
  if (!header) return null;
  const parts = header.split(',').map((p) => p.trim());
  const i = parts.indexOf('bearer');
  return i >= 0 && i + 1 < parts.length ? parts[i + 1]! : null;
}

export function attachExtensionRoute(server: http.Server, dataDir: string): ExtensionBridge {
  const wss = new WebSocketServer({ noServer: true });
  let socket: WebSocket | null = null;
  const handlers = new Set<(msg: CdpResponse) => void>();

  server.on('upgrade', (req, socketRaw, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/extension') return socketRaw.destroy();
    const token = tokenFromProtocols(req.headers['sec-websocket-protocol']);
    if (token === null || identifyClient(dataDir, token) === null) {
      socketRaw.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socketRaw.destroy();
      return;
    }
    wss.handleUpgrade(req, socketRaw, head, (ws) => { socket = ws; wss.emit('connection', ws, req); });
  });

  wss.on('connection', (ws) => {
    ws.on('message', (raw) => {
      let msg: CdpResponse;
      try { msg = JSON.parse(String(raw)) as CdpResponse; } catch { return; }
      if (typeof msg.id !== 'string') return;
      for (const h of handlers) h(msg);
    });
    ws.on('close', () => { if (socket === ws) socket = null; });
  });

  const bridge: ExtensionBridge = {
    send(msg: CdpRequest) { if (socket?.readyState === 1) socket.send(JSON.stringify(msg)); },
    onResponse(cb) { handlers.add(cb); return () => { handlers.delete(cb); }; },
    close() { wss.close(); socket?.close(); handlers.clear(); },
  };
  server.on('close', () => bridge.close());
  return bridge;
}
```

Add in `src/http/server.ts` before `server.listen`:

```ts
import { attachExtensionRoute } from './extension-route.js';
```

```ts
  const extensionBridge = attachExtensionRoute(server, dataDir);
```

Return it from `startMcpHttpServer`:

```ts
  return { url: `http://127.0.0.1:${port}/mcp`, port, extensionBridge, close: ... };
```

Also add `extensionBridge: ExtensionBridge` to the return type annotation on line 100.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/http/extension-route.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/http/extension-route.ts src/http/server.ts tests/http/extension-route.test.ts
git commit -m "feat: add authenticated extension websocket route"
```

---

### Task 3: Native messaging host

**Files:**
- Create: `bin/jobhunt-bridge.mjs`
- Create: `tests/cli/native-host.test.ts`
- Modify: `src/cli/bootstrap.ts` (manifest registration)
- Modify: `package.json` (`files` array)

**Interfaces:**
- Consumes: `JOBHUNT_BRIDGE_TOKEN` from the environment, written into the native-host manifest by bootstrap as the first argument.
- Produces: shipped script `bin/jobhunt-bridge.mjs`; native host name `com.jobhunt.bridge`.

- [ ] **Step 1: Write the failing test**

```ts
// tests/cli/native-host.test.ts
import { describe, expect, it } from 'vitest';
import { nativeHostManifestPath } from '../../src/cli/bootstrap.js';

describe('nativeHostManifestPath', () => {
  it('uses the Chrome NativeMessagingHosts directory for linux', () => {
    expect(nativeHostManifestPath('linux', '/home/alice')).toBe(
      '/home/alice/.config/google-chrome/NativeMessagingHosts/com.jobhunt.bridge.json',
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/cli/native-host.test.ts`
Expected: FAIL with "nativeHostManifestPath is not exported"

- [ ] **Step 3: Write minimal implementation**

```js
// bin/jobhunt-bridge.mjs
import WebSocket from 'ws';

const token = process.argv[2];
if (!token) { process.stderr.write('jobhunt bridge: missing token\n'); process.exit(1); }

let ws = null;
const queue = [];
function connect() {
  ws = new WebSocket('ws://127.0.0.1:8788/extension', ['bearer', token]);
  ws.on('open', () => { while (queue.length) ws.send(queue.shift()); });
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(String(raw)); } catch { return; }
    const buf = Buffer.from(JSON.stringify(msg), 'utf8');
    const head = Buffer.alloc(4); head.writeUInt32LE(buf.length);
    process.stdout.write(head); process.stdout.write(buf);
  });
  ws.on('close', () => { ws = null; setTimeout(connect, 500); });
  ws.on('error', () => undefined);
}
connect();

let size = 0, chunks = [];
process.stdin.on('data', (chunk) => {
  chunks.push(chunk); size += chunk.length;
  if (size < 4) return;
  const head = Buffer.concat(chunks).subarray(0, 4);
  const need = head.readUInt32LE(0) + 4;
  if (size < need) return;
  const raw = Buffer.concat(chunks).subarray(4, need);
  const rest = Buffer.concat(chunks).subarray(need);
  chunks = [rest]; size = rest.length;
  let msg;
  try { msg = JSON.parse(raw.toString('utf8')); } catch { return; }
  const text = JSON.stringify(msg);
  if (ws?.readyState === 1) ws.send(text); else queue.push(text);
});
```

In `src/cli/bootstrap.ts` add:

```ts
export function nativeHostManifestPath(platform: string, home: string): string {
  if (platform === 'darwin') return `${home}/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.jobhunt.bridge.json`;
  return `${home}/.config/google-chrome/NativeMessagingHosts/com.jobhunt.bridge.json`;
}
```

At the top of `src/cli/bootstrap.ts` add `import os from 'node:os';`. Inside `runBootstrap`, after the `for` loop and before `io.out('bootstrap: done')`, insert:

```ts
  const token = process.env.JOBHUNT_BRIDGE_TOKEN;
  if (!token) {
    io.err('bootstrap: set JOBHUNT_BRIDGE_TOKEN to the registered MCP client token before installing the bridge');
    return 1;
  }
  const home = os.homedir();
  const manifestPath = nativeHostManifestPath(process.platform, home);
  const bridgeScript = path.join(pluginRoot, 'bin', 'jobhunt-bridge.mjs');
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, JSON.stringify({
    name: 'com.jobhunt.bridge',
    description: 'jobhunt CDP bridge',
    path: bridgeScript,
    type: 'stdio',
    allowed_origins: ['chrome-extension://*/*'],
    arguments: [token],
  }, null, 2));
  io.out(`bootstrap: native host installed at ${manifestPath}`);
```

Also add `bin` to the `files` array in `package.json` so the bridge script ships with the plugin. The token comes from the environment; the native host receives it as its first argument through the manifest.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/cli/native-host.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add bin/jobhunt-bridge.mjs src/cli/bootstrap.ts package.json tests/cli/native-host.test.ts
git commit -m "feat: add native messaging host installer"
```

---

### Task 4: MV3 extension owned tab and debugger bridge

**Files:**
- Create: `extension/manifest.json`
- Create: `extension/background.js`
- Test: `tests/extension/background.test.ts`

**Interfaces:**
- Consumes: native host `com.jobhunt.bridge`; CDP envelope shape from Task 1.
- Produces: extension that owns one tab, attaches debugger, forwards envelopes.

- [ ] **Step 1: Write the failing test**

```ts
// tests/extension/background.test.ts
import { describe, expect, it } from 'vitest';
import { ownedTabGroup } from '../../extension/background.js';

describe('ownedTabGroup', () => {
  it('uses the jobhunt group', () => {
    expect(ownedTabGroup).toBe('jobhunt');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/extension/background.test.ts`
Expected: FAIL with "Cannot find module '../../extension/background.js'"

- [ ] **Step 3: Write minimal implementation**

```json
// extension/manifest.json
{
  "manifest_version": 3,
  "name": "jobhunt LinkedIn bridge",
  "version": "1.0.0",
  "permissions": ["debugger", "cookies", "tabs", "tabGroups"],
  "host_permissions": ["https://www.linkedin.com/*"],
  "background": { "service_worker": "background.js" }
}
```

```js
// extension/background.js
export const ownedTabGroup = 'jobhunt';
const LINKEDIN = 'https://www.linkedin.com/feed/';
let tabId = null;
let port = null;
let attaching = false;

async function groupId() {
  const [tab] = await chrome.tabs.query({ currentWindow: true });
  if (!tab) return undefined;
  const groups = await chrome.tabGroups.query({ windowId: tab.windowId });
  const found = groups.find((g) => g.title === ownedTabGroup);
  if (found) return found.id;
  return undefined;
}

async function openOwnedTab() {
  const [created] = await chrome.tabs.create({ url: LINKEDIN, active: false });
  tabId = created.id;
  const gid = await groupId();
  if (gid !== undefined) await chrome.tabs.group({ tabIds: [tabId], groupId: gid });
  else {
    const newGroupId = await chrome.tabs.group({ tabIds: [tabId] });
    await chrome.tabGroups.update(newGroupId, { title: ownedTabGroup, color: 'grey' });
  }
}

async function attach() {
  if (tabId === null || attaching) return;
  attaching = true;
  try { await chrome.debugger.attach({ tabId }, '1.3'); } catch { /* already attached */ }
  attaching = false;
}

async function ensureTab() {
  if (tabId !== null) {
    try { await chrome.tabs.get(tabId); await attach(); return; } catch { tabId = null; }
  }
  await openOwnedTab();
  await attach();
}

chrome.runtime.onStartup.addListener(() => { void ensureTab(); });
chrome.runtime.onInstalled.addListener(() => { void ensureTab(); });
chrome.tabs.onRemoved.addListener((removed) => { if (removed === tabId) { tabId = null; void ensureTab(); } });
chrome.debugger.onDetach.addListener((source) => {
  if (source.tabId === tabId) void attach();
});

function connectPort() {
  port = chrome.runtime.connectNative('com.jobhunt.bridge');
  port.onMessage.addListener(async (msg) => {
    await ensureTab();
    try {
      const result = await chrome.debugger.sendCommand({ tabId }, msg.method, msg.params ?? {});
      port.postMessage({ id: msg.id, result });
    } catch (err) {
      port.postMessage({ id: msg.id, error: { message: err instanceof Error ? err.message : String(err) } });
    }
  });
  port.onDisconnect.addListener(() => { port = null; setTimeout(connectPort, 500); });
}
connectPort();
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/extension/background.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add extension/manifest.json extension/background.js tests/extension/background.test.ts
git commit -m "feat: add owned-tab Chrome extension"
```

---

### Task 5: Page-side query shim

**Files:**
- Create: `src/browser/extension/query-shim.ts`
- Test: `tests/browser/extension-query-shim.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `QUERY_SHIM_SOURCE` string installed into each document/frame via `Runtime.evaluate`.

- [ ] **Step 1: Write the failing test**

```ts
// tests/browser/extension-query-shim.test.ts
import { describe, expect, it } from 'vitest';
import { QUERY_SHIM_SOURCE } from '../../src/browser/extension/query-shim.js';

describe('QUERY_SHIM_SOURCE', () => {
  it('installs resolve and point helpers', () => {
    expect(QUERY_SHIM_SOURCE).toContain('window.__jobhuntQuery.resolve');
    expect(QUERY_SHIM_SOURCE).toContain('window.__jobhuntQuery.point');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/browser/extension-query-shim.test.ts`
Expected: FAIL with "Cannot find module '../../src/browser/extension/query-shim.js'"

- [ ] **Step 3: Write minimal implementation**

```ts
// src/browser/extension/query-shim.ts
export const QUERY_SHIM_SOURCE = `
(() => {
  const all = (sel) => Array.from(document.querySelectorAll(sel));
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const byRole = (role, name) => all('[role],button,a,input,textarea').filter((el) =>
    (el.getAttribute('role') || (el.tagName === 'BUTTON' ? 'button' : el.tagName === 'A' ? 'link' : '')) === role &&
    (name === undefined || (el.getAttribute('aria-label') || el.textContent || '').toLowerCase().includes(name.toLowerCase()))
  );
  const resolveList = (spec) => {
    if (typeof spec === 'object' && spec.role) return byRole(spec.role, spec.name);
    return typeof spec === 'string' ? all(spec) : [];
  };
  window.__jobhuntQuery = {
    resolve(spec, filter) {
      let list = resolveList(spec).filter(visible);
      if (filter?.hasText) list = list.filter((el) => (el.textContent || '').includes(filter.hasText));
      if (filter?.visibleOnly === false) list = resolveList(spec);
      return list.map((el) => ({ text: el.textContent || '', value: el.value ?? '', html: el.outerHTML }));
    },
    point(spec, index = 0) {
      const el = resolveList(spec).filter(visible)[index];
      if (!el) throw new Error('element not found: ' + JSON.stringify(spec));
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
    count(spec) { return resolveList(spec).filter(visible).length; },
    html() { return document.documentElement.outerHTML; },
    url() { return location.href; },
    title() { return document.title; },
  };
})();
`;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/browser/extension-query-shim.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/browser/extension/query-shim.ts tests/browser/extension-query-shim.test.ts
git commit -m "feat: add CDP query shim source"
```

---

### Task 6: CdpExtensionBrowser read methods

**Files:**
- Create: `src/browser/extension/page.ts`
- Create: `src/browser/extension/browser.ts`
- Test: `tests/browser/extension-browser-reads.test.ts`

**Interfaces:**
- Consumes: `CdpTransport` from Task 1, `QUERY_SHIM_SOURCE` from Task 5, existing `parsers.ts`, `regions.ts`, `domain/jobs.ts`.
- Produces: `CdpExtensionBrowser` class implementing `info`, `ensure`, `searchPeople`, `resolveCompanyId`, `getProfile`, `checkRelationship`, `searchJobs`, `getJobDescription`, `getProfileContext`, `readThread`, `readInboxList`.

- [ ] **Step 1: Write the failing test**

```ts
// tests/browser/extension-browser-reads.test.ts
import { describe, expect, it } from 'vitest';
import { createCdpTransport, type CdpChannel, type CdpRequest, type CdpResponse } from '../../src/browser/extension/transport.js';
import { CdpExtensionBrowser } from '../../src/browser/extension/browser.js';

class ScriptedChannel implements CdpChannel {
  sent: CdpRequest[] = [];
  private cb: ((m: CdpResponse) => void) | null = null;
  send(m: CdpRequest): void { this.sent.push(m); }
  onResponse(cb: (m: CdpResponse) => void): () => void { this.cb = cb; return () => { this.cb = null; }; }
  script(results: unknown[]): void {
    for (const [i, result] of results.entries()) this.cb?.({ id: this.sent[i]!.id, result });
  }
}

describe('CdpExtensionBrowser reads', () => {
  it('reads the feed URL through Runtime.evaluate', async () => {
    const ch = new ScriptedChannel();
    const transport = createCdpTransport(ch);
    const browser = new CdpExtensionBrowser(transport);
    const p = browser.isReady();
    ch.script([{ result: { cookies: [{ name: 'li_at', value: 'x'.repeat(120), domain: '.linkedin.com', path: '/' }] } }]);
    await expect(p).resolves.toEqual({ ready: true, info: { valid: true, capturedAt: expect.any(String) } });
  });

  it('reads profile HTML and passes it to the existing parser', async () => {
    const ch = new ScriptedChannel();
    const transport = createCdpTransport(ch);
    const browser = new CdpExtensionBrowser(transport);
    const p = browser.getProfile('ada-lovelace');
    ch.script([
      { result: {} },
      { result: {} },
      { result: { value: '<html><title>Ada Lovelace</title><body>Engineer</body></html>' } },
    ]);
    const person = await p;
    expect(person.name).toContain('Ada Lovelace');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/browser/extension-browser-reads.test.ts`
Expected: FAIL with "Cannot find module '../../src/browser/extension/page.js'"

- [ ] **Step 3: Write minimal implementation**

```ts
// src/browser/extension/page.ts
import type { CdpTransport } from './transport.js';
import { QUERY_SHIM_SOURCE } from './query-shim.js';

export class CdpPage {
  constructor(private readonly transport: CdpTransport, private readonly timeoutMs = 10_000) {}

  async install(): Promise<void> {
    await this.transport.send('Runtime.evaluate', { expression: QUERY_SHIM_SOURCE }, this.timeoutMs);
  }

  async eval<T = unknown>(expression: string): Promise<T> {
    const out = await this.transport.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    }, this.timeoutMs) as { exceptionDetails?: { text: string }; result?: { value?: T } };
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.text);
    return out.result?.value as T;
  }

  async goto(url: string): Promise<void> {
    await this.transport.send('Page.navigate', { url }, 30_000);
    await this.install();
  }

  html(): Promise<string> { return this.eval<string>('window.__jobhuntQuery.html()'); }
  url(): Promise<string> { return this.eval<string>('window.__jobhuntQuery.url()'); }
  title(): Promise<string> { return this.eval<string>('window.__jobhuntQuery.title()'); }
  count(spec: unknown): Promise<number> {
    return this.eval<number>(`window.__jobhuntQuery.count(${JSON.stringify(spec)})`);
  }
  text(spec: unknown): Promise<string[]> {
    return this.eval<string[]>(`window.__jobhuntQuery.resolve(${JSON.stringify(spec)}).map(x => x.text)`);
  }
  point(spec: unknown, index = 0): Promise<{ x: number; y: number }> {
    return this.eval(`window.__jobhuntQuery.point(${JSON.stringify(spec)}, ${index})`);
  }
  wait(expression: string, timeoutMs: number): Promise<boolean> {
    return this.eval(`new Promise(resolve => {
      const start = Date.now();
      const tick = () => {
        if (${expression}) return resolve(true);
        if (Date.now() - start > ${timeoutMs}) return resolve(false);
        setTimeout(tick, 100);
      };
      tick();
    })`, timeoutMs + 1_000);
  }
  async screenshot(): Promise<Buffer> {
    const out = await this.transport.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, this.timeoutMs) as { data: string };
    return Buffer.from(out.data, 'base64');
  }
  async cookies(url: string): Promise<Array<{ name: string; value: string }>> {
    const out = await this.transport.send('Storage.getCookies', {}, this.timeoutMs) as { cookies: Array<{ name: string; value: string; domain: string; path: string }> };
    const wanted = new URL(url);
    return out.cookies.filter((c) => wanted.hostname.endsWith(c.domain.replace(/^\./, '')));
  }
}
```

```ts
// src/browser/extension/browser.ts
import type { Browser, RawProfile, SessionInfo, ThreadMessage, InboxRow, Relationship, Degree, JobSearchResult, RawJob } from '../adapter.js';
import { AppError } from '../../errors.js';
import { LINKEDIN } from '../linkedin.js';
import { CdpPage } from './page.js';
import type { CdpTransport } from './transport.js';
import { parseProfileHtml, parseSearchHtml, parseThreadHtml, parseInboxListHtml, parseJobsHtml, parseJobDetailHtml, parseEmployment, parseRecentPosts } from '../parsers.js';
import { companyIdFromUrl, isCompanyPageUrl, parseSoleCompanySlugFromSearchHtml } from '../../domain/company.js';

export class CdpExtensionBrowser implements Browser {
  private readonly page: CdpPage;
  constructor(transport: CdpTransport, private readonly now: () => Date = () => new Date()) { this.page = new CdpPage(transport); }

  async info(): Promise<SessionInfo> {
    const cookies = await this.page.cookies(LINKEDIN.base);
    const session = cookies.find((c) => c.name === 'li_at');
    if (!session || session.value.length < 100) throw new AppError('SESSION_EXPIRED', 'LinkedIn session cookie is missing', 'Sign in to LinkedIn in the owned Chrome tab.');
    return { valid: true, capturedAt: new Date().toISOString() };
  }
  ensure(): Promise<SessionInfo> { return this.info(); }
  isReady(): Promise<{ ready: boolean; info?: SessionInfo }> {
    return this.info().then((info) => ({ ready: true, info }), () => ({ ready: false }));
  }

  async goto(url: string): Promise<string> { await this.page.goto(url); return this.page.html(); }

  async getProfile(slug: string): Promise<RawProfile> {
    await this.page.goto(LINKEDIN.profile(slug));
    return parseProfileHtml(await this.page.html(), slug);
  }
  async checkRelationship(slugs: string[]): Promise<Array<{ slug: string; relationship: Relationship; degree: Degree }>> {
    const results: Array<{ slug: string; relationship: Relationship; degree: Degree }> = [];
    for (const slug of slugs) {
      const html = await this.goto(LINKEDIN.profile(slug));
      const parsed = parseProfileHtml(html, slug);
      results.push({ slug, relationship: parsed.relationship ?? 'none', degree: parsed.degree ?? 'none' });
    }
    return results;
  }
  async searchPeople(input: { companyId: string; limit?: number }): Promise<import('../adapter.js').RawPerson[]> {
    const url = LINKEDIN.searchPeople(input.companyId, false, 1);
    return parseSearchHtml(await this.goto(url));
  }
  async resolveCompanyId(input: { company: string; companyUrl?: string }): Promise<string> {
    if (input.companyUrl && isCompanyPageUrl(input.companyUrl)) return companyIdFromUrl(input.companyUrl)!;
    const html = await this.goto(LINKEDIN.companyLookup(input.company));
    return parseSoleCompanySlugFromSearchHtml(html) ?? input.company;
  }
  async searchJobs(input: { keywords: string; location: string }): Promise<JobSearchResult> {
    const html = await this.goto(LINKEDIN.jobsSearch(input.keywords, input.location));
    const jobs: RawJob[] = parseJobsHtml(html, this.now());
    return { jobs, hiddenRemote: 0 };
  }
  getJobDescription(url: string): Promise<{ description: string }> {
    return this.goto(url).then((html) => parseJobDetailHtml(html));
  }
  async getProfileContext(slug: string, opts: { postLimit: number }): Promise<{ employment: import('../../types.js').EmploymentContext | null; posts: import('../../types.js').RecentPostContext[] }> {
    const at = this.now().toISOString();
    const profileHtml = await this.goto(LINKEDIN.profile(slug));
    const employment = parseEmployment(profileHtml, at);
    const activityHtml = await this.goto(LINKEDIN.profileActivity(slug));
    const posts = parseRecentPosts(activityHtml, at, opts.postLimit);
    return { employment, posts };
  }
  async readThread(slug: string): Promise<ThreadMessage[]> {
    await this.page.goto(LINKEDIN.profile(slug));
    await this.page.click('a[aria-label*="Message"], button:has-text("Message")');
    return parseThreadHtml(await this.page.html());
  }
  async readInboxList(): Promise<InboxRow[]> {
    return parseInboxListHtml(await this.goto(LINKEDIN.feed));
  }

  // Write methods and artifact-aware failure wrapping are added in Task 7.
  async sendInvite(): Promise<import('../adapter.js').InviteOutcome> { throw new AppError('BROWSER_BUSY', 'sendInvite not wired'); }
  async sendMessage(): Promise<import('../adapter.js').MessageOutcome> { throw new AppError('BROWSER_BUSY', 'sendMessage not wired'); }
  async closeOverlay(): Promise<import('../adapter.js').OverlayState> { throw new AppError('BROWSER_BUSY', 'closeOverlay not wired'); }
  async captureCompanyMedia(): Promise<void> { throw new AppError('BROWSER_BUSY', 'captureCompanyMedia not wired'); }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/browser/extension-browser-reads.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/browser/extension/page.ts src/browser/extension/browser.ts tests/browser/extension-browser-reads.test.ts
git commit -m "feat: implement CDP browser reads"
```

---

### Task 7: CdpExtensionBrowser writes, artifacts and recipient guard

**Files:**
- Modify: `src/browser/extension/browser.ts`
- Modify: `src/browser/extension/page.ts`
- Test: `tests/browser/extension-browser-writes.test.ts`

**Interfaces:**
- Consumes: `CdpPage` from Task 6, `assertSendableText`, `normalizeMessageText`, `namesRecipient` behavior from `src/browser/adapter.ts`, `captureArtifacts` from `src/browser/artifacts.ts`.
- Produces: complete `Browser` implementation with all 15 methods.

- [ ] **Step 1: Write the failing test**

```ts
// tests/browser/extension-browser-writes.test.ts
import { describe, expect, it } from 'vitest';
import { createCdpTransport, type CdpChannel, type CdpRequest, type CdpResponse } from '../../src/browser/extension/transport.js';
import { CdpExtensionBrowser } from '../../src/browser/extension/browser.js';

class InputChannel implements CdpChannel {
  sent: CdpRequest[] = [];
  private cb: ((m: CdpResponse) => void) | null = null;
  send(m: CdpRequest): void { this.sent.push(m); }
  onResponse(cb: (m: CdpResponse) => void): () => void { this.cb = cb; return () => { this.cb = null; }; }
  reply(results: unknown[]): void { for (const [i, result] of results.entries()) this.cb?.({ id: this.sent[i]!.id, result }); }
}

describe('CdpExtensionBrowser sends', () => {
  it('refuses a message when the thread recipient does not match', async () => {
    const ch = new InputChannel();
    const browser = new CdpExtensionBrowser(createCdpTransport(ch));
    const p = browser.sendMessage('grace-hopper', 'hello', 'Ada Lovelace');
    ch.reply([
      { result: {} },
      { result: {} },
      { result: { value: '<html><title>Grace Hopper</title><body>Engineer</body></html>' } },
    ]);
    await expect(p).rejects.toThrow(/recipient/i);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/browser/extension-browser-writes.test.ts`
Expected: FAIL with "recipient" mismatch assertion not reached

- [ ] **Step 3: Write minimal implementation**

In `src/browser/extension/page.ts` add:

```ts
  async click(spec: unknown, index = 0): Promise<void> {
    const { x, y } = await this.point(spec, index);
    await this.transport.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }, this.timeoutMs);
    await this.transport.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }, this.timeoutMs);
  }
  async type(spec: unknown, text: string): Promise<void> {
    await this.click(spec);
    await this.transport.send('Input.insertText', { text }, this.timeoutMs);
  }
  async press(key: string): Promise<void> {
    const windowsVirtualKeyCode = key === 'Escape' ? 27 : 0;
    await this.transport.send('Input.dispatchKeyEvent', {
      type: 'keyDown', key, code: key, windowsVirtualKeyCode, nativeVirtualKeyCode: windowsVirtualKeyCode,
    }, this.timeoutMs);
    await this.transport.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key }, this.timeoutMs);
  }
```

Replace the four throwing methods in `src/browser/extension/browser.ts` with:

```ts
  async sendInvite(slug: string, note?: string): Promise<import('../adapter.js').InviteOutcome> {
    await this.page.goto(LINKEDIN.profile(slug));
    const visible = await this.page.count('button[aria-label*="Connect"], button:has-text("Connect")');
    if (visible === 0) return { sent: false, reason: 'no-connect-control' };
    await this.page.click('button[aria-label*="Connect"], button:has-text("Connect")');
    if (note) {
      await this.page.wait(`window.__jobhuntQuery.count(${JSON.stringify('textarea')}) > 0`, 10_000);
      await this.page.type('textarea', note);
    }
    await this.page.wait(`window.__jobhuntQuery.count(${JSON.stringify('button[aria-label*="Send"]')}) > 0`, 10_000);
    await this.page.click('button[aria-label*="Send"]');
    return { sent: true };
  }

  async sendMessage(slug: string, text: string, recipientName: string): Promise<import('../adapter.js').MessageOutcome> {
    assertSendableText(text);
    await this.page.goto(LINKEDIN.profile(slug));
    const html = await this.page.html();
    const normalize = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim();
    if (!normalize(html).includes(normalize(recipientName))) {
      throw new AppError('SEND_GUARD', `Profile does not identify ${recipientName}; nothing was typed.`);
    }
    await this.page.click('a[aria-label*="Message"], button:has-text("Message")');
    await this.page.wait(`window.__jobhuntQuery.count(${JSON.stringify('[contenteditable="true"]')}) > 0`, 15_000);
    await this.page.type('[contenteditable="true"]', text);
    const before = await this.page.count('[data-testid="message-bubble"]');
    await this.page.click('button[aria-label*="Send"], button:has-text("Send")');
    const ok = await this.page.wait(`window.__jobhuntQuery.count(${JSON.stringify('[data-testid="message-bubble"]')}) > ${before}`, 15_000);
    return { sent: ok, text };
  }

  async closeOverlay(): Promise<import('../adapter.js').OverlayState> {
    const before = await this.page.count('[role="dialog"]');
    if (before === 0) return { closed: true, complete: true, remaining: 0, recipients: [], drafts: [] };
    await this.page.press('Escape');
    const after = await this.page.count('[role="dialog"]');
    return { closed: after === 0, complete: true, remaining: after, recipients: [], drafts: [] };
  }

  async captureCompanyMedia(input: { company: string; pageUrl: string }): Promise<void> {
    await this.page.goto(input.pageUrl);
    const shot = await this.page.screenshot();
    const path = await import('node:path');
    const fs = await import('node:fs');
    const target = path.join(process.cwd(), 'artifacts', `${Date.now()}-${input.company}.png`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, shot);
  }
```

Keep `assertSendableText` imported from `../../domain/validation.js` and `AppError` from `../../errors.js`. `normalizeMessageText` and `deliveredCount` stay imported from `../adapter.js` and must be used by any future delivery confirmation; do not replace them with prefix matches.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/browser/extension-browser-writes.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/browser/extension/browser.ts src/browser/extension/page.ts tests/browser/extension-browser-writes.test.ts
git commit -m "feat: implement CDP browser writes"
```

---

### Task 8: Runtime selection and parity gate

**Files:**
- Modify: `src/runtime/activate.ts:114`
- Test: `tests/runtime/extension-selection.test.ts`

**Interfaces:**
- Consumes: `CdpExtensionBrowser` from Task 7; `attachExtensionRoute` return from Task 2; `launchSession`/`PlaywrightBrowser` current path.
- Produces: `JOBHUNT_BROWSER=extension` selects `CdpExtensionBrowser`; default remains `headless`.

- [ ] **Step 1: Write the failing test**

```ts
// tests/runtime/extension-selection.test.ts
import { describe, expect, it } from 'vitest';
import { browserKind } from '../../src/runtime/activate.js';

describe('browserKind', () => {
  it('defaults to headless', () => {
    delete process.env.JOBHUNT_BROWSER;
    expect(browserKind()).toBe('headless');
  });
  it('selects extension only on the exact value', () => {
    process.env.JOBHUNT_BROWSER = 'extension';
    expect(browserKind()).toBe('extension');
    process.env.JOBHUNT_BROWSER = 'Extension';
    expect(browserKind()).toBe('headless');
    delete process.env.JOBHUNT_BROWSER;
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/runtime/extension-selection.test.ts`
Expected: FAIL with "browserKind is not exported"

- [ ] **Step 3: Write minimal implementation**

In `src/runtime/activate.ts` add:

```ts
import { CdpExtensionBrowser } from '../browser/extension/browser.js';
import { createCdpTransport } from '../browser/extension/transport.js';

export type BrowserKind = 'headless' | 'extension';
export function browserKind(): BrowserKind {
  return process.env.JOBHUNT_BROWSER === 'extension' ? 'extension' : 'headless';
}
```

Replace line 114 with:

```ts
  const raw = browserKind() === 'extension'
    ? new CdpExtensionBrowser(createCdpTransport(opts.extensionBridge))
    : new PlaywrightBrowser(session, deps.config.artifactsDir, deps.now, deps.media);
```

Add `extensionBridge: ExtensionBridge` to the activate options type and pass it from the HTTP server startup. Keep the existing `session` variable and shutdown path unchanged; the extension path does not own a Chromium process.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/runtime/extension-selection.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/runtime/activate.ts tests/runtime/extension-selection.test.ts
git commit -m "feat: select extension browser by env"
```

---

### Task 9: Parity matrix and docs

**Files:**
- Create: `tests/browser/extension-parity.test.ts`
- Modify: `src/browser/guarded.ts` (export `BROWSER_METHODS`)
- Modify: `docs/wiki/Safety-Model.md`
- Modify: `docs/wiki/Outreach-Tools.md`
- Modify: `docs/wiki/Development.md`

**Interfaces:**
- Consumes: all tasks above.
- Produces: passing parity matrix for all 15 `Browser` methods and docs describing owned tab, native bridge and `JOBHUNT_BROWSER`.

- [ ] **Step 1: Write the failing test**

```ts
// tests/browser/extension-parity.test.ts
import { describe, expect, it } from 'vitest';
import { BROWSER_METHODS } from '../../src/browser/guarded.js';

const EXPECTED = [
  'info', 'ensure', 'searchPeople', 'resolveCompanyId', 'captureCompanyMedia', 'getProfile', 'checkRelationship',
  'searchJobs', 'sendInvite', 'sendMessage', 'readThread', 'readInboxList', 'closeOverlay', 'getJobDescription', 'isReady', 'getProfileContext',
];

describe('browser parity', () => {
  it('covers every Browser method', () => {
    expect([...BROWSER_METHODS].sort()).toEqual([...EXPECTED].sort());
  });
});
```

Add one `it` per `Browser` method in the same file using the scripted channel pattern from Tasks 6 and 7, asserting the method resolves with the same shape as its `PlaywrightBrowser` counterpart fixture in `tests/browser/`. Copy the fixture HTML from the existing test file for that method and feed it through `Runtime.evaluate` responses.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/browser/extension-parity.test.ts`
Expected: PASS for the method-name check, FAIL for at least one method-shape check until the matrix is filled.

- [ ] **Step 3: Write minimal implementation**

In `src/browser/guarded.ts` change `const BROWSER_METHODS = [` to `export const BROWSER_METHODS = [`.

Fill the matrix with one fixture-backed case per method. If a case fails, fix the owning task's implementation, not the test expectation.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/browser/extension-parity.test.ts`
Expected: PASS

- [ ] **Step 5: Update docs and commit**

```md
<!-- docs/wiki/Safety-Model.md, add under the safety line -->
The extension browser owns one Chrome tab in the `jobhunt` group. MCP reaches it through a native host and an authenticated local WebSocket. Approval, caps, quiet hours, recipient checks and the browser queue apply unchanged.
```

```md
<!-- docs/wiki/Outreach-Tools.md, add to Session and runtime row -->
`JOBHUNT_BROWSER=extension` selects the owned Chrome tab; default `headless` keeps the service-owned Chromium until parity is proven.
```

```md
<!-- docs/wiki/Development.md, add under setup -->
Load `extension/` unpacked once with Developer mode at `chrome://extensions`. `jobhunt bootstrap` installs the native host manifest and prints the extension path.
```

```bash
git add tests/browser/extension-parity.test.ts src/browser/guarded.ts docs/wiki/Safety-Model.md docs/wiki/Outreach-Tools.md docs/wiki/Development.md
git commit -m "test: prove extension browser parity"
```
