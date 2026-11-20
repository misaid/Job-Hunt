import { describe, expect, it, vi } from 'vitest';
import { ReviewFlow, type Post } from '@/lib/compose';
import { ApiError } from '@/lib/api';
import type { ReviewResult } from '../../src/shared/api-contract';

const rev = (text: string): ReviewResult => ({ approvalId: 'apr_1', text, textHash: 'h', recipient: { personId: 'p1', name: 'Dana', profileUrl: 'u', mediaKey: null }, checks: [], expiresAt: 'x' });
const make = (post: Post) => {
  const sent = vi.fn();
  const flow = new ReviewFlow(post, '/api/person/p1', () => {}, sent, () => {});
  return { flow, sent };
};
const deferred = <T,>() => { let resolve!: (v: T) => void; const promise = new Promise<T>((r) => { resolve = r; }); return { promise, resolve }; };

describe('ReviewFlow', () => {
  it('ignores a review answer that arrives after an edit', async () => {
    const d = deferred<ReviewResult>();
    const { flow } = make((() => d.promise) as Post);
    const run = flow.start('old');
    expect(flow.state.reviewing).toBe(true);
    flow.edit();
    d.resolve(rev('old'));
    await run;
    expect(flow.state.review).toBeNull();
    expect(flow.state.reviewing).toBe(false);
  });

  it('posts the send once on a double click, with the reviewed ids', async () => {
    const d = deferred<{ status: 'sent'; interactionAt: string }>();
    const post = vi.fn((path: string) => (path.endsWith('/review') ? Promise.resolve(rev('hi')) : d.promise)) as unknown as Post;
    const { flow, sent } = make(post);
    await flow.start('hi');
    const a = flow.confirm();
    const b = flow.confirm();
    d.resolve({ status: 'sent', interactionAt: 't' });
    await Promise.all([a, b]);
    const sends = (post as unknown as ReturnType<typeof vi.fn>).mock.calls.filter((c) => String(c[0]).includes('/send'));
    expect(sends).toHaveLength(1);
    expect(sends[0]).toEqual(['/api/approval/apr_1/send', { personId: 'p1', textHash: 'h' }]);
    expect(sent).toHaveBeenCalledWith('Dana');
    expect(flow.state.review).toBeNull();
  });

  it('locks confirm after an ambiguous send and never posts again', async () => {
    const post = vi.fn((path: string) => (path.endsWith('/review') ? Promise.resolve(rev('hi')) : Promise.reject(new ApiError('unknown', 'AMBIGUOUS_WRITE', 'Do not retry this approval.')))) as unknown as Post;
    const { flow, sent } = make(post);
    await flow.start('hi');
    await flow.confirm();
    expect(flow.state.locked).toBe(true);
    expect(flow.state.error?.kind).toBe('ambiguous');
    await flow.confirm();
    expect((post as unknown as ReturnType<typeof vi.fn>).mock.calls.filter((c) => String(c[0]).includes('/send'))).toHaveLength(1);
    expect(sent).not.toHaveBeenCalled();
  });

  it('ReviewFlow.start posts { text, variantId }', async () => {
    const post = vi.fn(() => Promise.resolve(rev('hi'))) as unknown as Post;
    const { flow } = make(post);
    await flow.start('hi', 'var_1');
    expect(post).toHaveBeenCalledWith('/api/person/p1/review', { text: 'hi', variantId: 'var_1' });
  });

  it('without a variantId the body is { text }', async () => {
    const post = vi.fn(() => Promise.resolve(rev('hi'))) as unknown as Post;
    const { flow } = make(post);
    await flow.start('hi');
    expect(post).toHaveBeenCalledWith('/api/person/p1/review', { text: 'hi' });
    const body = (post as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as Record<string, unknown>;
    expect('variantId' in body).toBe(false);
  });
});
