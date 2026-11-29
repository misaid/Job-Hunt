import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AppError } from '../../../src/errors.js';
import type { ChatRunState } from '../../../src/shared/api-contract.js';
import type { ChatMessage } from '../../../src/agent/chat/openrouter.js';
import {
  appendTurns,
  createChat,
  deleteChat,
  getChat,
  getRunState,
  historyFor,
  interruptStaleRunStates,
  isChatId,
  isRunId,
  listChats,
  listRunningRunStates,
  newChatId,
  newRunId,
  pruneRunStates,
  pruneTraces,
  renameChat,
  runStatePath,
  saveRunState,
  titleFrom,
  traceFile,
  traceSink,
  type StoredTurn,
} from '../../../src/agent/chat/store.js';

const dirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-store-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

const T0 = new Date('2026-11-24T10:00:00.000Z');
const T1 = new Date('2026-11-24T11:00:00.000Z');

function turn(n: number, role: 'user' | 'assistant', text: string, modelMessages?: ChatMessage[]): StoredTurn {
  return {
    id: `t${n}`,
    at: T0.toISOString(),
    role,
    text,
    events: [],
    modelMessages: modelMessages ?? [{ role, content: text }],
  };
}

function mode(file: string): number {
  return fs.statSync(file).mode & 0o777;
}

function throwsInvalid(fn: () => unknown): void {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('INVALID_INPUT');
    return;
  }
  throw new Error('expected an INVALID_INPUT AppError');
}

describe('ids', () => {
  it('generates fixed-shape ids and validates them', () => {
    const c = newChatId();
    const r = newRunId();
    expect(c).toMatch(/^c_[0-9a-f]{16}$/);
    expect(r).toMatch(/^r_[0-9a-f]{16}$/);
    expect(isChatId(c)).toBe(true);
    expect(isRunId(r)).toBe(true);
    expect(isChatId(r)).toBe(false);
    expect(isRunId(c)).toBe(false);
    expect(newChatId()).not.toBe(c);
  });

  it('rejects ids with a different shape', () => {
    for (const bad of ['../x', '/etc/passwd', 'c_../../x', 'c_0123456789abcdef/x', 'c_0123456789ABCDEF', 'c_short', '', 'traces', 'c_0123456789abcdef.json']) {
      expect(isChatId(bad)).toBe(false);
    }
    expect(isChatId(undefined as unknown as string)).toBe(false);
  });
});

