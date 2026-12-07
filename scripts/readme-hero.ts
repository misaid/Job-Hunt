/**
 * Builds the README hero image: the desktop Board in a window, with the phone Chat answer overlapping its corner. Runs the dashboard on the
 * throwaway demo data and a seeded chat, so no LinkedIn session, no OpenRouter key and no real data is involved.
 *   npx vite build && npx tsx scripts/readme-hero.ts [outFile] [rawDir]
 * README_SCREENS=1 also rewrites the dashboard shots the README and wiki use (board, outreach, campaigns, people, insights, settings, board-dark, outreach-phone) beside it.
 * Writes the dark image to outFile and the light one beside it as <name>-light.png. Defaults: docs/images/hero.png; raw captures go to rawDir only when it is given.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { loadConfig } from '../src/config.js';
import { writeChatConfig, writeChatKey } from '../src/agent/chat/config.js';
import { appendTurns, createChat, type StoredTurn } from '../src/agent/chat/store.js';
import { startDashboardServer } from '../src/dashboard/server.js';
import type { ChatHost } from '../src/dashboard/chat-api.js';
import type { DashboardActions } from '../src/dashboard/actions.js';
import { companyMediaKey, mediaFileFor } from '../src/media/paths.js';
import { openStore, seedDemo } from './review-screenshots/seed.js';

const [outFile = 'docs/images/hero.png', rawDir] = process.argv.slice(2);
const TOKEN = 'demo-token';

const PHONE = { width: 390, height: 800 };
const SCALE = 0.95;
const DESKTOP = { width: 1300, height: 914 };
// The window nearly fills the canvas and the phone overlaps its bottom-right corner, on a transparent background.
const CANVAS = { width: 1720, height: 1176 };
const WIN = { left: 38, top: 38, width: 1473, height: 1036 };

const PROMPT = 'Looking at the jobs I have applied for, which certifications and languages would put me ahead?';
const ANSWER = `Four things keep showing up across your applications, and none are on your profile yet:

| Learn | Type | Asked in |
|---|---|---|
| **AWS Data Engineer** | Cert | 3 of 4 |
| **Terraform Associate** | Cert | 2 of 4 |
| **Scala** | Language | 2 of 4 |
| **Go** | Language | 2 of 4 |`;

/** One saved chat on the throwaway data dir: the prompt, six tool calls, and a table answer. Nothing here talks to a model. */
function seedChat(dataDir: string): void {
  writeChatKey(dataDir, 'sk-or-v1-demo-demo-demo-demo');
  writeChatConfig(dataDir, { model: 'anthropic/claude-sonnet-5.5' });
  const now = Date.now();
  const chat = createChat(dataDir, new Date(now - 6 * 60_000));
  const askedAt = new Date(now - 4 * 60_000);
  const answeredAt = new Date(askedAt.getTime() + 137_000);
  const jobs = [
    { id: 'job_hooli', title: 'Data Engineer', company: 'Hooli', fit: 84 },
    { id: 'job_piper', title: 'Analytics Engineer', company: 'Pied Piper', fit: 79 },
    { id: 'job_stark', title: 'Platform Engineer', company: 'Stark Industries', fit: 72 },
    { id: 'job_wayne', title: 'Senior Data Engineer', company: 'Wayne Enterprises', fit: 77 },
  ];
  const runId = 'r_00000000000000aa';
  const call = (id: string, name: string, args: unknown, text: string, ms: number): StoredTurn['events'] => [
    { type: 'tool_call', id, name, args },
    { type: 'tool_result', id, name, ok: true, text, ms },
  ];
  const events: StoredTurn['events'] = [
    { type: 'step', n: 1 },
    ...call('c1', 'list_jobs', { status: 'applied' }, JSON.stringify({ jobs: jobs.map(({ fit: _fit, ...j }) => ({ ...j, location: 'Remote' })) }), 310),
    ...call('c2', 'get_my_profile', {}, JSON.stringify({ headline: 'Data engineer', skills: ['Python', 'SQL', 'Postgres'] }), 120),
    { type: 'step', n: 2 },
    ...jobs.flatMap((j, i) => call(`g${i}`, 'get_job', { id: j.id }, JSON.stringify({ job: { id: j.id, title: j.title, company: j.company, location: 'Remote' }, fit: j.fit }), 240 + i * 30)),
    { type: 'step', n: 3 },
    { type: 'text', text: ANSWER },
    { type: 'finish', summary: { runId, stop: 'done', steps: 3, spendUsd: 0.04, spendEstimated: false, promptTokens: 21400, completionTokens: 910 } },
  ];
  appendTurns(dataDir, chat.id, [
    { id: 't_user', at: askedAt.toISOString(), role: 'user', text: PROMPT, events: [], modelMessages: [] },
    { id: 't_assistant', at: answeredAt.toISOString(), role: 'assistant', text: ANSWER, events, run: { runId, stop: 'done', steps: 3, spendUsd: 0.04, spendEstimated: false, promptTokens: 21400, completionTokens: 910 }, modelMessages: [] },
  ], answeredAt);
}

