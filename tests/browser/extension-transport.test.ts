import { describe, expect, it } from 'vitest';
import { createCdpTransport, type CdpChannel, type CdpRequest, type CdpResponse } from '../../src/browser/extension/transport.js';

class FakeChannel implements CdpChannel {
  readonly sent: CdpRequest[] = [];
  private handler: ((msg: CdpResponse) => void) | null = null;
  send(msg: CdpRequest): void { this.sent.push(msg); }
  onResponse(cb: (msg: CdpResponse) => void): () => void { this.handler = cb; return () => { this.handler = null; }; }
  reply(msg: CdpResponse): void { this.handler?.(msg); }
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
});
