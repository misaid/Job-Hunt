import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import Shell from '@/components/Shell';
import { ApiError, TakeOverAnswer } from '@/lib/api';

const render = (takeOver: { requestedAt: string; pending: boolean; handingOver?: boolean; error: string | null } | null) => renderToStaticMarkup(
  <Shell
    tab="board" onTab={() => {}} needCount={0} generatedAt={null} onRefresh={() => {}} theme="system" onTheme={() => {}}
    goals={null} nextInterview={null}
    takeOver={takeOver === null ? null : { ...takeOver, onHandOver: () => {}, onKeep: () => {} }}
  >
    <p>body</p>
  </Shell>,
);

describe('take-over banner', () => {
  it('shows the text and both buttons when a request exists', () => {
    const html = render({ requestedAt: '2026-10-27T09:00:00.000Z', pending: false, error: null });
    expect(html).toContain('A newer MCP session wants to take over');
    expect(html).toContain('>Hand over<');
    expect(html).toContain('>Keep this one<');
    expect(html).not.toContain('disabled=""');
  });

  it('disables both buttons while a request is posting', () => {
    const html = render({ requestedAt: 'x', pending: true, error: null });
    expect(html.match(/disabled=""/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it('shows a failure message', () => {
    expect(render({ requestedAt: 'x', pending: false, error: 'a message is being sent; try again when it finishes' })).toContain('a message is being sent');
  });

  it('renders nothing when there is no request', () => {
    const html = render(null);
    expect(html).not.toContain('wants to take over');
    expect(html).not.toContain('Hand over');
  });
});

describe('after Hand over is accepted', () => {
  it('the banner says Handing over… with both buttons disabled', () => {
    const html = render({ requestedAt: 'x', pending: false, handingOver: true, error: null });
    expect(html).toContain('Handing over…');
    expect(html).not.toContain('wants to take over');
    expect(html.match(/disabled=""/g)?.length).toBe(2);
  });

  it('a 202 keeps both answers off: neither handover nor keep posts again', async () => {
    const posts: string[] = [];
    const flow = new TakeOverAnswer(async (p) => { posts.push(p); return { status: 'handing_over' } as never; }, () => {}, () => {});
    await flow.answer('handover');
    expect(flow.state).toEqual({ pending: false, handingOver: true, error: null });
    await flow.answer('keep');
    await flow.answer('handover');
    expect(posts).toEqual(['/api/runtime/handover']);
  });

  it('a SHUTTING_DOWN refusal also turns both answers off and shows why', async () => {
    const flow = new TakeOverAnswer(async () => { throw new ApiError('this MCP is shutting down', 'SHUTTING_DOWN', 'x'); }, () => {}, () => {});
    await flow.answer('keep');
    expect(flow.state).toMatchObject({ pending: false, handingOver: true, error: 'this MCP is shutting down' });
  });

  it('keep clears the request and leaves the buttons usable; one answer at a time', async () => {
    let kept = 0;
    let release!: () => void;
    const posts: string[] = [];
    const flow = new TakeOverAnswer(async (p) => { posts.push(p); await new Promise<void>((r) => { release = r; }); return {} as never; }, () => {}, () => { kept += 1; });
    const first = flow.answer('keep');
    expect(flow.state.pending).toBe(true);
    await flow.answer('handover');
    release();
    await first;
    expect(posts).toEqual(['/api/runtime/keep']);
    expect(kept).toBe(1);
    expect(flow.state).toEqual({ pending: false, handingOver: false, error: null });
  });
});
