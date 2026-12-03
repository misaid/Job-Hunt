import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser as PwBrowser, type BrowserContext, type CDPSession, type Page } from 'playwright';
import { CdpExtensionBrowser } from '../../src/browser/extension/browser.js';
import { createCdpTransport, type CdpChannel, type CdpEvent, type CdpResponse } from '../../src/browser/extension/transport.js';
import type { MediaRecord } from '../../src/types.js';
import type { MediaSink } from '../../src/media/sink.js';

/**
 * These tests drive the real CdpExtensionBrowser (real query shim, real CDP screenshot) against
 * a real Chromium. The mock-channel tests in extension-browser-media.test.ts echo back whatever
 * rect the fake returns, so they cannot notice a clip in the wrong coordinate space.
 */

const RED = [220, 20, 20] as const;
const BLUE = [20, 20, 220] as const;
const GREEN = [20, 200, 20] as const;

function solidPng(size: number, [r, g, b]: readonly [number, number, number]): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => [r, g, b]).flat())]);
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A CdpChannel over a real page's CDP session, as the extension's chrome.debugger bridge would be. */
function channelFor(session: CDPSession): CdpChannel {
  const responses = new Set<(msg: CdpResponse) => void>();
  const events = new Set<(msg: CdpEvent) => void>();
  const forward = (method: string): void => {
    // The session is untyped for arbitrary event names.
    (session as unknown as { on(m: string, cb: (params: unknown) => void): void }).on(method, (params) => {
      for (const handler of events) handler({ method, params });
    });
  };
  ['Page.frameNavigated', 'Page.loadEventFired', 'Page.javascriptDialogOpening'].forEach(forward);
  return {
    send(msg) {
      (session as unknown as { send(m: string, p?: unknown): Promise<unknown> })
        .send(msg.method, msg.params)
        .then((result) => { for (const handler of responses) handler({ id: msg.id, result }); })
        .catch((err: Error) => { for (const handler of responses) handler({ id: msg.id, error: { message: err.message } }); });
    },
    onResponse(cb) { responses.add(cb); return () => { responses.delete(cb); }; },
    onEvent(cb) { events.add(cb); return () => { events.delete(cb); }; },
  };
}

const LOGO_SRC = 'https://media.licdn.com/dms/image/C1/company-logo_200_200/0/1?e=1';
const BACKGROUND_SRC = 'https://media.licdn.com/dms/image/C1/company-background_10000/0/1?e=1';
const HOME_ICON_SRC = 'https://static.licdn.com/aero-v1/sc/h/home-icon.png';

function companyPage(): string {
  return `<!doctype html><html><body style="margin:0">
    <header style="height:60px"><img src="${HOME_ICON_SRC}" width="24" height="24"></header>
    <main>
      <img src="${BACKGROUND_SRC}" style="display:none">
      <div style="height:1400px;background:#eee">filler above the logo</div>
      <img src="${LOGO_SRC}" width="120" height="120" style="display:block;margin-left:40px">
      <div style="height:1400px;background:#eee">filler below the logo</div>
    </main></body></html>`;
}

let pw: PwBrowser;
let context: BrowserContext;
let page: Page;
let probe: Page;
const dirs: string[] = [];

beforeAll(async () => {
  pw = await chromium.launch({ headless: true });
  context = await pw.newContext({ viewport: { width: 800, height: 600 } });
  await context.addCookies([{ name: 'li_at', value: 'x'.repeat(120), domain: '.linkedin.com', path: '/', secure: true }]);
  await context.route('https://www.linkedin.com/**', (route) => route.fulfill({
    contentType: 'text/html',
    body: route.request().url().includes('/company/') ? companyPage() : '<html><body>feed</body></html>',
  }));
  await context.route(/licdn\.com/, (route) => {
    const url = route.request().url();
    const color = url.includes('company-logo') ? RED : url.includes('home-icon') ? BLUE : GREEN;
    return route.fulfill({ contentType: 'image/png', body: solidPng(200, color) });
  });
  page = await context.newPage();
  probe = await pw.newPage();
}, 60_000);

afterAll(async () => {
  await pw?.close();
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

async function dominantColor(file: string): Promise<{ r: number; g: number; b: number; width: number; height: number }> {
  const base64 = fs.readFileSync(file).toString('base64');
  return probe.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const [r, g, b] = ctx.getImageData(Math.floor(img.width / 2), Math.floor(img.height / 2), 1, 1).data;
    return { r: r!, g: g!, b: b!, width: img.width, height: img.height };
  }, base64);
}

async function capture(): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-real-media-'));
  dirs.push(dir);
  let written = '';
  const media: MediaSink = {
    async capture(input, writePng) {
      written = path.join(dir, 'capture.png');
      await writePng(written);
      return { id: 'm', kind: input.kind, key: input.key, file: 'capture.png', capturedAt: '2026-01-01T00:00:00.000Z', source: input.source } satisfies MediaRecord;
    },
  };
  const session = await context.newCDPSession(page);
  const browser = new CdpExtensionBrowser(createCdpTransport(channelFor(session)), {
    artifactsDir: dir,
    media,
    jobPagePause: async () => undefined,
  });
  await browser.captureCompanyMedia({ company: 'Acme', pageUrl: 'https://www.linkedin.com/company/2711891/' });
  expect(written).not.toBe('');
  return written;
}

describe('media capture in a real Chromium', () => {
  it('captures the logo, not the header icon, when the logo is far below the fold', async () => {
    const file = await capture();
    const shot = await dominantColor(file);
    expect({ width: shot.width, height: shot.height }).toEqual({ width: 120, height: 120 });
    expect([shot.r, shot.g, shot.b]).toEqual([...RED]);
  }, 60_000);
});
