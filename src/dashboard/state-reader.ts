import fs from 'node:fs';
import { StateFile, defaultState, type StateDoc } from '../store/state.js';
import { readStateReadOnly } from '../store/sqlite-state.js';

export interface StateReader {
  read(): StateDoc;
}

function stampOf(file: string): string | null {
  try {
    const stat = fs.statSync(file);
    return `${stat.ino}:${stat.mtimeMs}:${stat.size}`;
  } catch {
    return null;
  }
}

/**
 * Reads the state and never writes it.
 *
 * With `dbPath` given and present, the state comes from the SQLite database through a read-only
 * connection (`readStateReadOnly`: no write lock, no DDL, no new files). Its stamp covers the main
 * file and the -wal file, because a commit lands in the WAL and a checkpoint lands in the main file.
 *
 * Otherwise it reads the legacy state.json. The MCP persists that atomically (`state.json.tmp` +
 * rename), so a read always sees a complete file; the mtime/size stamp avoids re-parsing on every
 * request and picks up a change on the next one.
 *
 * Either way, a torn or unreadable source keeps the last good document instead of blanking the
 * dashboard, and no source at all is an empty dashboard.
 */
export function createStateReader(statePath: string, dbPath?: string): StateReader {
  let cached: StateDoc = defaultState();
  let stamp: string | null = null;

  return {
    read(): StateDoc {
      const dbStamp = dbPath ? stampOf(dbPath) : null;
      const source: 'db' | 'json' | null = dbStamp !== null ? 'db' : stampOf(statePath) !== null ? 'json' : null;

      if (source === null) {
        // No state yet is a valid store: an empty dashboard beats an error.
        cached = defaultState();
        stamp = null;
        return cached;
      }
      const next = source === 'db'
        ? `db:${dbStamp}:${stampOf(`${dbPath}-wal`) ?? '-'}`
        : `json:${stampOf(statePath)}`;
      if (next === stamp) return cached;

      try {
        // A fresh StateFile per change: StateFile caches internally, so reusing
        // one instance would keep serving the document it parsed first.
        cached = source === 'db' ? readStateReadOnly(dbPath as string) : new StateFile(statePath).doc();
        stamp = next;
      } catch {
        // Keep the last good read rather than going blank mid-write.
      }
      return cached;
    },
  };
}