// The shots never send anything, so the actions only need to exist.
const makeActions = (store: ReturnType<typeof openStore>): DashboardActions => ({
  async readAndDraft(personId) {
    const first = store.getPerson(personId).name.split(' ')[0] ?? 'there';
    const draft = `Thursday afternoon works well for me, ${first}. Does 2pm suit you?`;
    return {
      messages: [
        { direction: 'out', text: 'Hi, I applied for the role and wanted to ask how the team works.' },
        { direction: 'in', text: 'Thanks for reaching out. What time works for you this week?' },
      ],
      sentiment: 'positive', draft, humanized: true,
      check: { ok: true, problems: [], charCount: [...draft].length, limit: 1900 },
    };
  },
  checkDraft: (_id, text) => ({ ok: text.trim() !== '', problems: [], charCount: [...text].length, limit: 1900 }),
  async review() { throw new Error('not used'); },
  async send() { throw new Error('not used'); },
});

/** Original logo marks for the invented demo companies: a colour tile and one simple shape each, so no real brand appears. */
const LOGOS: Record<string, { bg: string; mark: string }> = {
  'Acme Robotics': { bg: '#ef4444', mark: '<rect x="30" y="34" width="68" height="52" rx="14" fill="#fff"/><circle cx="50" cy="60" r="8" fill="#ef4444"/><circle cx="78" cy="60" r="8" fill="#ef4444"/><rect x="60" y="18" width="8" height="18" fill="#fff"/>' },
  Globex: { bg: '#0ea5e9', mark: '<circle cx="64" cy="64" r="36" fill="none" stroke="#fff" stroke-width="8"/><ellipse cx="64" cy="64" rx="15" ry="36" fill="none" stroke="#fff" stroke-width="6"/><rect x="28" y="60" width="72" height="8" fill="#fff"/>' },
  Initech: { bg: '#6366f1', mark: '<rect x="34" y="34" width="14" height="60" rx="4" fill="#fff"/><path d="M60 94V34h12l22 36V34h0v60H82L60 58z" fill="#fff" opacity=".92"/>' },
  'Umbrella Labs': { bg: '#a855f7', mark: '<path d="M26 66a38 38 0 0 1 76 0z" fill="#fff"/><rect x="61" y="66" width="6" height="26" fill="#fff"/><path d="M67 92a8 8 0 0 1-16 0" fill="none" stroke="#fff" stroke-width="6"/>' },
  Hooli: { bg: '#22c55e', mark: '<path d="M64 24l34 20v40L64 104 30 84V44z" fill="none" stroke="#fff" stroke-width="9" stroke-linejoin="round"/><circle cx="64" cy="64" r="11" fill="#fff"/>' },
  'Pied Piper': { bg: '#14b8a6', mark: '<path d="M30 78c14-30 28 14 42-16s20 6 26-8" fill="none" stroke="#fff" stroke-width="10" stroke-linecap="round"/><circle cx="98" cy="54" r="7" fill="#fff"/>' },
  'Stark Industries': { bg: '#f59e0b', mark: '<polygon points="64,22 100,44 100,84 64,106 28,84 28,44" fill="none" stroke="#fff" stroke-width="8"/><polygon points="64,44 82,54 82,74 64,84 46,74 46,54" fill="#fff"/>' },
  'Wayne Enterprises': { bg: '#334155', mark: '<path d="M24 50l20 34 20-34 20 34 20-34" fill="none" stroke="#fff" stroke-width="10" stroke-linejoin="round" stroke-linecap="round"/>' },
  Cyberdyne: { bg: '#ec4899', mark: '<rect x="30" y="30" width="68" height="68" rx="10" fill="none" stroke="#fff" stroke-width="8"/><rect x="48" y="48" width="32" height="32" rx="4" fill="#fff"/><rect x="60" y="14" width="8" height="16" fill="#fff"/><rect x="60" y="98" width="8" height="16" fill="#fff"/>' },
  Soylent: { bg: '#84cc16', mark: '<path d="M64 22c26 22 30 44 0 84-30-40-26-62 0-84z" fill="#fff"/><path d="M64 48v50" stroke="#84cc16" stroke-width="6"/>' },
};

