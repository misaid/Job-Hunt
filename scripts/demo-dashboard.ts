/**
 * Runs the dashboard against throwaway fake data (no LinkedIn session, no real state).
 *   npx vite build && npx tsx scripts/demo-dashboard.ts [port]
 * Prints the URL; Ctrl+C removes the temp data directory.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { startDashboardServer } from '../src/dashboard/server.js';
import type { DashboardActions } from '../src/dashboard/actions.js';
import { openStore, seedDemo } from './review-screenshots/seed.js';

const port = Number(process.argv[2] ?? 0);
const TOKEN = 'demo-token';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-demo-'));
const store = openStore(dataDir);
seedDemo(store);

// Stand-ins for the browser-backed actions so the read, draft, review and send flow can be driven end to
// end. Nothing here opens a browser or touches LinkedIn. A send is recorded in the throwaway store so the
// queue, the counters and the thread move on as they would for real; the real approval gate lives in
// src/dashboard/actions-impl.ts.
const reviewed = new Map<string, string>();
const LIMIT = 300;
const checkDraft = (_personId: string, text: string): ReturnType<DashboardActions['checkDraft']> => {
  const problems: ReturnType<DashboardActions['checkDraft']>['problems'] = [];
  if (text.trim() === '') problems.push({ code: 'EMPTY', message: 'Write a message first.' });
  if (text.length > LIMIT) problems.push({ code: 'TOO_LONG', message: `Shorten the message to ${LIMIT} characters.` });
  if (/\[[^\]]+\]/.test(text)) problems.push({ code: 'UNRESOLVED_PLACEHOLDER', message: 'Replace the [bracketed] placeholder.' });
  return { ok: problems.length === 0, problems, charCount: text.length, limit: LIMIT };
};
const actions: DashboardActions = {
  async readAndDraft(personId) {
    const first = store.getPerson(personId).name.split(' ')[0] ?? 'there';
    const draft = `Thanks ${first}, that is helpful. Would a 15 minute call next week work for you?`;
    return {
      messages: [
        { direction: 'out', text: 'Hi, I applied for the role and would love to learn more about the team.', atText: 'Mon' },
        { direction: 'in', text: 'Happy to chat. What would you like to know?', atText: 'Tue' },
      ],
      sentiment: 'positive', draft, check: checkDraft(personId, draft),
    };
  },
  checkDraft,
  async review(personId, text) {
    const person = store.getPerson(personId);
    const approvalId = `demo-${Date.now()}`;
    reviewed.set(approvalId, text);
    return {
      approvalId, text, textHash: `demo-hash-${text.length}`,
      recipient: { personId, name: person.name, profileUrl: person.profileUrl, mediaKey: null },
      checks: ['Within the character limit', 'No placeholders left', 'Demo: nothing is really sent'],
      expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
    };
  },
  async send({ approvalId, personId }) {
    const text = reviewed.get(approvalId);
    if (text === undefined) throw new Error('Review the message before sending it.');
    reviewed.delete(approvalId);
    const sent = store.appendInteraction({ type: 'message_sent', personId, text, approvalId });
    return { status: 'sent', interactionAt: sent.at };
  },
};
const server = await startDashboardServer({
  config: { ...loadConfig({ LINKEDIN_MCP_DATA_DIR: dataDir }), dataDir, statePath: path.join(dataDir, 'state.json') },
  token: TOKEN, port, actions,
});
console.log(`Demo dashboard: http://127.0.0.1:${server.port}/?t=${TOKEN}`);
const stop = async (): Promise<void> => { await server.close().catch(() => undefined); fs.rmSync(dataDir, { recursive: true, force: true }); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
