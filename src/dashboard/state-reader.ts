import fs from 'node:fs';
import { StateFile, defaultState, type StateDoc } from '../store/state.js';

export interface StateReader {
  read(): StateDoc;
}

/**
 * Reads state.json and never writes it. The MCP process persists atomically
 * (`state.json.tmp` + rename), so a read always sees a complete file; the
 * mtime/size stamp avoids re-parsing on every request and picks up a change on
 * the next one. A torn or unparseable file keeps the last good document instead
 * of blanking the dashboard.
 */
export function createStateReader(statePath: string): StateReader {
  let cached: StateDoc = defaultState();
  let stamp: string | null = null;

  return {
    read(): StateDoc {
      let next: string | null;
      try {
        const stat = fs.statSync(statePath);
        next = `${stat.mtimeMs}:${stat.size}`;
      } catch {
        // No state file yet is a valid store: an empty dashboard beats an error.
        next = null;
      }

      if (next === null) {
        cached = defaultState();
        stamp = null;
        return cached;
      }
      if (next === stamp) return cached;

      try {
        // A fresh StateFile per change: StateFile caches internally, so reusing
        // one instance would keep serving the document it parsed first.
        cached = new StateFile(statePath).doc();
        stamp = next;
      } catch {
        // Keep the last good parse rather than going blank mid-write.
      }
      return cached;
    },
  };
}
