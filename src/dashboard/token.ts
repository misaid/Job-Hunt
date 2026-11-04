import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The dashboard token is a bearer secret for every route, so it lives in the
 * data directory (0700) with a 0600 file rather than being regenerated on each
 * start. A rotating token invalidates the one thing a single-user local tool
 * needs to be usable: a bookmark.
 */
const TOKEN_BYTES = 24;
const TOKEN_PATTERN = /^[a-f0-9]{48}$/;

export function dashboardTokenPath(dataDir: string): string {
  return path.join(dataDir, 'dashboard-token');
}

/** Set this to start with a fresh token (the old bookmark and cookie stop working). */
export const ROTATE_TOKEN_ENV = 'LINKEDIN_MCP_ROTATE_DASHBOARD_TOKEN';

/** True when the environment asks for a fresh token. */
export function shouldRotateToken(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env[ROTATE_TOKEN_ENV]?.trim().toLowerCase();
  return value === '1' || value === 'true';
}

export function loadOrCreateDashboardToken(dataDir: string, rotate = false): string {
  const file = dashboardTokenPath(dataDir);
  if (!rotate) {
    try {
      const existing = fs.readFileSync(file, 'utf8').trim();
      // Anything that is not the shape we issue is treated as absent: a truncated
      // or hand-edited file must never become a weak credential.
      if (TOKEN_PATTERN.test(existing)) return existing;
    } catch {
      // Missing or unreadable: fall through and issue a new one.
    }
  }

  const token = crypto.randomBytes(TOKEN_BYTES).toString('hex');
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  // Write beside the file and rename, so a crash never leaves a half-written credential.
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${token}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
  return token;
}
