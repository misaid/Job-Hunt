import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const src = fs.readFileSync(path.join(__dirname, '../../extension/apply/queue.js'), 'utf8');
const win: Record<string, any> = {};
vm.runInNewContext(src, { window: win, URL, Date });
const q = win.__jobhuntQueue as {
  looksSubmitted(text: string, fieldCount: number): boolean;
  pickCurrent(server: any, remembered: any, pageUrl: string, nowMs: number): any;
};

describe('looksSubmitted', () => {
  it.each([
    'Thank you for applying to Acme!',
    'Your application has been submitted.',
    'We have received your application and will be in touch.',
    'Application received',
    'You have successfully applied',
  ])('accepts a confirmation page: %s', (text) => {
    expect(q.looksSubmitted(text, 0)).toBe(true);
  });

  it('rejects ordinary form pages and pages that still hold a form', () => {
    expect(q.looksSubmitted('Apply for this job. First name, Last name, Email', 8)).toBe(false);
    expect(q.looksSubmitted('Thank you for applying! Please also fill in these 9 fields', 9)).toBe(false);
    expect(q.looksSubmitted('', 0)).toBe(false);
  });

  it('does not treat thanks for interest as a submission', () => {
    expect(q.looksSubmitted('Thank you for your interest in Acme. Browse our open roles.', 0)).toBe(false);
  });
});

describe('pickCurrent', () => {
  const job = { jobId: 'j1', company: 'Acme', title: 'Dev', url: 'https://boards.greenhouse.io/acme/jobs/1', ts: 1_000_000 };
  it('prefers the job the service named for this page', () => {
    const server = { jobId: 'j2', company: 'B', title: 'T' };
    expect(q.pickCurrent(server, job, 'https://boards.greenhouse.io/acme/jobs/1', 1_000_100)).toMatchObject({ jobId: 'j2' });
  });
  it('falls back to the remembered job on the same host for under two hours', () => {
    const confirm = 'https://boards.greenhouse.io/acme/jobs/1/confirmation';
    expect(q.pickCurrent(null, job, confirm, job.ts + 60 * 60 * 1000)).toMatchObject({ jobId: 'j1' });
    expect(q.pickCurrent(null, job, confirm, job.ts + 3 * 60 * 60 * 1000)).toBeNull();
    expect(q.pickCurrent(null, job, 'https://other.example/x', job.ts + 1000)).toBeNull();
    expect(q.pickCurrent(null, null, confirm, job.ts)).toBeNull();
  });
  it('rejects another posting on the same site', () => {
    const li = { jobId: 'a', company: 'A', title: 'T', url: 'https://www.linkedin.com/jobs/view/123', ts: 1_000_000 };
    expect(q.pickCurrent(null, li, 'https://www.linkedin.com/jobs/view/456', li.ts + 1000)).toBeNull();
    expect(q.pickCurrent(null, li, 'https://www.linkedin.com/jobs/view/123', li.ts + 1000)).toBeNull();
    expect(q.pickCurrent(null, li, 'https://www.linkedin.com/jobs/view/123/applied', li.ts + 1000)).toMatchObject({ jobId: 'a' });
  });
  it('rejects a page on the same host under a different company path', () => {
    expect(q.pickCurrent(null, job, 'https://boards.greenhouse.io/other/jobs/9/confirmation', job.ts + 1000)).toBeNull();
  });
});
