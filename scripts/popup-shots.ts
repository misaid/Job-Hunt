// Screenshots extension/popup.html across states and themes with a stubbed chrome.runtime.
// Usage: npx tsx scripts/popup-shots.ts [outDir]   (needs system chromium; set CHROMIUM_PATH to override)
import { createServer } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { chromium } from 'playwright';

const ROOT = join(process.cwd(), 'extension');
const OUT = process.argv[2] ?? join(process.cwd(), 'screenshots', 'popup');
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };

const ready = {
  nativeBridge: 'connected', ownedTab: 'open', ownedTabId: 100, debugger: 'attached', tabGroup: 'jobhunt',
  lastError: null, version: '1.0.0',
};
const summary = {
  goals: { applied: { value: 2, goal: 5 }, invites: { value: 15, goal: 15 }, messages: { value: 0, goal: 5 } },
  needsAttention: 3, repliesWaiting: 4, browserQueue: { holding: 'Claude', waiting: 2 },
};

interface Scenario { name: string; status: unknown; expand?: boolean; panel?: unknown }
const scenarios: Scenario[] = [
  { name: 'ready', status: { ...ready, summary } },
  { name: 'on-application', status: { ...ready, summary }, panel: { ats: 'Greenhouse', stage: 'Application form', fields: 14, mapped: 11, blocked: false, minimized: false } },
  { name: 'ready-expanded', status: { ...ready, summary }, expand: true },
  { name: 'ready-quiet', status: { ...ready, summary: { ...summary, goals: { applied: { value: 0, goal: 5 }, invites: { value: 0, goal: 15 }, messages: { value: 0, goal: 5 } }, needsAttention: 0, repliesWaiting: 0, browserQueue: { holding: null, waiting: 0 } } } },
  { name: 'reconnecting', status: { ...ready, nativeBridge: 'reconnecting', lastError: 'Native host disconnected; retrying…' } },
  { name: 'needs-attention', status: { ...ready, ownedTab: 'closed', debugger: 'detached', lastError: 'Cannot attach to tab: another debugger is attached', summary } },
];

const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent((req.url ?? '/').split('?')[0]!)).replace(/^\/+/, '') || 'popup.html';
  try {
    res.setHeader('content-type', TYPES[extname(path)] ?? 'application/octet-stream');
    res.end(readFileSync(join(ROOT, path)));
  } catch { res.statusCode = 404; res.end(); }
});
await new Promise<void>((r) => server.listen(0, r));
const port = (server.address() as { port: number }).port;

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium' });
for (const scheme of ['light', 'dark'] as const) {
  const ctx = await browser.newContext({ colorScheme: scheme, deviceScaleFactor: 2, viewport: { width: 360, height: 700 } });
  for (const s of scenarios) {
    const page = await ctx.newPage();
    // String script: tsx's function serialization injects helpers that don't exist in the page.
    await page.addInitScript(`window.chrome = { runtime: { sendMessage: async () => ({ ok: true, status: ${JSON.stringify(s.status)} }) }, tabs: { query: async () => [{ id: 1 }], sendMessage: async () => ({ ok: true, panel: ${JSON.stringify(s.panel ?? null)} }) } };`);
    await page.goto(`http://127.0.0.1:${port}/popup.html`);
    await page.waitForTimeout(700);
    if (s.expand && await page.$('#details-toggle')) { await page.click('#details-toggle'); await page.waitForTimeout(500); }
    await page.screenshot({ path: join(OUT, `${s.name}-${scheme}.png`), clip: { x: 0, y: 0, width: 360, height: await page.evaluate(() => document.body.scrollHeight) } });
    await page.close();
  }
  await ctx.close();
}
await browser.close();
server.close();
console.log(`wrote ${scenarios.length * 2} screenshots to ${OUT}`);
