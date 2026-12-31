// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AsyncPanel, panelState } from '@/components/AsyncPanel';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('panelState', () => {
  it('lets a payload already on screen win over loading and over a failed refresh', () => {
    expect(panelState({ data: null, error: null, loading: true })).toBe('loading');
    expect(panelState({ data: null, error: 'x', loading: false })).toBe('error');
    expect(panelState({ data: null, error: null, loading: false })).toBe('empty');
    expect(panelState({ data: {}, error: null, loading: true })).toBe('ready');
    expect(panelState({ data: {}, error: 'x', loading: false })).toBe('ready-with-error');
  });
});

function stubFetch(handler: (n: number) => Response | Promise<Response>) {
  let calls = 0;
  vi.stubGlobal('fetch', vi.fn(async () => handler(++calls)));
  return () => calls;
}

describe('AsyncPanel', () => {
  it('announces loading politely, then shows the view', async () => {
    stubFetch(() => new Response(JSON.stringify({ n: 1 }), { status: 200 }));
    render(<AsyncPanel<{ n: number }> path="/api/x" label="Campaigns">{(d) => <p>value {d.n}</p>}</AsyncPanel>);
    const loading = screen.getByRole('status');
    expect(loading.getAttribute('aria-live')).toBe('polite');
    expect(loading.textContent).toBe('Loading campaigns…');
    expect(await screen.findByText('value 1')).toBeTruthy();
  });

  it('shows a ghost layout while loading: a status for screen readers, a hold-back class, and the skeleton hidden from them', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    const { container } = render(<AsyncPanel<{ n: number }> path="/api/x" label="The board" variant="board">{() => <p>never</p>}</AsyncPanel>);
    const status = screen.getByRole('status');
    expect(status.getAttribute('aria-busy')).toBe('true');
    // Held back so a fast load never flashes it.
    expect(status.className).toContain('enter-late');
    expect(status.textContent).toBe('Loading the board…');
    const skeleton = container.querySelector('[data-skeleton="board"]');
    expect(skeleton).not.toBeNull();
    expect(skeleton?.closest('[aria-hidden="true"]')).not.toBeNull();
    // Five lanes, each with ghost cards.
    expect(container.querySelectorAll('[data-skeleton="board"] .sk-sweep').length).toBeGreaterThanOrEqual(5);
  });

  it.each([['people', 'people'], ['generic', 'generic'], [undefined, 'generic']] as const)('loading variant %s renders the %s skeleton', (variant, expected) => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    const { container } = render(<AsyncPanel<{ n: number }> path="/api/x" label="People" {...(variant === undefined ? {} : { variant })}>{() => <p>never</p>}</AsyncPanel>);
    expect(container.querySelector(`[data-skeleton="${expected}"]`)).not.toBeNull();
  });

  it('drops the old view and its local state when the path changes, with no key from the caller', async () => {
    stubFetch((n) => new Response(JSON.stringify({ n }), { status: 200 }));
    const view = () => <input aria-label="filter" defaultValue="" />;
    const { rerender } = render(<AsyncPanel<{ n: number }> path="/api/a">{view}</AsyncPanel>);
    fireEvent.change(await screen.findByLabelText('filter'), { target: { value: 'acme' } });
    rerender(<AsyncPanel<{ n: number }> path="/api/b">{view}</AsyncPanel>);
    expect(((await screen.findByLabelText('filter')) as HTMLInputElement).value).toBe('');
  });

  it('keeps the view mounted (and its local state) when the reload key changes, then swaps in the new data', async () => {
    const calls = stubFetch((n) => new Response(JSON.stringify({ n }), { status: 200 }));
    const View = ({ n }: { n: number }) => <input aria-label="filter" defaultValue="" data-n={n} />;
    const { rerender } = render(<AsyncPanel<{ n: number }> path="/api/x" reloadKey={0}>{(d) => <View n={d.n} />}</AsyncPanel>);
    const box = (await screen.findByLabelText('filter')) as HTMLInputElement;
    fireEvent.change(box, { target: { value: 'acme' } });

    rerender(<AsyncPanel<{ n: number }> path="/api/x" reloadKey={1}>{(d) => <View n={d.n} />}</AsyncPanel>);
    // Never "Loading…" in between, and the same input element survives with what was typed.
    expect(screen.queryByText(/Loading/)).toBeNull();
    await waitFor(() => expect(calls()).toBe(2));
    await waitFor(() => expect((screen.getByLabelText('filter') as HTMLElement).dataset.n).toBe('2'));
    expect(screen.getByLabelText('filter')).toBe(box);
    expect(box.value).toBe('acme');
  });

  it('never hands the previous path\'s payload to the view when the path changes (list -> detail)', async () => {
    stubFetch(() => new Response(JSON.stringify({ campaigns: [] }), { status: 200 }));
    const seen: unknown[] = [];
    const view = (d: { campaigns?: unknown[]; campaign?: { id: string } }) => {
      seen.push(d);
      // A detail view reads payload.campaign; the list payload has none and would crash it.
      return <p>{d.campaign === undefined ? 'list' : d.campaign.id}</p>;
    };
    const { rerender } = render(<AsyncPanel<{ campaigns?: unknown[]; campaign?: { id: string } }> path="/api/campaigns">{view}</AsyncPanel>);
    expect(await screen.findByText('list')).toBeTruthy();
    seen.length = 0;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ campaign: { id: 'cmp_1' } }), { status: 200 })));
    rerender(<AsyncPanel<{ campaigns?: unknown[]; campaign?: { id: string } }> path="/api/campaign/cmp_1">{view}</AsyncPanel>);
    // The detail path is loading: the list payload must not be rendered by the detail view.
    expect(seen).toEqual([]);
    expect(await screen.findByText('cmp_1')).toBeTruthy();
  });

  it('with keepPrevious, a changed path keeps the old payload on screen (busy) until the new one arrives', async () => {
    stubFetch(() => new Response(JSON.stringify({ n: 1 }), { status: 200 }));
    const { rerender, container } = render(<AsyncPanel<{ n: number }> path="/api/x?by=a" keepPrevious="n">{(d) => <p>value {d.n}</p>}</AsyncPanel>);
    expect(await screen.findByText('value 1')).toBeTruthy();
    stubFetch(() => new Response(JSON.stringify({ n: 2 }), { status: 200 }));
    rerender(<AsyncPanel<{ n: number }> path="/api/x?by=b" keepPrevious="n">{(d) => <p>value {d.n}</p>}</AsyncPanel>);
    expect(screen.queryByText(/Loading/)).toBeNull();
    expect(screen.getByText('value 1')).toBeTruthy();
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(await screen.findByText('value 2')).toBeTruthy();
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it('keepPrevious only carries over a payload loaded under the same key', async () => {
    stubFetch(() => new Response(JSON.stringify({ campaigns: [] }), { status: 200 }));
    const { rerender } = render(<AsyncPanel<{ campaigns?: unknown[]; campaign?: { id: string } }> path="/api/campaigns" keepPrevious="list">{(d) => <p>{d.campaign === undefined ? 'list' : d.campaign.id}</p>}</AsyncPanel>);
    expect(await screen.findByText('list')).toBeTruthy();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ campaign: { id: 'cmp_1' } }), { status: 200 })));
    rerender(<AsyncPanel<{ campaigns?: unknown[]; campaign?: { id: string } }> path="/api/campaign/cmp_1" keepPrevious="detail">{(d) => <p>{d.campaign === undefined ? 'list' : d.campaign.id}</p>}</AsyncPanel>);
    // A different key: the list payload is not handed to the detail view.
    expect(screen.queryByText('list')).toBeNull();
    expect(await screen.findByText('cmp_1')).toBeTruthy();
  });

  it('does not show an earlier path\'s old payload or error when returning to it while another path loads', async () => {
    let release: (r: Response) => void = () => {};
    const gate = new Promise<Response>((resolve) => { release = resolve; });
    const fetchMock = vi.fn(async (url: string) => (url === '/api/b' ? gate : new Response(JSON.stringify({ n: 1 }), { status: 200 })));
    vi.stubGlobal('fetch', fetchMock);
    const view = (d: { n: number }) => <p>value {d.n}</p>;
    const { rerender } = render(<AsyncPanel<{ n: number }> path="/api/a" label="A">{view}</AsyncPanel>);
    expect(await screen.findByText('value 1')).toBeTruthy();
    rerender(<AsyncPanel<{ n: number }> path="/api/b" label="B">{view}</AsyncPanel>); // B is held open
    rerender(<AsyncPanel<{ n: number }> path="/api/a" label="A">{view}</AsyncPanel>);
    // A's old payload from before B started is not shown as ready while A refetches.
    expect(screen.queryByText('value 1')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Loading a…');
    release(new Response('{"n":2}', { status: 200 }));
    expect(await screen.findByText('value 1')).toBeTruthy();
  });

  it('with remember, coming back to a path draws its last payload at once, with no loading state, and refreshes it', async () => {
    let release: (r: Response) => void = () => {};
    const gate = new Promise<Response>((resolve) => { release = resolve; });
    let second = false;
    vi.stubGlobal('fetch', vi.fn(async () => { if (second) return gate; return new Response('{"n":1}', { status: 200 }); }));
    const view = (d: { n: number }) => <p>value {d.n}</p>;
    const first = render(<AsyncPanel<{ n: number }> path="/api/remembered" label="R" remember>{view}</AsyncPanel>);
    expect(await screen.findByText('value 1')).toBeTruthy();
    first.unmount();
    second = true;
    render(<AsyncPanel<{ n: number }> path="/api/remembered" label="R" remember>{view}</AsyncPanel>);
    expect(screen.getByText('value 1')).toBeTruthy();
    expect(screen.queryByText('Loading r…')).toBeNull();
    release(new Response('{"n":2}', { status: 200 }));
    expect(await screen.findByText('value 2')).toBeTruthy();
  });

  it('says what failed, with a Try again that refetches', async () => {
    const calls = stubFetch((n) => (n === 1 ? new Response('boom', { status: 500 }) : new Response(JSON.stringify({ n: 7 }), { status: 200 })));
    render(<AsyncPanel<{ n: number }> path="/api/x" label="Insights">{(d) => <p>value {d.n}</p>}</AsyncPanel>);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Insights could not load.');
    expect(alert.textContent).toContain('boom');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('value 7')).toBeTruthy();
    expect(calls()).toBe(2);
  });

  it('keeps showing the old data, with an alert and a retry, when a refresh fails', async () => {
    stubFetch((n) => (n === 1 ? new Response(JSON.stringify({ n: 1 }), { status: 200 }) : new Response('down', { status: 503 })));
    const { rerender } = render(<AsyncPanel<{ n: number }> path="/api/x" reloadKey={0}>{(d) => <p>value {d.n}</p>}</AsyncPanel>);
    await screen.findByText('value 1');
    rerender(<AsyncPanel<{ n: number }> path="/api/x" reloadKey={1}>{(d) => <p>value {d.n}</p>}</AsyncPanel>);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Could not refresh');
    expect(screen.getByText('value 1')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('starts clean when the path changes: a different payload shape is never shown', async () => {
    stubFetch(() => new Response(JSON.stringify({ n: 1 }), { status: 200 }));
    const { rerender } = render(<AsyncPanel<{ n: number }> path="/api/a">{(d) => <p>a {d.n}</p>}</AsyncPanel>);
    await screen.findByText('a 1');
    rerender(<AsyncPanel<{ n: number }> path="/api/b">{(d) => <p>b {d.n}</p>}</AsyncPanel>);
    expect(screen.queryByText('a 1')).toBeNull();
    expect(await screen.findByText('b 1')).toBeTruthy();
  });
});
