import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { type DashboardServer } from '../../src/dashboard/server.js';
import { SqliteStateStore } from '../../src/store/sqlite-state.js';
import { Store } from '../../src/store/repository.js';
import { settleDraft } from '../helpers/apply-draft.js';
import { useTempDir } from '../helpers/temp.js';
import { TOKEN, useDashboardServer } from '../helpers/dashboard.js';

const tmp = useTempDir();
let jobsDir: string;
const PDF = Buffer.from('%PDF-1.4\n%fixture\n');

beforeEach(() => {
  jobsDir = path.join(tmp.dir, 'jobs');
  fs.mkdirSync(jobsDir, { recursive: true });
});

const store = (): Store => new Store({ stateFile: new SqliteStateStore(path.join(tmp.dir, 'state.db')), now: () => new Date() });

const startServer = useDashboardServer(tmp);
const start = () => startServer({ stateStore: new SqliteStateStore(path.join(tmp.dir, 'state.db')) });
const base = (s: DashboardServer): string => `http://127.0.0.1:${s.port}`;
const get = (s: DashboardServer, p: string) => fetch(`${base(s)}${p}`, { headers: { 'x-dashboard-token': TOKEN } });
const post = (s: DashboardServer, p: string, body: unknown = {}) => fetch(`${base(s)}${p}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: base(s), 'x-dashboard-token': TOKEN },
  body: JSON.stringify(body),
});

const makeJobDir = (name: string, files: Record<string, string | Buffer> = {}): void => {
  fs.mkdirSync(path.join(jobsDir, name), { recursive: true });
  for (const [f, content] of Object.entries(files)) fs.writeFileSync(path.join(jobsDir, name, f), content);
};

const seedJob = (over: { url?: string; description?: string; postingId?: string } = {}) => {
  const st = store();
  const { job } = st.upsertJob({
    postingId: over.postingId ?? 'p1', title: 'Backend Developer', company: 'Acme', location: 'Edmonton', workplaceType: 'remote',
    url: over.url ?? 'https://www.linkedin.com/jobs/view/1', postedText: '1 day ago', postedAt: null,
  });
  st.setJobDescription(job.id, over.description ?? 'Build and run backend services in TypeScript.');
  return job;
};

const WHY = { id: 'q1', label: 'Why do you want to work here?', type: 'textarea', required: true, maxLength: 800 };

describe('auth', () => {
  it('401 without a token', async () => {
    const s = await start();
    expect((await fetch(`${base(s)}/api/apply/context`)).status).toBe(401);
  });

  it('refuses a non-GET request with no Origin header', async () => {
    const s = await start();
    const r = await fetch(`${base(s)}/api/apply/profile`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-dashboard-token': TOKEN }, body: '{}',
    });
    expect(r.status).toBe(403);
    expect(store().getApplyProfile()).toBeNull();
  });
});

describe('GET /api/apply/context', () => {
  it('returns profile, artifacts, job and application', async () => {
    const job = seedJob({ description: 'Build APIs.' });
    store().upsertApplyProfile({ fullName: 'Dana Reed', email: 'dana@example.com' });
    const app = store().createApplyApplication({ company: 'Acme', roleTitle: 'Backend Developer', url: job.url, jobId: job.id });
    makeJobDir('acme-2026-12-01', { 'posting.md': `Store job id: ${job.id}\n`, 'dana_resume.pdf': PDF, 'dana_cover-letter.pdf': PDF, 'cover-letter.md': 'Hello Acme' });
    const s = await start();
    const r = await get(s, `/api/apply/context?jobId=${job.id}&company=Acme`);
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.profile).toMatchObject({ id: 'default', fullName: 'Dana Reed', email: 'dana@example.com' });
    expect(body.artifacts).toMatchObject({ status: 'matched', confidence: 'exact', dir: 'acme-2026-12-01', resumeFile: 'dana_resume.pdf', coverLetterText: 'Hello Acme' });
    expect(body.job).toEqual({ id: job.id, title: 'Backend Developer', company: 'Acme', url: job.url, hasDescription: true });
    expect(body.application).toMatchObject({ id: app.id });
    expect(JSON.stringify(body)).not.toContain(TOKEN);
  });

  it('finds the job by url when no jobId is given, and null when none matches', async () => {
    const job = seedJob({ description: '' });
    const s = await start();
    const hit = await (await get(s, `/api/apply/context?url=${encodeURIComponent('https://linkedin.com/jobs/view/1/?utm_source=x')}`)).json();
    expect(hit.job).toMatchObject({ id: job.id, hasDescription: false });
    const miss = await (await get(s, `/api/apply/context?url=${encodeURIComponent('https://example.com/other')}`)).json();
    expect(miss).toMatchObject({ profile: null, job: null, application: null, artifacts: { status: 'none' } });
  });

  it('finds a queued job from its employer application url', async () => {
    const job = seedJob({ description: '' });
    store().queueForApply([{ jobId: job.id, applyUrl: 'https://boards.greenhouse.io/acme/jobs/9' }]);
    const s = await start();
    const hit = await (await get(s, `/api/apply/context?url=${encodeURIComponent('https://boards.greenhouse.io/acme/jobs/9/application')}`)).json();
    expect(hit.job).toMatchObject({ id: job.id });
  });

  it('treats the two Greenhouse board hosts as one posting for the context and the queue', async () => {
    const job = seedJob({ description: '' });
    store().queueForApply([{ jobId: job.id, applyUrl: 'https://boards.greenhouse.io/acme/jobs/9' }]);
    const s = await start();
    const page = encodeURIComponent('https://job-boards.greenhouse.io/acme/jobs/9');
    expect((await (await get(s, `/api/apply/context?url=${page}`)).json()).job).toMatchObject({ id: job.id });
    expect((await (await get(s, `/api/apply/queue?url=${page}`)).json()).current).toMatchObject({ jobId: job.id });
  });

  it('never guesses a job by company alone', async () => {
    seedJob();
    const s = await start();
    expect((await (await get(s, '/api/apply/context?company=Acme')).json()).job).toBeNull();
  });

  it('lists candidates and no resumeFile for an ambiguous company', async () => {
    makeJobDir('acme-2026-12-01', { 'a_resume.pdf': PDF });
    makeJobDir('acme-2026-12-05', { 'b_resume.pdf': PDF });
    const s = await start();
    const body = await (await get(s, '/api/apply/context?company=Acme')).json();
    expect(body.artifacts.status).toBe('ambiguous');
    expect(body.artifacts.candidates.map((c: { dir: string }) => c.dir)).toEqual(['acme-2026-12-05', 'acme-2026-12-01']);
    expect(body.artifacts.resumeFile).toBeUndefined();
    expect(body.artifacts.dir).toBeUndefined();
  });

  it('honours a dir override and rejects an invalid or missing one', async () => {
    makeJobDir('acme-2026-12-01', { 'a_resume.pdf': PDF });
    makeJobDir('acme-2026-12-05', { 'b_resume.pdf': PDF });
    const s = await start();
    const ok = await (await get(s, '/api/apply/context?company=Acme&dir=acme-2026-12-01')).json();
    expect(ok.artifacts).toMatchObject({ status: 'matched', confidence: 'exact', resumeFile: 'a_resume.pdf' });
    expect((await get(s, `/api/apply/context?dir=${encodeURIComponent('../x')}`)).status).toBe(400);
    expect((await get(s, '/api/apply/context?dir=nope-2026-01-01')).status).toBe(404);
  });

  it('405 for POST', async () => {
    const s = await start();
    expect((await post(s, '/api/apply/context')).status).toBe(405);
  });

  it('uses the matched job company, not the page guess, and asks to confirm an untied folder', async () => {
    const job = seedJob();
    makeJobDir('acme-2026-12-01', { 'a_resume.pdf': PDF });
    makeJobDir('wrongco-2026-12-01', { 'w_resume.pdf': PDF });
    const s = await start();
    const body = await (await get(s, `/api/apply/context?jobId=${job.id}&company=WrongCo`)).json();
    expect(body.artifacts).toMatchObject({ status: 'ambiguous', reason: 'no folder is tied to this job; confirm the folder' });
    expect(body.artifacts.candidates.map((c: { dir: string }) => c.dir)).toEqual(['acme-2026-12-01']);
    expect(body.artifacts.resumeFile).toBeUndefined();
    const guess = await (await get(s, '/api/apply/context?company=WrongCo')).json();
    expect(guess.artifacts).toMatchObject({ status: 'matched', confidence: 'company', dir: 'wrongco-2026-12-01' });
  });

  it('never offers a folder tied to another job', async () => {
    const job = seedJob();
    makeJobDir('acme-2026-12-01', { 'posting.md': 'Store job id: job_someone_else\n', 'a_resume.pdf': PDF });
    const s = await start();
    const body = await (await get(s, `/api/apply/context?jobId=${job.id}`)).json();
    expect(body.artifacts.status).toBe('none');
  });

  it('rejects a dot or empty-looking dir override', async () => {
    makeJobDir('acme-2026-12-01');
    const s = await start();
    expect((await get(s, '/api/apply/context?dir=.')).status).toBe(400);
    expect((await get(s, `/api/apply/context?dir=${encodeURIComponent('./acme-2026-12-01')}`)).status).toBe(400);
  });
});

describe('GET /api/apply/artifact', () => {
  it('returns the PDF as base64', async () => {
    makeJobDir('acme-2026-12-01', { 'dana_resume.pdf': PDF });
    const s = await start();
    const r = await get(s, '/api/apply/artifact?dir=acme-2026-12-01&file=dana_resume.pdf');
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body).toEqual({ fileName: 'dana_resume.pdf', mime: 'application/pdf', base64: PDF.toString('base64'), bytes: PDF.length });
  });

  it('rejects traversal, symlinks, non-PDFs and missing files', async () => {
    makeJobDir('acme-2026-12-01', { 'ok_resume.pdf': PDF, 'notes.md': 'x' });
    fs.writeFileSync(path.join(tmp.dir, 'secret.pdf'), PDF);
    fs.symlinkSync(path.join(tmp.dir, 'secret.pdf'), path.join(jobsDir, 'acme-2026-12-01', 'link_resume.pdf'));
    const s = await start();
    expect((await get(s, `/api/apply/artifact?dir=acme-2026-12-01&file=${encodeURIComponent('../x.pdf')}`)).status).toBe(400);
    expect((await get(s, `/api/apply/artifact?dir=${encodeURIComponent('..')}&file=secret.pdf`)).status).toBe(400);
    expect((await get(s, '/api/apply/artifact?dir=acme-2026-12-01&file=link_resume.pdf')).status).toBe(400);
    expect((await get(s, '/api/apply/artifact?dir=acme-2026-12-01&file=notes.md')).status).toBe(400);
    expect((await get(s, '/api/apply/artifact?dir=acme-2026-12-01&file=gone.pdf')).status).toBe(404);
    expect((await get(s, '/api/apply/artifact?dir=acme-2026-12-01')).status).toBe(400);
  });
});

describe('POST /api/apply/application', () => {
  it('creates, then updates, an application', async () => {
    const s = await start();
    const created = await post(s, '/api/apply/application', { company: 'Acme', roleTitle: 'Dev', url: 'https://x.example/job' });
    expect(created.status).toBe(200);
    const app = await created.json();
    expect(app).toMatchObject({ company: 'Acme', status: 'drafting', answers: [] });
    const updated = await post(s, '/api/apply/application', { id: app.id, company: 'Acme', roleTitle: 'Dev', url: 'https://x.example/job', status: 'ready_to_review' });
    expect((await updated.json()).status).toBe('ready_to_review');
    expect(store().listApplyApplications()).toHaveLength(1);
  });

  it('400 for a bad schema or an auto-submitted status', async () => {
    const s = await start();
    expect((await post(s, '/api/apply/application', { company: 'Acme' })).status).toBe(400);
    expect((await post(s, '/api/apply/application', { company: 'A', roleTitle: 'B', url: 'u', status: 'submitted' })).status).toBe(400);
    expect(store().listApplyApplications()).toHaveLength(0);
  });

  it('404 when updating an unknown id', async () => {
    const s = await start();
    expect((await post(s, '/api/apply/application', { id: 'app_nope', company: 'A', roleTitle: 'B', url: 'u' })).status).toBe(404);
  });
});

describe('POST /api/apply/drafts/enqueue', () => {
  it('skips a non-narrative field and queues a narrative one with capped context', async () => {
    const job = seedJob({ description: 'x'.repeat(5000) });
    store().upsertApplyProfile({ fullName: 'Dana Reed', email: 'dana@example.com', yoe: '5', city: 'Edmonton', desiredComp: '100k' });
    makeJobDir('acme-2026-12-01', {
      'posting.md': `Store job id: ${job.id}\n`,
      'resume.md': ['# Dana', '- Built APIs', '* Cut latency 40%', 'plain line', ...Array.from({ length: 10 }, (_, i) => `- extra ${i}`)].join('\n'),
      'cover-letter.md': 'c'.repeat(2000),
    });
    const s = await start();
    const r = await post(s, '/api/apply/drafts/enqueue', {
      jobId: job.id, url: job.url, company: 'Acme', roleTitle: 'Backend Developer',
      fields: [{ id: 'email', label: 'Email', type: 'text', required: true }, WHY],
    });
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.skipped).toEqual([{ id: 'email', reason: expect.any(String) }]);
    expect(body.queued).toHaveLength(1);
    const q = body.queued[0];
    expect(q).toMatchObject({ fieldId: 'q1', status: 'queued', jobId: job.id, maxLength: 800 });
    expect(q.job.jdSnippet.length).toBeLessThanOrEqual(2000);
    expect(q.context.profileFacts).toEqual(['Years of experience: 5', 'City: Edmonton']);
    expect(JSON.stringify(q.context)).not.toContain('dana@example.com');
    expect(JSON.stringify(q.context)).not.toContain('100k');
    expect(q.context.resumeBullets).toHaveLength(8);
    expect(q.context.resumeBullets.slice(0, 2)).toEqual(['- Built APIs', '* Cut latency 40%']);
    expect(q.context.coverLetterExcerpt.length).toBeLessThanOrEqual(800);
    expect(store().listApplyDraftRequests()).toHaveLength(1);
  });

  it('feeds tailored LaTeX bullets and the .tex cover letter into the draft context', async () => {
    const job = seedJob({ description: 'Build APIs' });
    makeJobDir('acme-2026-12-01', {
      'posting.md': `Store job id: ${job.id}\n`,
      'resume.pdf': PDF,
      'resume.tex': '\\begin{document}\n\\resumeItem{Cut latency by 40\\% with \\textbf{caching}}\n\\end{document}',
      'cover-letter.tex': '\\begin{document}\n\\begin{center}Dana\\end{center}\nDear Acme,\n\nI build fast APIs.\n\\end{document}',
    });
    const s = await start();
    const r = await post(s, '/api/apply/drafts/enqueue', {
      jobId: job.id, url: job.url, company: 'Acme', roleTitle: 'Backend Developer', fields: [WHY],
    });
    expect(r.status).toBe(200);
    const q = (await r.json()).queued[0];
    expect(q.context.resumeBullets).toEqual(['Cut latency by 40% with caching']);
    expect(q.context.coverLetterExcerpt).toBe('Dear Acme,\n\nI build fast APIs.');
  });

  it('returns structured resume data for a folder tied to the job, and none for an unconfirmed company match', async () => {
    const job = seedJob({ description: 'Build APIs' });
    const tex = '\\begin{document}\n\\section{Work Experience}\n\\resumeSubheading{Dev}{Jan. 2024 -- Present}{Acme}{Remote}\n\\resumeItem{Shipped it}\n\\end{document}';
    makeJobDir('acme-dev-2026-12-01', { 'posting.md': `Store job id: ${job.id}\n`, 'resume.pdf': PDF, 'resume.tex': tex });
    makeJobDir('other-2026-12-02', { 'resume.pdf': PDF, 'resume.tex': tex });
    const s = await start();
    const tied = await (await get(s, `/api/apply/context?jobId=${job.id}`)).json();
    expect(tied.resumeData.experience[0]).toMatchObject({ title: 'Dev', company: 'Acme', start: '2024-01', current: true, bullets: ['Shipped it'] });
    const company = await (await get(s, '/api/apply/context?company=Other')).json();
    expect(company.artifacts).toMatchObject({ confidence: 'company' });
    expect(company.resumeData).toBeNull();
    const chosen = await (await get(s, '/api/apply/context?company=Other&dir=other-2026-12-02')).json();
    expect(chosen.resumeData?.experience).toHaveLength(1);
  });

  it('uses resume and cover letter context only from a folder tied to the job or confirmed by the user', async () => {
    const job = seedJob();
    makeJobDir('acme-2026-12-01', { 'resume.md': '- Built APIs\n', 'cover-letter.md': 'Dear Acme' });
    const s = await start();
    const field = (id: string) => ({ ...WHY, id });
    // A job is known but no folder declares it: the company folder is only a guess, so no context.
    const guessed = (await (await post(s, '/api/apply/drafts/enqueue', { jobId: job.id, url: job.url, company: 'Acme', roleTitle: 'Dev', fields: [field('a')] })).json()).queued[0];
    expect(guessed.context).toEqual({ profileFacts: [], resumeBullets: [] });
    const confirmed = (await (await post(s, '/api/apply/drafts/enqueue', { jobId: job.id, url: job.url, company: 'Acme', roleTitle: 'Dev', dir: 'acme-2026-12-01', fields: [field('b')] })).json()).queued[0];
    expect(confirmed.context).toMatchObject({ resumeBullets: ['- Built APIs'], coverLetterExcerpt: 'Dear Acme' });
    // No job at all: a company-only match is never trusted, and nothing is queued without a saved description.
    const companyOnly = await post(s, '/api/apply/drafts/enqueue', { url: 'https://acme.example/apply', company: 'Acme', roleTitle: 'Dev', fields: [field('c')] });
    expect(companyOnly.status).toBe(409);
  });

  it('uses the matched job company over the page company for context', async () => {
    const job = seedJob();
    makeJobDir('acme-2026-12-01', { 'posting.md': `Store job id: ${job.id}\n`, 'resume.md': '- Real bullet\n' });
    makeJobDir('evil-2026-12-01', { 'resume.md': '- Wrong bullet\n' });
    const s = await start();
    const q = (await (await post(s, '/api/apply/drafts/enqueue', { jobId: job.id, url: job.url, company: 'Evil', roleTitle: 'Dev', fields: [WHY] })).json()).queued[0];
    expect(q.context.resumeBullets).toEqual(['- Real bullet']);
    expect(q.job.company).toBe('Acme');
  });

  it('400 for an invalid confirmed dir and for an over-long label', async () => {
    makeJobDir('acme-2026-12-01');
    seedJob({ url: 'https://x.example' });
    const s = await start();
    const common = { url: 'https://x.example', company: 'A', roleTitle: 'B' };
    expect((await post(s, '/api/apply/drafts/enqueue', { ...common, dir: '.', fields: [WHY] })).status).toBe(400);
    expect((await post(s, '/api/apply/drafts/enqueue', { ...common, dir: '', fields: [WHY] })).status).toBe(400);
    expect((await post(s, '/api/apply/drafts/enqueue', { ...common, dir: '../x', fields: [WHY] })).status).toBe(400);
    expect((await post(s, '/api/apply/drafts/enqueue', { ...common, fields: [{ ...WHY, label: 'x'.repeat(301) }] })).status).toBe(400);
    expect((await post(s, '/api/apply/drafts/enqueue', { ...common, fields: [{ ...WHY, label: `Why? ${'x'.repeat(290)}` }] })).status).toBe(200);
    expect(store().listApplyDraftRequests()).toHaveLength(1);
  });

  it('refuses to queue anything when no job description is saved, and says how to fix it', async () => {
    const s = await start();
    const unmatched = await post(s, '/api/apply/drafts/enqueue', { url: 'https://x.example/job', company: 'Nowhere', roleTitle: 'Dev', fields: [WHY] });
    expect(unmatched.status).toBe(409);
    expect(await unmatched.json()).toMatchObject({ code: 'JOB_NOT_FOUND', error: expect.stringContaining('No saved job matches'), hint: expect.stringContaining('save_job_description') });
    const bare = seedJob({ description: '   ' });
    const blank = await post(s, '/api/apply/drafts/enqueue', { jobId: bare.id, url: bare.url, company: 'Acme', roleTitle: 'Dev', fields: [WHY] });
    expect(blank.status).toBe(409);
    expect(await blank.json()).toMatchObject({ code: 'JOB_DESCRIPTION_MISSING', jobId: bare.id });
    expect(store().listApplyDraftRequests()).toHaveLength(0);
    store().setJobDescription(bare.id, 'Build backend services.');
    const ok = await post(s, '/api/apply/drafts/enqueue', { jobId: bare.id, url: bare.url, company: 'Acme', roleTitle: 'Dev', fields: [WHY] });
    expect(ok.status).toBe(200);
    expect((await ok.json()).queued).toHaveLength(1);
  });

  it('matches the apply form url to the posting url it came from', async () => {
    const job = seedJob({ url: 'https://jobs.lever.co/acme/abc-123', description: 'Build things.' });
    const s = await start();
    const ctx = await (await get(s, '/api/apply/context?url=' + encodeURIComponent('https://jobs.lever.co/acme/abc-123/apply'))).json();
    expect(ctx.job).toMatchObject({ id: job.id, hasDescription: true });
    const res = await post(s, '/api/apply/drafts/enqueue', { url: 'https://jobs.lever.co/acme/abc-123/apply', company: 'Acme', roleTitle: 'Dev', fields: [WHY] });
    expect(res.status).toBe(200);
  });

  it('ties an ATS page on a different host to its job through a saved application', async () => {
    const job = seedJob({ url: 'https://www.linkedin.com/jobs/view/123/', description: 'Build things.' });
    const wd = 'https://acme.wd3.myworkdayjobs.com/en-US/acme/job/Toronto/Dev_J1/apply/applyManually?source=LinkedIn';
    const s = await start();
    const before = await (await get(s, '/api/apply/context?url=' + encodeURIComponent(wd))).json();
    expect(before.job).toBeNull();
    const saved = await post(s, '/api/apply/application', { jobId: job.id, company: 'Acme', roleTitle: 'Dev', url: wd.replace('/apply/applyManually', '/apply') });
    expect(saved.status).toBe(200);
    const after = await (await get(s, '/api/apply/context?url=' + encodeURIComponent(wd))).json();
    expect(after.job).toMatchObject({ id: job.id, hasDescription: true });
  });

  it('queues with empty context when nothing matches and dedupes a repeat', async () => {
    seedJob({ url: 'https://x.example/job' });
    const s = await start();
    const payload = { url: 'https://x.example/job', company: 'Nowhere', roleTitle: 'Dev', fields: [WHY] };
    const first = (await (await post(s, '/api/apply/drafts/enqueue', payload)).json()).queued[0];
    expect(first.context).toEqual({ profileFacts: [], resumeBullets: [] });
    const second = (await (await post(s, '/api/apply/drafts/enqueue', payload)).json()).queued[0];
    expect(second.id).toBe(first.id);
  });

  it('400 over 20 fields or on a bad field, 404 for an unknown application', async () => {
    const s = await start();
    const many = Array.from({ length: 21 }, (_, i) => ({ ...WHY, id: `f${i}` }));
    const common = { url: 'https://x.example', company: 'A', roleTitle: 'B' };
    expect((await post(s, '/api/apply/drafts/enqueue', { ...common, fields: many })).status).toBe(400);
    expect((await post(s, '/api/apply/drafts/enqueue', { ...common, fields: [{ id: 'a' }] })).status).toBe(400);
    expect((await post(s, '/api/apply/drafts/enqueue', { ...common, applicationId: 'app_nope', fields: [WHY] })).status).toBe(404);
  });
});

describe('drafts list, accept and reject', () => {
  beforeEach(() => { seedJob({ url: 'https://x.example/job' }); seedJob({ url: 'https://y.example/job', postingId: 'p2' }); seedJob({ url: 'https://q.example', postingId: 'p3' }); seedJob({ url: 'https://z.example', postingId: 'p4' }); });
  const queue = async (s: DashboardServer): Promise<string> => {
    const r = await post(s, '/api/apply/drafts/enqueue', { url: 'https://x.example/job', company: 'A', roleTitle: 'B', fields: [WHY] });
    return (await r.json()).queued[0].id as string;
  };
  const review = (id: string, draft = 'I like the product.') => settleDraft(store(), id, { status: 'needs_review', draft, humanized: true, needsReview: true });

  it('lists without the job snippet or context', async () => {
    const s = await start();
    const id = await queue(s);
    review(id);
    const rows = await (await get(s, '/api/apply/drafts')).json();
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]).sort()).toEqual(['draft', 'fieldId', 'fieldLabel', 'fieldType', 'humanized', 'id', 'maxLength', 'needsReview', 'status', 'updatedAt']);
    expect(rows[0]).toMatchObject({ id, status: 'needs_review', draft: 'I like the product.' });
    expect(JSON.stringify(rows)).not.toContain('jdSnippet');
    expect((await (await get(s, '/api/apply/drafts?status=queued')).json())).toEqual([]);
    expect((await get(s, '/api/apply/drafts?status=bogus')).status).toBe(400);
  });

  it('filters by applicationId', async () => {
    const s = await start();
    const app = store().createApplyApplication({ company: 'A', roleTitle: 'B', url: 'https://x.example/job' });
    await post(s, '/api/apply/drafts/enqueue', { applicationId: app.id, url: 'https://x.example/job', company: 'A', roleTitle: 'B', fields: [WHY] });
    await post(s, '/api/apply/drafts/enqueue', { url: 'https://y.example/job', company: 'A', roleTitle: 'B', fields: [WHY] });
    expect(await (await get(s, `/api/apply/drafts?applicationId=${app.id}`)).json()).toHaveLength(1);
    expect(await (await get(s, '/api/apply/drafts')).json()).toHaveLength(2);
  });

  it('accepts the stored draft, or an edited one, only from needs_review', async () => {
    const s = await start();
    const id = await queue(s);
    const early = await post(s, '/api/apply/drafts/accept', { id });
    expect(early.status).toBe(409);
    expect(store().getApplyDraftRequest(id).status).toBe('queued');

    review(id);
    const ok = await post(s, '/api/apply/drafts/accept', { id });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ status: 'accepted', draft: 'I like the product.', needsReview: false, humanized: true });
    expect((await post(s, '/api/apply/drafts/accept', { id })).status).toBe(409);

    const id2 = await queue(s);
    review(id2);
    const edited = await post(s, '/api/apply/drafts/accept', { id: id2, text: '  My own words.  ' });
    expect(await edited.json()).toMatchObject({ status: 'accepted', draft: 'My own words.', needsReview: false, humanized: false, edited: true });
    expect(store().getApplyDraftRequest(id2)).toMatchObject({ humanized: false, edited: true });

    const id3 = (await (await post(s, '/api/apply/drafts/enqueue', { url: 'https://q.example', company: 'A', roleTitle: 'B', fields: [WHY] })).json()).queued[0].id as string;
    review(id3);
    const same = await (await post(s, '/api/apply/drafts/accept', { id: id3, text: ' I like the product. ' })).json();
    expect(same).toMatchObject({ status: 'accepted', humanized: true });
    expect(same.edited).toBeUndefined();
  });

  it('refuses to accept or reject a draft settled in between, leaving it unchanged', async () => {
    const s = await start();
    const id = await queue(s);
    review(id);
    // Someone else settles the request between the panel's read and its write.
    settleDraft(store(), id, { status: 'cancelled' });
    const before = store().getApplyDraftRequest(id);
    const r = await post(s, '/api/apply/drafts/accept', { id, text: 'Late answer.' });
    expect(r.status).toBe(409);
    expect((await r.json()).code).toBe('INVALID_INPUT');
    expect(store().getApplyDraftRequest(id)).toEqual(before);
    expect((await post(s, '/api/apply/drafts/reject', { id })).status).toBe(409);
    expect(store().getApplyDraftRequest(id)).toEqual(before);
  });

  it('rejects an edit that is empty or over maxLength, and an unknown id', async () => {
    const s = await start();
    const id = await queue(s);
    review(id);
    expect((await post(s, '/api/apply/drafts/accept', { id, text: '   ' })).status).toBe(400);
    expect((await post(s, '/api/apply/drafts/accept', { id, text: 'x'.repeat(801) })).status).toBe(400);
    expect(store().getApplyDraftRequest(id).status).toBe('needs_review');
    expect((await post(s, '/api/apply/drafts/accept', { id: 'drf_nope' })).status).toBe(404);
    expect((await post(s, '/api/apply/drafts/accept', {})).status).toBe(400);
  });

  it('cancels from queued or needs_review, and 409 once settled', async () => {
    const s = await start();
    const id = await queue(s);
    const r = await post(s, '/api/apply/drafts/reject', { id });
    expect(r.status).toBe(200);
    expect((await r.json()).status).toBe('cancelled');
    expect((await post(s, '/api/apply/drafts/reject', { id })).status).toBe(409);

    const id2 = (await (await post(s, '/api/apply/drafts/enqueue', { url: 'https://z.example', company: 'A', roleTitle: 'B', fields: [WHY] })).json()).queued[0].id as string;
    review(id2);
    expect((await post(s, '/api/apply/drafts/reject', { id: id2 })).status).toBe(200);
  });
});

describe('POST /api/apply/profile', () => {
  it('upserts and merges', async () => {
    const s = await start();
    await post(s, '/api/apply/profile', { fullName: 'Dana Reed', city: 'Edmonton' });
    const r = await post(s, '/api/apply/profile', { city: 'Calgary' });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ id: 'default', fullName: 'Dana Reed', city: 'Calgary' });
  });

  it('rejects EEO and other unknown keys without storing anything', async () => {
    const s = await start();
    for (const body of [{ eeoGender: 'x' }, { fullName: 'A', ssn: '123' }, { token: 'abc' }]) {
      const r = await post(s, '/api/apply/profile', body);
      expect(r.status).toBe(400);
    }
    expect(store().getApplyProfile()).toBeNull();
  });
});

describe('routing', () => {
  it('404 for an unknown path and 405 for the wrong method', async () => {
    const s = await start();
    const unknown = await get(s, '/api/apply/nope');
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toHaveProperty('error');
    expect((await post(s, '/api/apply/nope')).status).toBe(404);
    expect((await get(s, '/api/apply/profile')).status).toBe(405);
    expect((await get(s, '/api/apply/drafts/enqueue')).status).toBe(405);
    expect((await post(s, '/api/apply/drafts')).status).toBe(405);
    expect((await post(s, '/api/apply/artifact')).status).toBe(405);
  });
});

describe('apply queue routes', () => {
  const queueTwo = () => {
    const st = store();
    const a = seedJob({ postingId: 'qa', url: 'https://boards.greenhouse.io/acme/jobs/1' });
    const b = seedJob({ postingId: 'qb', url: 'https://jobs.lever.co/acme/2' });
    st.queueForApply([{ jobId: a.id }, { jobId: b.id }]);
    return { a, b };
  };

  it('requires the dashboard token', async () => {
    const s = await start();
    expect((await fetch(`${base(s)}/api/apply/queue`)).status).toBe(401);
  });

  it('is empty before anything is queued', async () => {
    const s = await start();
    const body = await (await get(s, '/api/apply/queue')).json();
    expect(body).toEqual({ count: 0, current: null, next: null, items: [] });
  });

  it('names the queued job for the page and the next one after it', async () => {
    const { a, b } = queueTwo();
    const s = await start();
    const body = await (await get(s, `/api/apply/queue?url=${encodeURIComponent('https://boards.greenhouse.io/acme/jobs/1/application')}`)).json();
    expect(body.count).toBe(2);
    expect(body.current).toMatchObject({ jobId: a.id });
    expect(body.next).toMatchObject({ jobId: b.id, applyUrl: 'https://jobs.lever.co/acme/2' });
  });

  it('takes the finished job off the queue, reports the next, and never marks it submitted', async () => {
    const { a, b } = queueTwo();
    const s = await start();
    const res = await post(s, '/api/apply/queue/done', { jobId: a.id });
    const body = await res.json();
    expect(body).toMatchObject({ removed: true, count: 1, job: { jobId: a.id }, next: { jobId: b.id } });
    expect(store().getJob(a.id).status).toBe('new');
    expect((await (await post(s, '/api/apply/queue/done', { jobId: a.id })).json()).removed).toBe(false);
  });

  it('refuses a done call that names neither a job nor a url', async () => {
    const s = await start();
    expect((await post(s, '/api/apply/queue/done', {})).status).toBe(400);
  });
});