describe('chat files', () => {
  it('round-trips a chat with 0600 file and 0700 dir', () => {
    const dir = tempDir();
    const chat = createChat(dir, T0);
    expect(isChatId(chat.id)).toBe(true);
    expect(chat.turns).toEqual([]);
    expect(chat.createdAt).toBe(T0.toISOString());
    const file = path.join(dir, 'chats', `${chat.id}.json`);
    expect(mode(file)).toBe(0o600);
    expect(mode(path.join(dir, 'chats'))).toBe(0o700);
    expect(getChat(dir, chat.id)).toEqual(chat);

    const next = appendTurns(dir, chat.id, [turn(1, 'user', 'hello there'), turn(2, 'assistant', 'hi')], T1);
    expect(next.turns).toHaveLength(2);
    expect(next.updatedAt).toBe(T1.toISOString());
    expect(next.createdAt).toBe(T0.toISOString());
    expect(next.title).toBe('hello there');
    expect(getChat(dir, chat.id)).toEqual(next);
    expect(mode(file)).toBe(0o600);
    expect(fs.readdirSync(path.join(dir, 'chats')).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('keeps a renamed title when turns are appended', () => {
    const dir = tempDir();
    const chat = createChat(dir, T0);
    const renamed = renameChat(dir, chat.id, '  My chat  ', T1);
    expect(renamed.title).toBe('My chat');
    const next = appendTurns(dir, chat.id, [turn(1, 'user', 'something else')], T1);
    expect(next.title).toBe('My chat');
  });

  it('two appends in a row both land', () => {
    const dir = tempDir();
    const chat = createChat(dir, T0);
    appendTurns(dir, chat.id, [turn(1, 'user', 'a')], T1);
    appendTurns(dir, chat.id, [turn(2, 'assistant', 'b')], T1);
    expect(getChat(dir, chat.id)!.turns.map((t) => t.id)).toEqual(['t1', 't2']);
  });

  it('getChat gives null for a missing chat and for bad ids', () => {
    const dir = tempDir();
    expect(getChat(dir, newChatId())).toBeNull();
    expect(getChat(dir, '../x')).toBeNull();
    expect(getChat(dir, '/etc/passwd')).toBeNull();
  });

  it('getChat gives null for a corrupt file', () => {
    const dir = tempDir();
    const chat = createChat(dir, T0);
    fs.writeFileSync(path.join(dir, 'chats', `${chat.id}.json`), '{not json');
    expect(getChat(dir, chat.id)).toBeNull();
  });

  it('refuses a bad id for every write', () => {
    const dir = tempDir();
    for (const bad of ['../x', '/tmp/evil', 'c_0123456789abcdef/../x', 'a/b', '']) {
      throwsInvalid(() => appendTurns(dir, bad, [turn(1, 'user', 'x')], T0));
      throwsInvalid(() => renameChat(dir, bad, 'x', T0));
      throwsInvalid(() => deleteChat(dir, bad));
      throwsInvalid(() => traceSink(dir, bad, newRunId()));
      throwsInvalid(() => traceSink(dir, newChatId(), bad));
    }
    expect(fs.existsSync(path.join(dir, 'x.json'))).toBe(false);
  });

  it('appendTurns and renameChat on a missing chat give NOT_FOUND', () => {
    const dir = tempDir();
    const id = newChatId();
    for (const fn of [() => appendTurns(dir, id, [], T0), () => renameChat(dir, id, 'x', T0)]) {
      try {
        fn();
        throw new Error('expected throw');
      } catch (err) {
        expect((err as AppError).code).toBe('NOT_FOUND');
      }
    }
  });

  it('titleFrom trims to 60 characters and collapses whitespace', () => {
    expect(titleFrom('  hello\n  world  ')).toBe('hello world');
    const long = 'x'.repeat(100);
    expect(titleFrom(long)).toHaveLength(60);
    expect(titleFrom('   ')).toBe('New chat');
  });
});

describe('listChats', () => {
  it('lists newest first with a preview', () => {
    const dir = tempDir();
    const a = createChat(dir, new Date('2026-11-24T08:00:00Z'));
    const b = createChat(dir, new Date('2026-11-24T09:00:00Z'));
    appendTurns(dir, a.id, [turn(1, 'user', 'q'), turn(2, 'assistant', 'a'.repeat(300))], new Date('2026-11-24T12:00:00Z'));
    const list = listChats(dir);
    expect(list.map((c) => c.id)).toEqual([a.id, b.id]);
    expect(list[0]!.preview).toHaveLength(100);
    expect(list[0]!.preview).toBe('a'.repeat(100));
    expect(list[1]!.preview).toBe('');
  });

  it('uses the last user turn when there is no assistant turn', () => {
    const dir = tempDir();
    const a = createChat(dir, T0);
    appendTurns(dir, a.id, [turn(1, 'user', 'only a question')], T1);
    expect(listChats(dir)[0]!.preview).toBe('only a question');
  });

  it('marks a corrupt file as unreadable, ignores other files, and never throws', () => {
    const dir = tempDir();
    const good = createChat(dir, T0);
    const badId = newChatId();
    const badFile = path.join(dir, 'chats', `${badId}.json`);
    fs.writeFileSync(badFile, '{oops');
    const mtime = new Date('2026-01-02T03:04:05.000Z');
    fs.utimesSync(badFile, mtime, mtime);
    fs.writeFileSync(path.join(dir, 'chats', 'notes.txt'), 'hi');
    fs.writeFileSync(path.join(dir, 'chats', 'random.json'), '{}');
    fs.writeFileSync(path.join(dir, 'chats', `${good.id}.json.123.tmp`), 'x');
    const list = listChats(dir);
    expect(list).toHaveLength(2);
    expect(list.find((c) => c.id === badId)).toEqual({
      id: badId,
      title: 'Unreadable chat',
      updatedAt: mtime.toISOString(),
      preview: '',
      unreadable: true,
    });
    expect(list.find((c) => c.id === good.id)!.unreadable).toBeUndefined();
  });

  it('treats valid JSON of the wrong shape as unreadable', () => {
    const dir = tempDir();
    const id = newChatId();
    fs.mkdirSync(path.join(dir, 'chats'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'chats', `${id}.json`), JSON.stringify({ id, turns: 'nope' }));
    expect(listChats(dir)[0]!.unreadable).toBe(true);
    expect(getChat(dir, id)).toBeNull();
  });

  it('gives an empty list when there is no chats dir', () => {
    expect(listChats(tempDir())).toEqual([]);
  });
});

describe('deleteChat', () => {
  it('removes the chat and its traces but never the change log or other chats', () => {
    const dir = tempDir();
    const a = createChat(dir, T0);
    const b = createChat(dir, T0);
    const log = path.join(dir, 'chat-changes.log');
    fs.writeFileSync(log, 'permanent\n');
    const sinkA = traceSink(dir, a.id, newRunId());
    sinkA.write({ type: 'x' });
    const sinkB = traceSink(dir, b.id, newRunId());
    sinkB.write({ type: 'y' });

    deleteChat(dir, a.id);
    expect(getChat(dir, a.id)).toBeNull();
    expect(fs.existsSync(path.dirname(sinkA.path))).toBe(false);
    expect(fs.existsSync(sinkB.path)).toBe(true);
    expect(getChat(dir, b.id)).not.toBeNull();
    expect(fs.readFileSync(log, 'utf8')).toBe('permanent\n');
  });

  it('is fine for a chat that does not exist', () => {
    expect(() => deleteChat(tempDir(), newChatId())).not.toThrow();
  });
});

describe('historyFor', () => {
  function chatWith(turns: StoredTurn[]) {
    return { id: newChatId(), title: 't', createdAt: '', updatedAt: '', turns };
  }

  it('flattens model messages in order', () => {
    const chat = chatWith([turn(1, 'user', 'a'), turn(2, 'assistant', 'b')]);
    expect(historyFor(chat)).toEqual([
      { role: 'user', content: 'a' },
      { role: 'assistant', content: 'b' },
    ]);
  });

  it('caps at maxTurns stored turns, dropping from the front only', () => {
    const turns = Array.from({ length: 30 }, (_, i) => turn(i, i % 2 === 0 ? 'user' : 'assistant', `m${i}`));
    const chat = chatWith(turns);
    expect(historyFor(chat)).toHaveLength(20);
    expect(historyFor(chat)[0]!.content).toBe('m10');
    expect(historyFor(chat, 3).map((m) => m.content)).toEqual(['m27', 'm28', 'm29']);
    expect(chat.turns).toHaveLength(30);
  });

  it('never starts with a tool message or splits a tool-call turn', () => {
    const call = { id: 'k1', type: 'function' as const, function: { name: 'list_jobs', arguments: '{}' } };
    const assistantWithTools = turn(2, 'assistant', 'done', [
      { role: 'assistant', content: null, tool_calls: [call] },
      { role: 'tool', content: 'result', tool_call_id: 'k1' },
      { role: 'assistant', content: 'done' },
    ]);
    const chat = chatWith([turn(1, 'user', 'go'), assistantWithTools, turn(3, 'user', 'next'), turn(4, 'assistant', 'ok')]);
    const kept = historyFor(chat, 3);
    expect(kept.map((m) => m.role)).toEqual(['assistant', 'tool', 'assistant', 'user', 'assistant']);
    expect(kept[0]!.tool_calls).toHaveLength(1);
    const small = historyFor(chat, 2);
    expect(small.map((m) => m.content)).toEqual(['next', 'ok']);
    // Every tool message follows an assistant message that has its tool call.
    const open = new Set<string>();
    for (const m of kept) {
      for (const c of m.tool_calls ?? []) open.add(c.id);
      if (m.role === 'tool') expect(open.has(m.tool_call_id!)).toBe(true);
    }
  });

  it('drops leading orphan tool messages from malformed data', () => {
    const chat = chatWith([
      turn(1, 'assistant', 'x', [
        { role: 'tool', content: 'orphan', tool_call_id: 'zz' },
        { role: 'assistant', content: 'x' },
      ]),
    ]);
    expect(historyFor(chat).map((m) => m.role)).toEqual(['assistant']);
  });
});

describe('traces', () => {
  it('appends JSON lines at 0600 and reports its path', () => {
    const dir = tempDir();
    const chatId = newChatId();
    const runId = newRunId();
    const sink = traceSink(dir, chatId, runId);
    expect(sink.path).toBe(path.join(dir, 'chats', 'traces', chatId, `${runId}.jsonl`));
    sink.write({ type: 'step', n: 1 });
    sink.write({ type: 'tool_result', text: 'a\nb' });
    const lines = fs.readFileSync(sink.path, 'utf8').trimEnd().split('\n');
    expect(lines.map((l) => JSON.parse(l))).toEqual([
      { type: 'step', n: 1 },
      { type: 'tool_result', text: 'a\nb' },
    ]);
    expect(mode(sink.path)).toBe(0o600);
    expect(mode(path.dirname(sink.path))).toBe(0o700);
    expect(traceFile(dir, chatId, runId)).toBe(sink.path);
  });

  it('writes lines unchanged, without truncating', () => {
    const dir = tempDir();
    const sink = traceSink(dir, newChatId(), newRunId());
    const text = 'z'.repeat(10_000);
    sink.write({ text });
    expect(JSON.parse(fs.readFileSync(sink.path, 'utf8')).text).toBe(text);
  });

  it('does not throw into the run when a write fails', () => {
    const dir = tempDir();
    const sink = traceSink(dir, newChatId(), newRunId());
    sink.write({ ok: 1 });
    fs.rmSync(path.dirname(sink.path), { recursive: true, force: true });
    fs.writeFileSync(path.dirname(sink.path), 'a file where the dir was');
    expect(() => sink.write({ ok: 2 })).not.toThrow();
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => sink.write(circular)).not.toThrow();
  });

  it('traceFile gives null for a missing trace and for bad ids', () => {
    const dir = tempDir();
    expect(traceFile(dir, newChatId(), newRunId())).toBeNull();
    expect(traceFile(dir, '../x', newRunId())).toBeNull();
    expect(traceFile(dir, newChatId(), '../../x')).toBeNull();
    expect(traceFile(dir, '/etc', '/passwd')).toBeNull();
  });

  it('pruneTraces keeps the newest N across chats and removes empty dirs', () => {
    const dir = tempDir();
    const chat1 = newChatId();
    const chat2 = newChatId();
    const made: { p: string; t: number }[] = [];
    const make = (chatId: string, t: number) => {
      const sink = traceSink(dir, chatId, newRunId());
      sink.write({ t });
      const when = new Date(Date.UTC(2026, 10, 24, 0, 0, t));
      fs.utimesSync(sink.path, when, when);
      made.push({ p: sink.path, t });
    };
    make(chat1, 1);
    make(chat2, 2);
    make(chat1, 3);
    make(chat2, 4);
    pruneTraces(dir, 2);
    const alive = made.filter((m) => fs.existsSync(m.p)).map((m) => m.t);
    expect(alive).toEqual([3, 4]);
    // chat1 and chat2 each still hold one trace, so both dirs remain
    expect(fs.existsSync(path.join(dir, 'chats', 'traces', chat1))).toBe(true);
    pruneTraces(dir, 1);
    expect(fs.existsSync(path.join(dir, 'chats', 'traces', chat1))).toBe(false);
    expect(fs.existsSync(made[3]!.p)).toBe(true);
  });

  it('pruneTraces defaults to 50, ignores strays and is fine with no traces dir', () => {
    const dir = tempDir();
    expect(() => pruneTraces(dir)).not.toThrow();
    const chat = newChatId();
    for (let i = 0; i < 52; i++) {
      const sink = traceSink(dir, chat, newRunId());
      sink.write({ i });
      const when = new Date(Date.UTC(2026, 10, 24, 0, 0, i));
      fs.utimesSync(sink.path, when, when);
    }
    const stray = path.join(dir, 'chats', 'traces', 'notes.txt');
    fs.writeFileSync(stray, 'keep me');
    pruneTraces(dir);
    expect(fs.readdirSync(path.join(dir, 'chats', 'traces', chat))).toHaveLength(50);
    expect(fs.existsSync(stray)).toBe(true);
  });
});

describe('run state', () => {
  const state = (id: string, status: ChatRunState['status']): ChatRunState => ({
    chatId: 'c_0000000000000001',
    runId: id,
    status,
    startedAt: T0.toISOString(),
    endedAt: status === 'running' ? null : T1.toISOString(),
    pendingText: 'Find jobs.',
    events: [{ type: 'step', n: 1 }],
    ...(status === 'running' ? {} : {
      summary: {
        runId: id, stop: 'done', steps: 1, spendUsd: 0, spendEstimated: false,
        promptTokens: 10, completionTokens: 5,
      },
    }),
  });

  it('saves and reads a run state atomically, with generated ids only', () => {
    const dir = tempDir();
    const id = 'r_0000000000000001';
    expect(runStatePath(dir, 'c_0000000000000001', id)).toBe(
      path.join(dir, 'chats', 'traces', 'c_0000000000000001', `${id}.state.json`),
    );
    saveRunState(dir, state(id, 'running'));
    expect(getRunState(dir, 'c_0000000000000001', id)).toEqual(state(id, 'running'));
    expect(fs.statSync(runStatePath(dir, 'c_0000000000000001', id)).mode & 0o777).toBe(0o600);
    expect(getRunState(dir, '../etc', id)).toBeNull();
    expect(getRunState(dir, 'c_0000000000000001', 'r_bad')).toBeNull();
  });

  it('marks stale running states interrupted on activation, and prunes old states', () => {
    const dir = tempDir();
    const fresh = 'r_0000000000000002';
    const stale = 'r_0000000000000003';
    saveRunState(dir, state(fresh, 'running'));
    saveRunState(dir, state(stale, 'running'));
    expect(listRunningRunStates(dir)).toHaveLength(2);
    expect(interruptStaleRunStates(dir, T1)).toBe(2);
    expect(getRunState(dir, 'c_0000000000000001', stale)).toMatchObject({
      status: 'interrupted', endedAt: T1.toISOString(), error: 'The chat service restarted before this run finished.',
    });
    expect(listRunningRunStates(dir)).toEqual([]);
    fs.utimesSync(runStatePath(dir, 'c_0000000000000001', stale), T0, T0);
    pruneRunStates(dir, 1);
    expect(getRunState(dir, 'c_0000000000000001', fresh)).not.toBeNull();
    expect(getRunState(dir, 'c_0000000000000001', stale)).toBeNull();
  });
});
