/**
 * Captures the review-fix screenshots from a dashboard running against throwaway fake data.
 *   tsx scripts/review-screenshots/capture.ts <outDir> <label>
 * Run it in a checkout of the code under test (before: main; after: this branch), after `vite build`.
 * The "actions" are in-process fakes: no LinkedIn session, no browser automation of LinkedIn, no real data.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { loadConfig } from '../../src/config.js';
import { startDashboardServer, type DashboardServer } from '../../src/dashboard/server.js';
import type { DashboardActions } from '../../src/dashboard/actions.js';
import { writeTakeOverRequest } from '../../src/runtime/instance-lock.js';
import { openStore, seedDemo } from './seed.js';

const [outDir = 'screenshots/review-fixes', label = 'after'] = process.argv.slice(2);
const TOKEN = 'demo-token';
fs.mkdirSync(outDir, { recursive: true });

const VIEWPORTS = { desktop: { width: 1280, height: 860 }, mobile: { width: 390, height: 844 } } as const;
type ViewportName = keyof typeof VIEWPORTS;

async function startServer(opts: { seed: boolean; takeOver?: boolean }) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), `lmcp-shots-${label}-`));
  const store = openStore(dataDir);
  if (opts.seed) seedDemo(store);
  const reviewed = new Map<string, { personId: string; text: string }>();
  const actions: DashboardActions = {
    async readAndDraft(personId) {
      const p = store.getPerson(personId);
      const draft = `Thursday afternoon works well for me, ${p.name.split(' ')[0]}. Does 2pm suit you?`;
      return {
        messages: [
          { direction: 'out', text: 'Hi, I applied for the role and wanted to ask how the team works.' },
          { direction: 'in', text: 'Thanks for reaching out. What time works for you this week?' },
        ],
        sentiment: 'positive', draft,
        check: { ok: true, problems: [], charCount: draft.length, limit: 1900 },
      };
    },
    checkDraft: (_personId, text) => ({ ok: text.trim() !== '', problems: [], charCount: [...text].length, limit: 1900 }),
    async review(personId, text) {
      const p = store.getPerson(personId);
      const id = `apr_demo_${reviewed.size + 1}`;
      reviewed.set(id, { personId, text });
      return {
        approvalId: id, text, textHash: `hash-${id}`,
        recipient: { personId, name: p.name, profileUrl: p.profileUrl, mediaKey: null },
        checks: ['No [ ] < > { } characters or look-alikes', 'Not a repeat of an earlier message', 'Outside quiet hours and within sending limits', `Recipient: ${p.name}`],
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      };
    },
    async send({ approvalId, personId }) {
      const text = reviewed.get(approvalId)?.text ?? '';
      const row = store.listInteractions({ personId }).find((i) => i.campaignId);
      const sent = store.appendInteraction({ type: 'message_sent', personId, text, ...(row?.campaignId ? { campaignId: row.campaignId } : {}) });
      return { status: 'sent', interactionAt: sent.at };
    },
  };
  let server!: DashboardServer;
  if (opts.takeOver) writeTakeOverRequest(dataDir, { requesterPid: process.pid });
  server = await startDashboardServer({
    config: { ...loadConfig({ LINKEDIN_MCP_DATA_DIR: dataDir }), dataDir, statePath: path.join(dataDir, 'state.json') },
    token: TOKEN, port: 0, actions,
    ...(opts.takeOver ? { runtime: { shutdown: async () => { await server.close(); } } } : {}),
  });
  return { server, dataDir, base: `http://127.0.0.1:${server.port}/?t=${TOKEN}`, close: async () => { await server.close().catch(() => undefined); fs.rmSync(dataDir, { recursive: true, force: true }); } };
}

const log: string[] = [];
const note = (line: string): void => { log.push(line); console.log(line); };

async function newPage(browser: Browser, vp: ViewportName, scheme: 'light' | 'dark' = 'light'): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ viewport: VIEWPORTS[vp], colorScheme: scheme, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  return { ctx, page };
}
const shot = async (page: Page, name: string, vp: ViewportName, full = false): Promise<void> => {
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(outDir, `${name}-${label}-${vp}.png`), fullPage: full });
};
const tab = async (page: Page, name: string): Promise<void> => {
  await page.locator('nav button', { hasText: name }).first().click();
  await page.waitForTimeout(500);
};
const scenario = async (name: string, fn: () => Promise<void>): Promise<void> => {
  try { await fn(); note(`ok   ${name}`); } catch (err) { note(`FAIL ${name}: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`); }
};

async function main(): Promise<void> {
  const browser = await chromium.launch();
  const app = await startServer({ seed: true });
  const empty = await startServer({ seed: false });

  for (const vp of ['desktop', 'mobile'] as const) {
    await scenario(`board ${vp}`, async () => {
      const { ctx, page } = await newPage(browser, vp);
      await page.goto(app.base); await page.waitForSelector('[data-stage]');
      await shot(page, 'board', vp, vp === 'mobile');
      await ctx.close();
    });

    await scenario(`outreach queue ${vp}`, async () => {
      const { ctx, page } = await newPage(browser, vp);
      await page.goto(app.base); await tab(page, 'Outreach');
      await page.waitForSelector('text=Read thread and draft');
      await shot(page, 'outreach-queue', vp, vp === 'mobile');
      await ctx.close();
    });

    await scenario(`settings ${vp}`, async () => {
      const { ctx, page } = await newPage(browser, vp);
      await page.goto(app.base); await tab(page, 'Settings');
      await page.waitForSelector('text=Pacing caps');
      await shot(page, 'settings', vp, true);
      await ctx.close();
    });

    await scenario(`settings errors and cleared field ${vp}`, async () => {
      const { ctx, page } = await newPage(browser, vp);
      await page.goto(app.base); await tab(page, 'Settings');
      await page.waitForSelector('text=Pacing caps');
      await page.getByLabel('Invites per day', { exact: true }).fill('');
      await shot(page, 'settings-cleared-field', vp);
      await page.getByLabel('Invites per day', { exact: true }).fill('10');
      await page.getByLabel('Min delay (ms)').fill('99000');
      await page.getByRole('button', { name: 'Save settings' }).click();
      await page.waitForTimeout(700);
      await page.getByRole('button', { name: 'Save settings' }).scrollIntoViewIfNeeded();
      await shot(page, 'settings-error', vp);
      await ctx.close();
    });
  }

  await scenario('review dialog focus, send, refetch (desktop)', async () => {
    const { ctx, page } = await newPage(browser, 'desktop');
    await page.goto(app.base); await tab(page, 'Outreach');
    await page.getByRole('button', { name: 'Read thread and draft' }).click();
    const review = page.getByRole('button', { name: 'Review and send' });
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Review and send' && !(b as HTMLButtonElement).disabled));
    await review.click();
    await page.waitForSelector('[role=dialog]');
    await page.waitForTimeout(300);
    const focused = () => page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      const dialog = document.querySelector('[role=dialog]');
      return `${el?.tagName.toLowerCase()} "${(el?.textContent ?? '').trim().slice(0, 40)}" inside dialog: ${dialog?.contains(el) ?? false}`;
    });
    note(`focus after opening dialog: ${await focused()}`);
    await shot(page, 'review-dialog', 'desktop');
    for (let i = 0; i < 6; i += 1) await page.keyboard.press('Tab');
    note(`focus after 6 Tabs: ${await focused()}`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const openAfterEscape = (await page.locator('[role=dialog]').count()) > 0;
    note(`dialog open after Escape: ${openAfterEscape}`);
    // Where Escape did nothing, close it the long way so the rest of the walkthrough can continue.
    if (openAfterEscape) await page.getByRole('button', { name: 'Back to editing' }).click();
    await page.getByRole('button', { name: 'Review and send' }).click();
    await page.waitForSelector('[role=dialog]');
    await page.mouse.click(5, 5);
    await page.waitForTimeout(300);
    const openAfterBackdrop = (await page.locator('[role=dialog]').count()) > 0;
    note(`dialog open after backdrop click: ${openAfterBackdrop}`);
    if (openAfterBackdrop) await page.getByRole('button', { name: 'Back to editing' }).click();
    await page.getByRole('button', { name: 'Review and send' }).click();
    await page.waitForSelector('[role=dialog]');
    await page.getByRole('button', { name: /^Yes, send to/ }).click();
    await page.waitForTimeout(600); // inside the toast's 2.2s
    await shot(page, 'outreach-after-send', 'desktop');
    await ctx.close();
  });

  await scenario('mobile review + after send', async () => {
    const { ctx, page } = await newPage(browser, 'mobile');
    await page.goto(app.base); await tab(page, 'Outreach');
    await page.getByRole('button', { name: 'Read thread and draft' }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Review and send' && !(b as HTMLButtonElement).disabled));
    await page.getByRole('button', { name: 'Review and send' }).click();
    await page.waitForSelector('[role=dialog]');
    await shot(page, 'review-dialog', 'mobile');
    await ctx.close();
  });

  await scenario('skip everyone', async () => {
    const { ctx, page } = await newPage(browser, 'desktop');
    await page.goto(app.base); await tab(page, 'Outreach');
    for (let i = 0; i < 8; i += 1) {
      const skip = page.getByRole('button', { name: 'Skip', exact: true });
      if ((await skip.count()) === 0) break;
      await skip.click();
      await page.waitForTimeout(350);
    }
    await shot(page, 'outreach-skipped-all', 'desktop');
    await ctx.close();
  });

  await scenario('theme toggle, both themes', async () => {
    const cycle = async (page: Page, times: number): Promise<void> => {
      for (let i = 0; i < times; i += 1) { await page.locator('button[aria-label^="Theme:"]').click(); await page.waitForTimeout(150); }
    };
    // Manual Dark while the OS says light, and manual Light while the OS says dark.
    for (const [scheme, clicks, name] of [['light', 2, 'dark'], ['dark', 1, 'light']] as const) {
      const { ctx, page } = await newPage(browser, 'desktop', scheme);
      await page.goto(app.base); await tab(page, 'Campaigns');
      await page.waitForSelector('[data-campaign-card]');
      await cycle(page, clicks);
      await shot(page, `theme-manual-${name}-campaigns`, 'desktop');
      await tab(page, 'Settings');
      await page.waitForSelector('text=Pacing caps');
      await shot(page, `theme-manual-${name}-settings`, 'desktop');
      await ctx.close();
    }
  });

  await scenario('insights heatmap in both themes', async () => {
    for (const scheme of ['light', 'dark'] as const) {
      const { ctx, page } = await newPage(browser, 'desktop', scheme);
      await page.goto(app.base); await tab(page, 'Insights');
      await page.waitForSelector('text=Send-time heatmap');
      await page.locator('text=Send-time heatmap').scrollIntoViewIfNeeded();
      await shot(page, `insights-heatmap-${scheme}`, 'desktop');
      await ctx.close();
    }
  });

  await scenario('archive toast', async () => {
    const { ctx, page } = await newPage(browser, 'desktop');
    await page.goto(app.base); await tab(page, 'Campaigns');
    await page.waitForSelector('[data-campaign-card]');
    await page.locator('[data-archive-campaign]').first().click();
    await page.waitForTimeout(500);
    await shot(page, 'campaign-archive-toast', 'desktop');
    await ctx.close();
  });

  await scenario('loading, error, empty states', async () => {
    const { ctx, page } = await newPage(browser, 'desktop');
    await page.goto(app.base); await page.waitForSelector('[data-stage]');
    await page.route('**/api/campaigns*', async (route) => { await new Promise((r) => setTimeout(r, 4000)); await route.continue(); });
    await tab(page, 'Campaigns');
    await page.waitForTimeout(300);
    await shot(page, 'state-loading', 'desktop');
    await page.unroute('**/api/campaigns*');
    await page.route('**/api/people*', (route) => route.fulfill({ status: 500, body: 'database is locked' }));
    await tab(page, 'People');
    await page.waitForTimeout(700);
    await shot(page, 'state-error', 'desktop');
    await ctx.close();

    const e = await newPage(browser, 'desktop');
    await e.page.goto(empty.base); await tab(e.page, 'Insights');
    await e.page.waitForSelector('text=Send-time heatmap');
    await shot(e.page, 'state-empty-insights', 'desktop', true);
    await tab(e.page, 'Outreach');
    await shot(e.page, 'state-empty-outreach', 'desktop');
    await e.ctx.close();
  });

  await scenario('board job drawer archive does not blank the board', async () => {
    const { ctx, page } = await newPage(browser, 'desktop');
    await page.goto(app.base); await page.waitForSelector('[data-stage]');
    await page.getByRole('button', { name: 'List' }).click();
    await page.waitForTimeout(300);
    await page.getByText('Data Engineer', { exact: true }).first().click();
    await page.waitForSelector('[role=dialog]');
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: 'Archive job' }).click();
    await page.waitForTimeout(150);
    const loading = await page.locator('text=/^Loading/').count();
    note(`"Loading…" visible right after archiving from the drawer: ${loading > 0}`);
    await page.waitForTimeout(900);
    await shot(page, 'board-after-drawer-archive', 'desktop');
    await ctx.close();
  });

  await app.close(); await empty.close();

  // Last: it ends the dashboard's own server.
  for (const vp of ['desktop', 'mobile'] as const) {
    await scenario(`hand-over banner ${vp}`, async () => {
      const s = await startServer({ seed: true, takeOver: true });
      const { ctx, page } = await newPage(browser, vp);
      await page.goto(s.base); await tab(page, 'Settings');
      await page.waitForSelector('text=Pacing caps');
      await page.waitForSelector('[data-takeover]', { timeout: 12000 });
      await page.mouse.wheel(0, 900);
      await page.waitForTimeout(400);
      await shot(page, 'handover-banner-scrolled', vp);
      if (vp === 'desktop') {
        await page.getByRole('button', { name: 'Hand over', exact: true }).click();
        await page.waitForTimeout(500);
        await shot(page, 'handover-after-click', vp);
        const confirm = page.getByRole('button', { name: 'Yes, hand over' });
        if ((await confirm.count()) > 0) await confirm.click();
        await page.waitForTimeout(13000);
        await shot(page, 'handover-ended', vp);
      }
      await ctx.close(); await s.close();
    });
  }

  await browser.close();
  fs.writeFileSync(path.join(outDir, `log-${label}.txt`), `${log.join('\n')}\n`);
}

main().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
