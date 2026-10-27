// Plain-JS lock holder: writes <dataDir>/mcp.lock, removes it on SIGTERM and exits.
import fs from 'node:fs';
import path from 'node:path';

const file = path.join(process.argv[2], 'mcp.lock');
const now = new Date().toISOString();
fs.writeFileSync(
  file,
  JSON.stringify({ pid: process.pid, startedAt: now, lastActivityAt: now, busy: false, dashboardUrl: null }),
  { flag: 'wx' },
);
process.on('SIGTERM', () => {
  try { fs.unlinkSync(file); } catch { /* already gone */ }
  process.exit(0);
});
setInterval(() => {}, 1000);
