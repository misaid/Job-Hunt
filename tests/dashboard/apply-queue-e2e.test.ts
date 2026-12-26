import path from 'node:path';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { type DashboardServer } from '../../src/dashboard/server.js';
import { SqliteStateStore } from '../../src/store/sqlite-state.js';
import { Store } from '../../src/store/repository.js';
import { CONTENT_SRC, ENGINE_SRC, QUEUE_SRC, stubFileApis } from '../apply/engine-helpers.js';
import { TOKEN, useDashboardServer } from '../helpers/dashboard.js';
import { useTempDir } from '../helpers/temp.js';

const tmp = useTempDir();
const startServer = useDashboardServer(tmp);

const store = (): Store => new Store({ stateFile: new SqliteStateStore(path.join(tmp.dir, 'state.db')), now: () => new Date() });

const PATHS: Record<string, { method: 'GET' | 'POST'; path: string }> = {
  context: { method: 'GET', path: '/api/apply/context' },
  application: { method: 'POST', path: '/api/apply/application' },
  drafts: { method: 'GET', path: '/api/apply/drafts' },
  queue: { method: 'GET', path: '/api/apply/queue' },
  queueDone: { method: 'POST', path: '/api/apply/queue/done' },
};

const FORM = '<!doctype html><html><head><title>Apply</title></head><body><form><div><label for="first_name">First Name</label><input id="first_name" type="text"></div><div><label for="email">Email</label><input id="email" type="email"></div><button type="submit">Submit Application</button></form></body></html>';

interface Browser {
  open(url: string, html?: string): Promise<{ win: any; doc: Document; panel: ShadowRoot }>;
  navigations: string[];
  calls: string[];
}

function browser(server: DashboardServer): Browser {
  const origin = `http://127.0.0.1:${server.port}`;
  const navigations: string[] = [];
  const calls: string[] = [];
  const call = async (msg: any) => {
    const route = PATHS[msg.op];
    if (!route) return { ok: false, error: { message: 'unexpected' } };
    calls.push(msg.op);
    const qs = msg.query ? `?${new URLSearchParams(msg.query).toString()}` : '';
    const res = await fetch(`${origin}${route.path}${qs}`, {
      method: route.method,
      headers: { 'x-dashboard-token': TOKEN, origin, ...(route.method === 'POST' ? { 'content-type': 'application/json' } : {}) },
      ...(route.method === 'POST' ? { body: JSON.stringify(msg.body ?? {}) } : {}),
    });
    return { ok: true, status: res.status, body: await res.json() };
  };
  const send = async (msg: any) => {
    if (msg.type === 'jobhunt:queue-open') {
      const reply = await call({ op: 'queue', query: { url: msg.url } });
      const next = (reply as any).body?.next;
      if (!next) return { ok: true, opened: false, count: (reply as any).body?.count ?? 0 };
      navigations.push(next.applyUrl);
      return { ok: true, opened: true, job: { company: next.company, title: next.title }, count: (reply as any).body.count };
    }
    if (msg.type === 'jobhunt:apply') return call(msg);
    return { ok: true, status: { nativeBridge: 'connected' } };
  };
  return {
    navigations,
    calls,
    async open(url, html = FORM) {
      const dom = new JSDOM(html, { runScripts: 'outside-only', url });
      const win = dom.window as any;
      stubFileApis(win);
      const store: Record<string, any> = JSON.parse(JSON.stringify(sessionStore));
      win.chrome = {
        runtime: { id: 'ext', sendMessage: send },
        storage: {
          local: {
            get: (key: any, cb: (got: any) => void) => cb(typeof key === 'string' && key in store ? { [key]: store[key] } : {}),
            set: (items: Record<string, any>) => { Object.assign(store, items); Object.assign(sessionStore, items); },
            remove: (key: string) => { delete store[key]; delete sessionStore[key]; },
          },
          onChanged: { addListener: () => undefined },
        },
      };
      win.__JOBHUNT_TEST__ = true;
      win.eval(ENGINE_SRC);
      win.eval(QUEUE_SRC);
      win.eval(CONTENT_SRC);
      for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 15));
      return { win, doc: win.document as Document, panel: win.__jobhuntApplyTest.root as ShadowRoot };
    },
  };
}

const THANKS = '<!doctype html><html><body><h1>Thank you for applying</h1> <p>Your application has been received.</p></body></html>';

const sessionStore: Record<string, any> = {};

