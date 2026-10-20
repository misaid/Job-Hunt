import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import { createMediaSink } from '../../src/media/sink.js';
import { loadConfig } from '../../src/config.js';

let dir: string;
let store: Store;
let sink: ReturnType<typeof createMediaSink>;
const NOW = new Date('2026-10-20T12:00:00.000Z');

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => NOW });
  sink = createMediaSink(store, { ...loadConfig({}), dataDir: dir });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('MediaSink.capture', () => {
  it('writes the png into the private media directory and records it', async () => {
    const record = await sink.capture({ kind: 'person', key: 'dana-reed', source: 'search' }, async (abs) => {
      fs.writeFileSync(abs, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    });

    expect(record).toMatchObject({ kind: 'person', key: 'dana-reed', file: 'media/people/dana-reed.png', source: 'search' });
    const abs = path.join(dir, 'media', 'people', 'dana-reed.png');
    expect(fs.existsSync(abs)).toBe(true);
    expect(fs.statSync(abs).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.join(dir, 'media', 'people')).mode & 0o777).toBe(0o700);
    expect(store.getMedia('person', 'dana-reed')).toBeDefined();
  });

  it('records nothing and throws nothing when the screenshot fails', async () => {
    const record = await sink.capture({ kind: 'person', key: 'dana-reed', source: 'search' }, async () => {
      throw new Error('locator resolved to no element');
    });

    expect(record).toBeUndefined();
    expect(store.listMedia()).toEqual([]);
  });

  it('records nothing for a zero-byte image', async () => {
    const record = await sink.capture({ kind: 'company', key: 'acme', source: 'company_page' }, async (abs) => {
      fs.writeFileSync(abs, '');
    });

    expect(record).toBeUndefined();
    expect(store.listMedia()).toEqual([]);
  });

  it('replaces the bytes and keeps one record on recapture', async () => {
    const write = (body: string) => async (abs: string) => { fs.writeFileSync(abs, body); };
    await sink.capture({ kind: 'person', key: 'dana-reed', source: 'search' }, write('first'));
    await sink.capture({ kind: 'person', key: 'dana-reed', source: 'backfill' }, write('second-with-more-bytes'));

    expect(store.listMedia()).toHaveLength(1);
    expect(fs.readFileSync(path.join(dir, 'media', 'people', 'dana-reed.png'), 'utf8')).toBe('second-with-more-bytes');
  });
});
