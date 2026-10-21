import fs from 'node:fs';
import path from 'node:path';

export function mediaAttemptsPath(dataDir: string): string {
  return path.join(dataDir, 'media-attempts.json');
}

export function loadMediaAttempts(dataDir: string): Record<string, string> {
  try {
    const raw = fs.readFileSync(mediaAttemptsPath(dataDir), 'utf8');
    const parsed = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') {
        const date = Date.parse(value);
        if (!isNaN(date)) {
          result[key] = value;
        }
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function saveMediaAttempts(dataDir: string, attempts: Record<string, string>): void {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const target = mediaAttemptsPath(dataDir);
  const tmp = `${target}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(attempts), { mode: 0o600 });
  fs.renameSync(tmp, target);
}
