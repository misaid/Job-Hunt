import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/errors.js';
import { createCdpTransport, type CdpChannel, type CdpRequest, type CdpResponse } from '../../src/browser/extension/transport.js';

class FakeChannel implements CdpChannel {
  readonly sent: CdpRequest[] = [];
  private handler: ((msg: CdpResponse) => void) | null = null;
  private eventHandlers = new Set<(msg: { method: string; params?: unknown }) => void>();
  private disconnectHandlers = new Set<() => void>();
  online = true;
  isConnected(): boolean { return this.online; }
  send(msg: CdpRequest): void { this.sent.push(msg); }
  onResponse(cb: (msg: CdpResponse) => void): () => void { this.handler = cb; return () => { this.handler = null; }; }
  onEvent(cb: (msg: { method: string; params?: unknown }) => void): () => void { this.eventHandlers.add(cb); return () => { this.eventHandlers.delete(cb); }; }
  onDisconnect(cb: () => void): () => void { this.disconnectHandlers.add(cb); return () => { this.disconnectHandlers.delete(cb); }; }
  reply(msg: CdpResponse): void { this.handler?.(msg); }
  event(msg: { method: string; params?: unknown }): void { for (const handler of this.eventHandlers) handler(msg); }
  disconnect(): void { for (const handler of this.disconnectHandlers) handler(); }
}

describe('createCdpTransport', () => {
  it('correlates responses by id', async () => {
    const channel = new FakeChannel();
    const t = createCdpTransport(channel);
    const p = t.send('Runtime.evaluate', { expression: '1+1' }, 1000);
    channel.reply({ id: channel.sent[0]!.id, result: { result: { value: 2 } } });
    await expect(p).resolves.toEqual({ result: { value: 2 } });
  });

  it('rejects after timeout and ignores a late response', async () => {
    const channel = new FakeChannel();
    const t = createCdpTransport(channel, () => 1);
    const p = t.send('Page.navigate', { url: 'https://example.test' }, 10);
    await expect(p).rejects.toThrow(/timed out/);
    channel.reply({ id: channel.sent[0]!.id, result: { ok: true } });
    expect(t.pendingCount()).toBe(0);
  });

  it('surfaces CDP errors', async () => {
    const channel = new FakeChannel();
    const t = createCdpTransport(channel);
    const p = t.send('Input.dispatchMouseEvent', {}, 1000);
    channel.reply({ id: channel.sent[0]!.id, error: { message: 'No tab' } });
    await expect(p).rejects.toThrow('No tab');
  });

  it('dispatches CDP events without resolving request promises', async () => {
    const channel = new FakeChannel();
    const t = createCdpTransport(channel);
    const events: unknown[] = [];
    t.onEvent((msg) => events.push(msg));
    const p = t.send('Runtime.evaluate', { expression: '1' }, 1000);
    const event = { method: 'Page.frameNavigated', params: { frame: { id: 'f' } } };
    channel.event(event);
    expect(events).toEqual([event]);
    expect(t.pendingCount()).toBe(1);
    channel.reply({ id: channel.sent[0]!.id, result: { ok: true } });
    await expect(p).resolves.toEqual({ ok: true });
  });

  it('rejects every pending request when the channel disconnects', async () => {
    const channel = new FakeChannel();
    const t = createCdpTransport(channel);
    const first = t.send('Runtime.evaluate', {}, 1000);
    const second = t.send('Page.navigate', {}, 1000);
    channel.disconnect();
    await expect(first).rejects.toThrow(/disconnected/);
    await expect(second).rejects.toThrow(/disconnected/);
    expect(t.pendingCount()).toBe(0);
  });

  it('rejects a synchronous send failure and refuses sends after close', async () => {
    const channel = new FakeChannel();
    channel.send = () => { throw new Error('socket gone'); };
    const t = createCdpTransport(channel);
    await expect(t.send('Runtime.evaluate', {}, 1000)).rejects.toThrow('socket gone');
    expect(t.pendingCount()).toBe(0);
    t.close();
    await expect(t.send('Runtime.evaluate', {}, 1000)).rejects.toThrow(/closed/);
  });

  it('fails fast with EXTENSION_OFFLINE, sending nothing, when no extension is connected', async () => {
    const channel = new FakeChannel();
    channel.online = false;
    const t = createCdpTransport(channel);
    const started = Date.now();
    const failure = await t.send('Runtime.evaluate', {}, 10_000).catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(AppError);
    expect(failure).toMatchObject({ code: 'EXTENSION_OFFLINE' });
    expect(Date.now() - started).toBeLessThan(500);
    expect(channel.sent).toEqual([]);
    expect(t.pendingCount()).toBe(0);
  });

  it('sends normally once the extension is connected again', async () => {
    const channel = new FakeChannel();
    channel.online = false;
    const t = createCdpTransport(channel);
    await expect(t.send('Runtime.evaluate', {}, 1000)).rejects.toMatchObject({ code: 'EXTENSION_OFFLINE' });
    channel.online = true;
    const p = t.send('Runtime.evaluate', {}, 1000);
    channel.reply({ id: channel.sent[0]!.id, result: { ok: true } });
    await expect(p).resolves.toEqual({ ok: true });
  });
});
