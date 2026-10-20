import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../config.js';
import type { Store } from '../store/repository.js';
import type { MediaKind, MediaRecord, MediaSource } from '../types.js';
import { mediaAbsPath, mediaFileFor } from './paths.js';

export interface MediaCaptureInput {
  kind: MediaKind;
  key: string;
  source: MediaSource;
}

/**
 * The browser adapter hands over a thunk that writes the PNG bytes; the sink owns
 * where the file goes and how it is recorded. Capture is best-effort by design:
 * it returns undefined instead of throwing, so a page that will not produce a
 * picture never breaks the search or profile read that was doing real work.
 */
export interface MediaSink {
  capture(input: MediaCaptureInput, writePng: (absPath: string) => Promise<void>): Promise<MediaRecord | undefined>;
}

export function createMediaSink(store: Store, config: Config): MediaSink {
  return {
    async capture(input, writePng) {
      try {
        const file = mediaFileFor(input.kind, input.key);
        const abs = mediaAbsPath(config.dataDir, file);
        fs.mkdirSync(path.dirname(abs), { recursive: true, mode: 0o700 });
        await writePng(abs);
        const size = fs.statSync(abs).size;
        if (size === 0) {
          fs.rmSync(abs, { force: true });
          return undefined;
        }
        fs.chmodSync(abs, 0o600);
        return store.upsertMedia({ kind: input.kind, key: input.key, file, source: input.source });
      } catch {
        return undefined;
      }
    },
  };
}
