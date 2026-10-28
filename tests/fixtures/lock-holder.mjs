// Plain-JS lock holder: writes <dataDir>/mcp.lock, removes it on SIGTERM and exits.
import fs from 'node:fs';
import path from 'node:path';

const file = path.join(process.argv[2], 'mcp.lock');
const now = new Date().toISOString();
const tmp = `${file}.${process.pid}.tmp`;
fs.writeFileSync(
  tmp,
  JSON.stringify({ pid: process.pid, startedAt: now, lastActivityAt: now, busy: false, dashboardUrl: null }),
);
fs.linkSync(tmp, file); // atomic publish: never visible half-written
fs.unlinkSync(tmp);
process.on('SIGTERM', () => {
  try { fs.unlinkSync(file); } catch { /* already gone */ }
  process.exit(0);
});
setInterval(() => {}, 1000);
