import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AppError } from '../../../src/errors.js';
import {
  DEFAULT_CHAT_CONFIG,
  chatConnection,
  readChatConfig,
  readChatKey,
  redact,
  writeChatConfig,
  writeChatKey,
} from '../../../src/agent/chat/config.js';

const dirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-config-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

function invalid(fn: () => unknown): void {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('INVALID_INPUT');
    return;
  }
  throw new Error('expected INVALID_INPUT');
}

describe('chat key storage', () => {
  it('trims whitespace and one pair of surrounding quotes', () => {
    const dir = tempDir();
    writeChatKey(dir, '  "sk-or-v1-abcd1234"\n');
    expect(readChatKey(dir)).toBe('sk-or-v1-abcd1234');
    writeChatKey(dir, "'sk-or-v1-wxyz9876'");
    expect(readChatKey(dir)).toBe('sk-or-v1-wxyz9876');
  });

  it('rejects an empty key and a key with inner whitespace', () => {
    const dir = tempDir();
    invalid(() => writeChatKey(dir, '   '));
    invalid(() => writeChatKey(dir, '""'));
    invalid(() => writeChatKey(dir, 'sk-or v1'));
    expect(readChatKey(dir)).toBeNull();
  });

  it('writes the key file 0600 inside a 0700 directory', () => {
    const dir = path.join(tempDir(), 'data');
    writeChatKey(dir, 'sk-or-v1-abcd1234');
    expect(fs.statSync(path.join(dir, 'openrouter-key')).mode & 0o777).toBe(0o600);
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
  });

  it('returns null when no key is stored', () => {
    expect(readChatKey(tempDir())).toBeNull();
  });
});

describe('chatConnection', () => {
  it('reports last4 and never the key', () => {
    const dir = tempDir();
    const key = 'sk-or-v1-secretabcd1234';
    expect(chatConnection(dir)).toEqual({ connected: false, last4: null, model: null, maxSteps: 20, maxSpendUsd: 0.5 });
    writeChatKey(dir, key);
    const conn = chatConnection(dir);
    expect(conn.connected).toBe(true);
    expect(conn.last4).toBe('1234');
    expect(JSON.stringify(conn)).not.toContain(key);
  });
});

describe('chat config', () => {
  it('returns defaults on a missing file', () => {
    expect(readChatConfig(tempDir())).toEqual(DEFAULT_CHAT_CONFIG);
  });

  it('returns defaults on a corrupt file', () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'chat-config.json'), '{not json');
    expect(readChatConfig(dir)).toEqual(DEFAULT_CHAT_CONFIG);
  });

  it('merges a patch and persists it', () => {
    const dir = tempDir();
    const next = writeChatConfig(dir, { model: 'anthropic/claude-sonnet-4.5', maxSteps: 10 });
    expect(next).toEqual({ model: 'anthropic/claude-sonnet-4.5', maxSteps: 10, maxSpendUsd: 0.5 });
    expect(readChatConfig(dir)).toEqual(next);
    expect(writeChatConfig(dir, { maxSpendUsd: 2 })).toEqual({ ...next, maxSpendUsd: 2 });
  });

  it('rejects out-of-range limits with INVALID_INPUT', () => {
    const dir = tempDir();
    invalid(() => writeChatConfig(dir, { maxSteps: 0 }));
    invalid(() => writeChatConfig(dir, { maxSteps: 51 }));
    invalid(() => writeChatConfig(dir, { maxSteps: 2.5 }));
    invalid(() => writeChatConfig(dir, { maxSpendUsd: 0 }));
    invalid(() => writeChatConfig(dir, { maxSpendUsd: 20.01 }));
    invalid(() => writeChatConfig(dir, { maxSpendUsd: Number.NaN }));
    expect(readChatConfig(dir)).toEqual(DEFAULT_CHAT_CONFIG);
  });
});

describe('redact', () => {
  it('replaces every occurrence of the key', () => {
    expect(redact('x sk-abc y', 'sk-abc')).toBe('x [key] y');
    expect(redact('sk-abc sk-abc', 'sk-abc')).toBe('[key] [key]');
  });

  it('leaves the text alone with no key', () => {
    expect(redact('x y', null)).toBe('x y');
    expect(redact('x y', '')).toBe('x y');
  });
});