const seed = (n: number, title: string, applyUrl: string) => {
  const st = store();
  const { job } = st.upsertJob({
    postingId: `p${n}`, title, company: `Company${n}`, location: 'Edmonton', workplaceType: 'remote',
    url: `https://www.linkedin.com/jobs/view/${n}`, postedText: '1 day ago', postedAt: null,
  });
  return { id: job.id, applyUrl };
};

const button = (panel: ShadowRoot, label: RegExp) => [...panel.querySelectorAll('button')].find((b) => label.test(b.textContent ?? '')) as HTMLButtonElement | undefined;
const queueText = (panel: ShadowRoot) => (panel.querySelector('.jh-queue') as HTMLElement).textContent ?? '';

describe('apply queue end to end', () => {
  it('walks a pushed queue: panel shows the job, the button marks it done and opens the next, until empty', async () => {
    for (const k of Object.keys(sessionStore)) delete sessionStore[k];
    const server = await startServer({ stateStore: new SqliteStateStore(path.join(tmp.dir, 'state.db')) });
    const jobs = [
      seed(1, 'Backend Developer', 'https://boards.greenhouse.io/one/jobs/1'),
      seed(2, 'Platform Engineer', 'https://boards.greenhouse.io/two/jobs/2'),
      seed(3, 'Site Reliability', 'https://boards.greenhouse.io/three/jobs/3'),
    ];
    const pushed = store().queueForApply(jobs.map((j) => ({ jobId: j.id, applyUrl: j.applyUrl })));
    expect(pushed.refused).toEqual([]);
    expect(store().listApplyQueue().map((j) => j.applyUrl)).toEqual(jobs.map((j) => j.applyUrl));

    const b = browser(server);
    const first = await b.open(jobs[0]!.applyUrl);
    expect(queueText(first.panel)).toContain('Company1, Backend Developer');
    expect(queueText(first.panel)).toContain('2 more after it');
    expect(b.calls).not.toContain('queueDone');
    expect(store().listApplyQueue()).toHaveLength(3);

    first.win.__jobhuntApplyTest.fire(button(first.panel, /submitted it/i)!, 'click');
    for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 15));
    expect(store().listApplyQueue().map((j) => j.applyUrl)).toEqual([jobs[1]!.applyUrl, jobs[2]!.applyUrl]);
    expect(b.navigations).toEqual([jobs[1]!.applyUrl]);

    const second = await b.open(b.navigations.at(-1)!);
    expect(queueText(second.panel)).toContain('Company2, Platform Engineer');
    second.win.__jobhuntApplyTest.fire(button(second.panel, /submitted it/i)!, 'click');
    for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 15));
    expect(b.navigations).toEqual([jobs[1]!.applyUrl, jobs[2]!.applyUrl]);

    const third = await b.open(b.navigations.at(-1)!);
    expect(queueText(third.panel)).toContain('Nothing after it');
    third.win.__jobhuntApplyTest.fire(button(third.panel, /submitted it/i)!, 'click');
    for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 15));
    expect(queueText(third.panel)).toContain('Nothing else is queued');
    expect(store().listApplyQueue()).toEqual([]);
    expect(b.navigations).toHaveLength(2);
  });

  it('a confirmation page that looks submitted does not move the queue until the button is pressed', async () => {
    for (const k of Object.keys(sessionStore)) delete sessionStore[k];
    const server = await startServer({ stateStore: new SqliteStateStore(path.join(tmp.dir, 'state.db')) });
    const a = seed(11, 'Backend Developer', 'https://boards.greenhouse.io/acme/jobs/11');
    const c = seed(12, 'Platform Engineer', 'https://boards.greenhouse.io/beta/jobs/12');
    store().queueForApply([{ jobId: a.id, applyUrl: a.applyUrl }, { jobId: c.id, applyUrl: c.applyUrl }]);
    const b = browser(server);
    const form = await b.open(a.applyUrl);
    expect(queueText(form.panel)).toContain('Company11');

    sessionStore.jobhuntQueueCurrent = { jobId: a.id, company: 'Company11', title: 'Backend Developer', url: a.applyUrl, ts: Date.now() };
    const { win, panel } = await b.open(`${a.applyUrl}/confirmation`, THANKS);
    expect(queueText(panel)).toContain('This looks submitted');
    expect(store().listApplyQueue()).toHaveLength(2);
    expect(b.navigations).toEqual([]);

    win.__jobhuntApplyTest.fire(button(panel, /submitted it/i)!, 'click');
    for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 15));
    expect(store().listApplyQueue().map((j) => j.applyUrl)).toEqual([c.applyUrl]);
    expect(b.navigations).toEqual([c.applyUrl]);
  });
});
