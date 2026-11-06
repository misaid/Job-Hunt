/**
 * Screenshots and diagrams for the central Tailnet MCP PR.
 *   npm run build:web && tsx scripts/review-screenshots/central-tailnet.ts [outDir]
 * The dashboard runs against a throwaway data dir (state.db seeded through the store's own methods);
 * nothing reads a real data dir or touches LinkedIn. The diagrams are HTML rendered by Playwright.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { loadConfig } from '../../src/config.js';
import { startDashboardServer } from '../../src/dashboard/server.js';
import { SqliteStateStore } from '../../src/store/sqlite-state.js';
import { Store } from '../../src/store/repository.js';
import { deniedTools } from '../../src/http/policy.js';
import { seedDemo } from './seed.js';

const outDir = process.argv[2] ?? 'screenshots/central-tailnet';
const TOKEN = 'demo-token';
fs.mkdirSync(outDir, { recursive: true });

function seed(dataDir: string, withNotifications: boolean): void {
  let clock = new Date();
  const sqlite = new SqliteStateStore(path.join(dataDir, 'state.db'), () => clock);
  const store = new Store({ stateFile: sqlite, now: () => clock });
  seedDemo(store);
  if (withNotifications) {
    const at = (minutesAgo: number) => { clock = new Date(Date.now() - minutesAgo * 60_000); };
    const note = (routine: 'draft_generation' | 'connection_review' | 'reply_review', message: string, minutesAgo: number) => {
      at(minutesAgo + 1);
      const task = store.createTask({
        routine, schedule: { kind: 'daily', hour: 8, minute: 30, weekdaysOnly: true }, createdBy: 'muse',
        ...(routine === 'reply_review' ? { acknowledgedSideEffects: ['marks_thread_read' as const] } : {}),
      });
      const run = store.startRun({ taskId: task.id, idempotencyKey: `${task.id}:demo` });
      store.finishRun(run.id, { status: 'succeeded', summary: message });
      at(minutesAgo);
      store.addNotification({ message, taskRunId: run.id });
    };
    note('reply_review', '1 reply needs your review', 190);
    note('connection_review', '2 new connections accepted', 75);
    note('draft_generation', '3 drafts are ready for your review', 12);
  }
  clock = new Date();
  sqlite.close();
}

async function start(withNotifications: boolean) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-central-'));
  seed(dataDir, withNotifications);
  const server = await startDashboardServer({ config: loadConfig({ LINKEDIN_MCP_DATA_DIR: dataDir }), token: TOKEN, port: 0 });
  return { base: `http://127.0.0.1:${server.port}/?t=${TOKEN}`, close: async () => { await server.close().catch(() => undefined); fs.rmSync(dataDir, { recursive: true, force: true }); } };
}

const VP = { desktop: { width: 1280, height: 720 }, mobile: { width: 375, height: 760 } } as const;

async function outreach(browser: Browser, base: string, vp: keyof typeof VP, scheme: 'light' | 'dark', name: string, after?: (p: Page) => Promise<void>): Promise<void> {
  const ctx = await browser.newContext({ viewport: VP[vp], colorScheme: scheme, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(base);
  await page.locator('nav button', { hasText: 'Outreach' }).first().click();
  await page.waitForSelector('text=Read thread and draft');
  await page.waitForTimeout(500);
  if (after) await after(page);
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(outDir, `${name}.png`) });
  await ctx.close();
  console.log('ok', name);
}

const css = `
*{box-sizing:border-box}body{margin:0;background:#f7f8fa;color:#1c2430;font:15px/1.4 system-ui,'Inter','Segoe UI',sans-serif}
.wrap{padding:36px 40px}h1{font-size:22px;margin:0 0 4px}.sub{color:#5b6674;margin:0 0 24px;font-size:14px}
.box{background:#fff;border:1.5px solid #cfd6df;border-radius:12px;padding:14px 16px}
.chip{display:inline-block;font:12px ui-monospace,monospace;background:#e8f0fe;color:#1a4fb4;border-radius:999px;padding:3px 10px;margin-top:8px}
.chip.muse{background:#fdeede;color:#a3500c}
`;

async function diagrams(browser: Browser): Promise<void> {
  const arch = `<style>${css}
  .grid{display:grid;grid-template-columns:270px 60px 290px 60px 1fr;align-items:center;gap:0}
  .col{display:flex;flex-direction:column;gap:16px}
  .client b{display:block;font-size:16px}.client span{color:#5b6674;font-size:13px}
  .arrow{text-align:center;font-size:28px;color:#6b7686}
  .mid .box{text-align:center;border-color:#2563eb;background:#eff5ff}
  .mid .box.l{border-color:#0f766e;background:#ecfdf8;margin-top:18px}.mid b{font-size:15px}
  .svc{border:2.5px solid #1c2430;border-radius:16px;padding:18px;background:#fff}.svc h3{margin:0 0 12px;font-size:17px}
  .svc .box{margin-bottom:10px;padding:10px 14px;background:#f7f8fa}.svc .box:last-child{margin-bottom:0}.svc .box.g{border-color:#b45309;background:#fff8ee}
  .notes{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:26px}
  .n{border-left:4px solid #0f766e;background:#fff;border-radius:6px;padding:10px 14px;font-weight:600;box-shadow:0 0 0 1px #e3e8ee}
  .n.w{border-color:#b45309}.n.r{border-color:#b91c1c}
  .lbl{font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#5b6674;margin-bottom:8px;font-weight:700}
  </style><div class="wrap"><h1>Central Tailnet MCP service</h1><p class="sub">One desktop process owns the browser and the state; every client reaches it over the tailnet.</p>
  <div class="grid"><div class="col"><div class="lbl">Clients</div>
   <div class="box client"><b>Claude (laptop)</b><span>Streamable HTTP, /mcp</span><br><span class="chip">Bearer token: claude</span></div>
   <div class="box client"><b>Codex (laptop)</b><span>Streamable HTTP, /mcp</span><br><span class="chip">Bearer token: codex</span></div>
   <div class="box client"><b>Muse (cloud personal app)</b><span>Streamable HTTP, /mcp</span><br><span class="chip muse">Bearer token: muse</span></div></div>
  <div class="arrow">&rarr;</div>
  <div class="col mid"><div class="box"><b>Tailscale Serve</b><br>(tailnet-only HTTPS)</div><div class="arrow" style="transform:rotate(90deg)">&rarr;</div><div class="box l"><b>127.0.0.1:8788</b><br>/mcp (loopback only)</div></div>
  <div class="arrow">&rarr;</div>
  <div class="svc"><h3>Desktop service</h3>
   <div class="box">SQLite <b>state.db</b> (WAL)</div><div class="box">Scheduler <small>(read/draft-only routines)</small></div><div class="box">Notifications</div>
   <div class="box g">One guarded browser profile <b>(LinkedIn)</b></div><div class="box">Audit log</div></div></div>
  <div class="notes"><div class="n">No public endpoint</div><div class="n w">Muse cannot send / export / use session tools</div><div class="n r">Every send needs fresh human approval</div></div></div>`;

  const denied = ['send_message', 'send_connection_request', 'export_data', 'import_data', 'auth_status', 'close_overlay', 'capture_media', 'update_settings'];
  const actual = [...deniedTools('muse')].filter((t) => t !== 'take_over').sort();
  if (JSON.stringify(actual) !== JSON.stringify([...denied].sort())) throw new Error(`policy drifted: ${actual.join(',')}`);
  if (deniedTools('claude').size !== 1 || deniedTools('codex').size !== 1) throw new Error('claude/codex deny list drifted');
  const routines: [string, string][] = [
    ['connection_review', 'Checks up to 10 pending invitations, notifies about new acceptances'],
    ['reply_review', 'Reads up to 10 threads with new replies; needs acknowledging marks_thread_read'],
    ['follow_up_review', 'Lists due follow-ups; no browser work'],
    ['daily_briefing', 'Pacing, pending approvals, active tasks, failed or delayed runs'],
    ['draft_generation', 'Drafts first messages and due follow-ups (max 5) as approvals'],
  ];
  const policy = `<style>${css}
  .two{display:grid;grid-template-columns:1fr 1fr;gap:28px}h2{font-size:17px;margin:0 0 12px}
  table{width:100%;border-collapse:collapse;background:#fff;border:1.5px solid #cfd6df;border-radius:12px;overflow:hidden;font-size:14px}
  th,td{padding:9px 12px;text-align:left;border-bottom:1px solid #e3e8ee;vertical-align:top}th{background:#eef1f5;font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:#46505e}
  tr:last-child td{border-bottom:0}code{font:13px ui-monospace,monospace}.ok{color:#0f766e;font-weight:700}.no{color:#b91c1c;font-weight:700}
  .tag{display:inline-block;background:#e6f6f1;color:#0f766e;border-radius:999px;padding:2px 9px;font-size:12px;font-weight:700;white-space:nowrap}
  .foot{margin-top:18px;color:#5b6674;font-size:13px}</style>
  <div class="wrap"><h1>Client tool policy and scheduled routines</h1><p class="sub">From src/http/policy.ts and docs/connect/muse.md. take_over is never offered to any HTTP client.</p>
  <div class="two"><div><h2>Tool access per client</h2><table><tr><th>Client</th><th>Access</th></tr>
   <tr><td><b>claude</b>, <b>codex</b></td><td><span class="ok">All tools</span> except <code>take_over</code></td></tr>
   <tr><td><b>muse</b></td><td><span class="ok">Read, brief, draft, schedule</span><br><span class="no">Also denied:</span><br>${denied.map((d) => `<code>${d}</code>`).join('<br>')}</td></tr></table></div>
  <div><h2>Scheduled routines</h2><table><tr><th>Routine</th><th>What a run does</th><th>Sends?</th></tr>
   ${routines.map(([n, d]) => `<tr><td><code>${n}</code></td><td>${d}</td><td><span class="tag">read/draft-only, never sends</span></td></tr>`).join('')}</table></div></div>
  <p class="foot">Nothing is scheduled by default; one enabled task per routine. Every send needs a fresh approval and the owner's go-ahead.</p></div>`;

  for (const [name, html, width, height] of [['architecture-central-service', arch, 1400, 640], ['client-policy-and-routines', policy, 1400, 600]] as const) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    await page.setContent(html);
    await page.screenshot({ path: path.join(outDir, `${name}.png`), fullPage: true });
    await page.close();
    console.log('ok', name);
  }
}

async function main(): Promise<void> {
  const browser = await chromium.launch();
  const app = await start(true);
  const empty = await start(false);
  for (const vp of ['desktop', 'mobile'] as const) {
    for (const scheme of ['light', 'dark'] as const) {
      await outreach(browser, app.base, vp, scheme, `notifications-strip-${vp}-${scheme}`);
    }
  }
  await outreach(browser, empty.base, 'desktop', 'light', 'outreach-no-notifications-desktop-light');
  await outreach(browser, app.base, 'desktop', 'light', 'notifications-strip-after-dismiss-desktop-light', async (page) => {
    await page.getByRole('button', { name: 'Dismiss' }).nth(1).click();
    await page.waitForFunction(() => document.querySelectorAll('section[aria-label="Review needed"] li').length === 2);
  });
  await diagrams(browser);
  await browser.close();
  await app.close(); await empty.close();
}
main().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
