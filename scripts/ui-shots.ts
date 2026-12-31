/**
 * Screenshots every dashboard page (light, dark, phone) on throwaway demo data.
 *   npx vite build && npx tsx scripts/ui-shots.ts [outDir]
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

const TOKEN = 'demo-token';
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


async function openSavedChat(page: Page): Promise<void> {
  const toggle = page.getByRole('button', { name: 'Chats' }).first();
  if (await toggle.isVisible()) await toggle.click();
  await page.locator('#chat-side button', { hasText: PROMPT.slice(0, 20) }).first().click();
  await page.waitForSelector('[data-role="assistant"] table');
}

const outDir = process.argv[2] ?? 'shots/current';
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

type Shot = { name: string; hash: string; prep?: (page: Page) => Promise<void> };
const click = (name: string | RegExp) => async (page: Page): Promise<void> => {
  await page.getByRole('tab', { name }).or(page.getByRole('button', { name })).first().click();
};

async function main(): Promise<void> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-shots-'));
  const store = openStore(dataDir);
  seedDemo(store);
  seedChat(dataDir);
  const config = { ...loadConfig({ JOBHUNT_DATA_DIR: dataDir, JOBHUNT_DIR: path.join(dataDir, 'files') }), dataDir };
  fs.mkdirSync(config.jobhuntDir, { recursive: true });
  fs.writeFileSync(path.join(config.jobhuntDir, 'profile.md'), '# Profile\nData engineer. Python, SQL, Spark, Airflow.\n');
  fs.writeFileSync(path.join(config.jobhuntDir, 'preferences.md'), '# Preferences\nRemote data engineering roles.\n');
  const chatHost = { deps: { config, now: () => new Date() } } as unknown as ChatHost;
  const server = await startDashboardServer({ config, token: TOKEN, port: 0, actions: makeActions(store), chat: chatHost });
  const base = `http://127.0.0.1:${server.port}/?t=${TOKEN}`;
  const browser = await chromium.launch();
  const campaign = store.listCampaigns()[0]!;
  const person = store.listPeople().find((p) => p.name === 'Dana Reed')!;
  const shots: Shot[] = [
    { name: 'board', hash: 'board' },
    { name: 'board-job', hash: 'board', prep: async (p) => { await p.locator('main').getByText('Data Engineer', { exact: true }).first().click({ force: true }); } },
    { name: 'outreach', hash: 'outreach' },
    { name: 'campaigns', hash: 'campaigns' },
    { name: 'campaign-detail', hash: `campaigns/${campaign.id}` },
    { name: 'people', hash: 'people' },
    { name: 'person-detail', hash: `people/${person.id}` },
    { name: 'insights', hash: 'insights' },
    { name: 'chat-empty', hash: 'chat' },
    { name: 'chat-thread', hash: 'chat', prep: openSavedChat },
    { name: 'settings-limits', hash: 'settings' },
    { name: 'settings-prompts', hash: 'settings', prep: click('Prompts') },
    { name: 'settings-variants', hash: 'settings', prep: click('Variants') },
    { name: 'settings-themes', hash: 'settings', prep: click('Themes') },
    { name: 'settings-usage', hash: 'settings', prep: click('Usage') },
    { name: 'settings-data', hash: 'settings', prep: click('Your data') },
    { name: 'palette', hash: 'board', prep: async (p) => { await p.keyboard.press('Control+k'); } },
  ];
  const variants = [
    { suffix: 'light', scheme: 'light' as const, phone: false },
    { suffix: 'dark', scheme: 'dark' as const, phone: false },
    { suffix: 'phone', scheme: 'light' as const, phone: true },
  ];
  fs.mkdirSync(outDir, { recursive: true });
  const problems: string[] = [];
  try {
    await seedLogos(browser, store, dataDir);
    for (const v of variants) {
      for (const shot of shots) {
        const ctx = await browser.newContext(v.phone
          ? { viewport: PHONE, colorScheme: v.scheme, reducedMotion: 'reduce', deviceScaleFactor: 2, hasTouch: true, isMobile: true }
          : { viewport: DESKTOP, colorScheme: v.scheme, reducedMotion: 'reduce', deviceScaleFactor: 1 });
        const page = await ctx.newPage();
        page.on('pageerror', (e) => problems.push(`${shot.name}-${v.suffix}: ${e.message}`));
        await page.addInitScript(() => { try { localStorage.setItem('jh-profanity-filter', 'off'); } catch { /* ignore */ } });
        try {
          await page.goto(`${base}#/${shot.hash}`);
          await page.waitForSelector('main', { state: 'attached' });
          await page.waitForTimeout(1500);
          if (shot.prep) { await shot.prep(page); await page.waitForTimeout(1200); }
          // Scroll once through so lazy charts draw before the full-page capture.
          const height = await page.evaluate(() => document.documentElement.scrollHeight);
          for (let y = 0; y < height; y += 600) { await page.evaluate((top) => window.scrollTo(0, top), y); await page.waitForTimeout(150); }
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.waitForTimeout(300);
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
          if (overflow > 1) problems.push(`${shot.name}-${v.suffix}: horizontal overflow ${overflow}px`);
          await page.screenshot({ animations: 'disabled', path: path.join(outDir, `${shot.name}-${v.suffix}.png`), fullPage: shot.name !== 'palette' && shot.name !== 'board-job' });
        } catch (e) { problems.push(`${shot.name}-${v.suffix}: ${(e as Error).message.split('\n')[0]}`); }
        await ctx.close();
      }
    }
  } finally {
    await browser.close();
    await server.close().catch(() => undefined);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
  console.log(problems.join('\n') || 'no problems');
}

main().catch((err) => { console.error(err); process.exit(1); });