/** Renders each logo to media/companies/<key>.png in the data dir and registers it, the way a captured company page would. */
async function seedLogos(browser: Browser, store: ReturnType<typeof openStore>, dataDir: string): Promise<void> {
  const ctx = await browser.newContext({ viewport: { width: 128, height: 128 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  for (const [company, logo] of Object.entries(LOGOS)) {
    await page.setContent(`<body style="margin:0;background:transparent"><svg width="128" height="128" viewBox="0 0 128 128"><rect width="128" height="128" rx="28" fill="${logo.bg}"/>${logo.mark}</svg></body>`);
    const key = companyMediaKey(company);
    const file = mediaFileFor('company', key);
    fs.mkdirSync(path.dirname(path.join(dataDir, file)), { recursive: true });
    fs.writeFileSync(path.join(dataDir, file), await page.screenshot({ omitBackground: true }));
    store.upsertMedia({ kind: 'company', key, file, source: 'company_page' });
  }
  await ctx.close();
}

type Scheme = 'dark' | 'light';

async function shoot(browser: Browser, base: string, tab: string, scheme: Scheme, prep?: (page: Page) => Promise<void>): Promise<{ png: Buffer; bg: string }> {
  const ctx = await browser.newContext({ viewport: PHONE, colorScheme: scheme, deviceScaleFactor: 3, hasTouch: true, isMobile: true });
  const page: Page = await ctx.newPage();
  // The README says "Job Hunt", so the screenshots turn the Profanity & Slur Filter off.
  await page.addInitScript(() => { try { localStorage.setItem('jh-profanity-filter', 'off'); } catch { /* ignore */ } });
  await page.goto(base);
  await page.waitForSelector('[data-stage]', { state: 'attached' });
  await page.locator('nav[aria-label="Sections"] button', { hasText: tab }).first().evaluate((el) => (el as HTMLElement).click());
  await page.waitForTimeout(500);
  if (prep) await prep(page);
  await page.waitForTimeout(700);
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const png = await page.screenshot();
  await ctx.close();
  return { png, bg };
}

async function shootDesktop(browser: Browser, base: string, scheme: Scheme): Promise<{ png: Buffer; bg: string }> {
  const ctx = await browser.newContext({ viewport: DESKTOP, colorScheme: scheme, deviceScaleFactor: 2 });
  const page: Page = await ctx.newPage();
  // The README says "Job Hunt", so the screenshots turn the Profanity & Slur Filter off.
  await page.addInitScript(() => { try { localStorage.setItem('jh-profanity-filter', 'off'); } catch { /* ignore */ } });
  await page.goto(base);
  await page.waitForSelector('[data-stage]', { state: 'attached' });
  await page.waitForTimeout(1200);
  // Fixed floating controls (the chat launcher) would peek out beside the phone, so the desktop shot leaves them out.
  await page.evaluate(() => {
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      if (getComputedStyle(el).position === 'fixed' && el.getBoundingClientRect().width < 120) el.style.display = 'none';
    }
  });
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const png = await page.screenshot();
  await ctx.close();
  return { png, bg };
}

/** Viewport heights per tab. Short pages get a short frame so the screenshot has no empty band under the content; the rest share 700 so the README grid lines up. */
const SHOT_HEIGHT: Record<string, number> = { People: 640, Settings: 1060 };

/** The light desktop shots the README and wiki use, plus a dark Board and a phone Outreach. Opt in with README_SCREENS=1; they land in docs/images beside the hero. */
async function shootScreens(browser: Browser, base: string, dir: string): Promise<void> {
  const shots: { tab: string; file: string; scheme: Scheme; phone?: boolean }[] = [
    { tab: 'Board', file: 'board', scheme: 'light' }, { tab: 'Outreach', file: 'outreach', scheme: 'light' },
    { tab: 'Campaigns', file: 'campaigns', scheme: 'light' }, { tab: 'People', file: 'people', scheme: 'light' },
    { tab: 'Insights', file: 'insights', scheme: 'light' }, { tab: 'Settings', file: 'settings', scheme: 'light' },
    { tab: 'Board', file: 'board-dark', scheme: 'dark' }, { tab: 'Outreach', file: 'outreach-phone', scheme: 'light', phone: true },
  ];
  for (const shot of shots) {
    const ctx = await browser.newContext(shot.phone
      ? { viewport: PHONE, colorScheme: shot.scheme, deviceScaleFactor: 3, hasTouch: true, isMobile: true }
      : { viewport: { width: 1360, height: SHOT_HEIGHT[shot.tab] ?? 700 }, colorScheme: shot.scheme, deviceScaleFactor: 2 });
    const page: Page = await ctx.newPage();
    await page.addInitScript(() => { try { localStorage.setItem('jh-profanity-filter', 'off'); } catch { /* ignore */ } });
    await page.goto(base);
    await page.waitForSelector('[data-stage]', { state: 'attached' });
    await page.locator('nav[aria-label="Sections"] button', { hasText: shot.tab }).first().evaluate((el) => (el as HTMLElement).click());
    await page.waitForTimeout(2200);
    // Settings opens on Limits, where the demo key shows as not working; Themes is the pane worth showing.
    if (shot.tab === 'Settings') {
      await page.getByRole('tab', { name: 'Themes' }).or(page.getByRole('button', { name: 'Themes', exact: true })).first().click();
      await page.waitForTimeout(800);
    }
    await page.evaluate(() => {
      for (const el of document.querySelectorAll<HTMLElement>('body *')) {
        if (getComputedStyle(el).position === 'fixed' && el.getBoundingClientRect().width < 120) el.style.display = 'none';
      }
    });
    fs.writeFileSync(path.join(dir, `${shot.file}.png`), await page.screenshot());
    await ctx.close();
  }
}

/** Opens the saved chat from the drawer and waits for its answer, folded trace and table. */
async function openSavedChat(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Chats' }).first().click();
  await page.locator('#chat-side button', { hasText: PROMPT.slice(0, 20) }).first().click();
  await page.waitForSelector('[data-role="assistant"] table');
}

const dataUri = (png: Buffer): string => `data:image/png;base64,${png.toString('base64')}`;

async function main(): Promise<void> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-hero-'));
  const store = openStore(dataDir);
  seedDemo(store);
  seedChat(dataDir);
  const config = { ...loadConfig({ LINKEDIN_MCP_DATA_DIR: dataDir }), dataDir, statePath: path.join(dataDir, 'state.json') };
  // The chat routes only read the saved chat here, so the host needs the config and a clock, not a live agent.
  const chatHost = { deps: { config, now: () => new Date() } } as unknown as ChatHost;
  const server = await startDashboardServer({ config, token: TOKEN, port: 0, actions: makeActions(store), chat: chatHost });
  const base = `http://127.0.0.1:${server.port}/?t=${TOKEN}`;
  const browser = await chromium.launch();
  try {
    await seedLogos(browser, store, dataDir);
    if (process.env.README_SCREENS === '1') await shootScreens(browser, base, path.dirname(outFile));
    for (const scheme of ['dark', 'light'] as const) {
    const file = scheme === 'dark' ? outFile : outFile.replace(/(\.png)$/, '-light$1');
    const board = await shootDesktop(browser, base, scheme);
    const chat = await shoot(browser, base, 'Chat', scheme, openSavedChat);
    if (rawDir) {
      fs.mkdirSync(rawDir, { recursive: true });
      fs.writeFileSync(path.join(rawDir, `board-${scheme}.png`), board.png);
      fs.writeFileSync(path.join(rawDir, `chat-${scheme}.png`), chat.png);
    }
    const ink = scheme === 'dark' ? '#fff' : '#000';
    const edge = scheme === 'dark' ? '#34343a' : '#d4d4d8';

    const bezel = 13;
    const statusH = 48;
    const outer = { w: PHONE.width + bezel * 2, h: PHONE.height + statusH + bezel * 2 };
    const phoneLeft = CANVAS.width - 38 - Math.round(outer.w * SCALE);
    const phoneTop = WIN.top + WIN.height + 63 - Math.round(outer.h * SCALE);
    const html = `<!doctype html><meta charset="utf-8"><style>
      html,body{margin:0;width:${CANVAS.width}px;height:${CANVAS.height}px;overflow:hidden;background:transparent}
      .win{position:absolute;left:${WIN.left}px;top:${WIN.top}px;width:${WIN.width}px;height:${WIN.height}px;border-radius:22px;overflow:hidden;background:${board.bg};
        box-shadow:0 0 0 1px ${edge},0 10px 30px rgba(0,0,0,.18)}
      .win img{display:block;width:${WIN.width}px;height:${WIN.height}px}
      .phone{position:absolute;left:${phoneLeft}px;top:${phoneTop}px;width:${outer.w}px;height:${outer.h}px;transform:scale(${SCALE});transform-origin:0 0;
        box-sizing:border-box;padding:${bezel}px;border-radius:66px;background:#0b0b0c;
        box-shadow:0 0 0 3px #3a3a3d,0 0 0 5px #111,0 10px 30px rgba(0,0,0,.25)}
      .screen{position:relative;width:${PHONE.width}px;height:${PHONE.height + statusH}px;border-radius:54px;overflow:hidden}
      .screen img{position:absolute;left:0;top:${statusH}px;width:${PHONE.width}px;height:${PHONE.height}px;display:block}
      .status{position:absolute;left:0;right:0;top:0;height:${statusH}px;color:${ink};font:600 17px/1 -apple-system,'SF Pro Text',Inter,system-ui,sans-serif}
      .status .t{position:absolute;left:40px;top:17px}
      .status .r{position:absolute;right:30px;top:17px;display:flex;gap:6px;align-items:center}
      .island{position:absolute;left:50%;top:11px;width:120px;height:34px;margin-left:-60px;border-radius:20px;background:#000}
      .bar{display:inline-block;width:3px;background:${ink};border-radius:1px;margin-right:2px}
      .batt{width:26px;height:13px;border:1.5px solid #888;border-radius:4px;position:relative}
      .batt i{position:absolute;inset:1.5px;background:${ink};border-radius:2px}
    </style>
    <div class="win"><img src="${dataUri(board.png)}"></div>
    <div class="phone"><div class="screen" style="background:${chat.bg}">
      <img src="${dataUri(chat.png)}">
      <div class="status"><span class="t">9:41</span><div class="island"></div>
        <span class="r"><span><i class="bar" style="height:5px"></i><i class="bar" style="height:8px"></i><i class="bar" style="height:11px"></i><i class="bar" style="height:14px"></i></span><span class="batt"><i></i></span></span></div>
    </div></div>`;
    const ctx = await browser.newContext({ viewport: CANVAS, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await page.setContent(html);
    await page.waitForTimeout(400);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await page.screenshot({ path: file, omitBackground: true });
    await ctx.close();
    console.log(`wrote ${file}`);
    }
  } finally {
    await browser.close();
    await server.close().catch(() => undefined);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
