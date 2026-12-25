import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach } from 'vitest';
import { SqliteStateStore } from '../../src/store/sqlite-state.js';
import { Store } from '../../src/store/repository.js';

export interface TempDir {
  readonly dir: string;
}

export interface TempStore extends TempDir {
  readonly statePath: string;
  readonly store: Store;
}

/** A fresh temp directory for every test in the enclosing scope, removed afterwards. Register it before any hook that reads it. */
export function useTempDir(): TempDir {
  let dir = '';
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-test-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { get dir() { return dir; } };
}

/** A temp directory plus a Store on a SQLite state file inside it. `now` is read on every call, so it can follow a test's clock. */
export function useTempStore(now: () => Date = () => new Date()): TempStore {
  const tmp = useTempDir();
  let store: Store;
  beforeEach(() => { store = new Store({ stateFile: new SqliteStateStore(path.join(tmp.dir, 'state.db')), now }); });
  return {
    get dir() { return tmp.dir; },
    get statePath() { return path.join(tmp.dir, 'state.db'); },
    get store() { return store; },
  };
}
