import fs from 'node:fs';
import { defaultState, type StateDoc } from '../store/state.js';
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
 * Reads the state from the SQLite database through a read-only connection (`readStateReadOnly`: no
 * write lock, no DDL, no new files) and never writes it. The stamp covers the main file and the -wal
 * file, because a commit lands in the WAL and a checkpoint lands in the main file, so a change is
 * picked up on the next read and nothing is re-read until then.
 *
 * A torn or unreadable database keeps the last good document instead of blanking the dashboard, and
 * no database at all is an empty dashboard.
 */
export function createStateReader(dbPath: string): StateReader {
  let cached: StateDoc = defaultState();
  let stamp: string | null = null;

  return {
    read(): StateDoc {
      const dbStamp = stampOf(dbPath);
      if (dbStamp === null) {
        // No state yet is a valid store: an empty dashboard beats an error.
        cached = defaultState();
        stamp = null;
        return cached;
      }
      const next = `db:${dbStamp}:${stampOf(`${dbPath}-wal`) ?? '-'}`;
      if (next === stamp) return cached;

      try {
        cached = readStateReadOnly(dbPath);
        stamp = next;
      } catch {
        // Keep the last good read rather than going blank mid-write.
      }
      return cached;
    },
  };
}
