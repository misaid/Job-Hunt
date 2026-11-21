import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../config.js';
import type { StateDoc } from '../store/state.js';
import { loadCustomized } from '../prompts/store.js';
import type { MeFile, MePayload } from '../shared/api-contract.js';

/** Contents are shown for the short personal files only; longer ones are listed with their size. */
const TEXT_LIMIT = 20_000;
const FILES: { name: string; purpose: string }[] = [
  { name: 'profile.md', purpose: 'Your background, used to tailor resumes and drafts' },
  { name: 'preferences.md', purpose: 'What you are looking for' },
  { name: 'application-data.md', purpose: 'Facts reused to fill job applications' },
  { name: 'job-history.md', purpose: 'Log of jobs seen and applied to' },
  { name: 'humanized.json', purpose: 'Texts that passed the humanizer' },
];

const stat = (file: string): fs.Stats | null => {
  try { return fs.statSync(file); } catch { return null; }
};

function readFileInfo(dir: string, spec: { name: string; purpose: string }): MeFile | null {
  const file = path.join(dir, spec.name);
  const info = stat(file);
  if (info === null || !info.isFile()) return null;
  let text: string | null = null;
  if (spec.name.endsWith('.md') && info.size <= TEXT_LIMIT) {
    try { text = fs.readFileSync(file, 'utf8'); } catch { text = null; }
  }
  return { name: spec.name, purpose: spec.purpose, bytes: info.size, modifiedAt: info.mtime.toISOString(), text };
}

function clientNames(dataDir: string): string[] {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(dataDir, 'clients.json'), 'utf8'));
    return parsed !== null && typeof parsed === 'object' ? Object.keys(parsed).sort() : [];
  } catch {
    return [];
  }
}

function backups(dataDir: string): { count: number; bytes: number } {
  let count = 0;
  let bytes = 0;
  try {
    for (const name of fs.readdirSync(dataDir)) {
      if (!/^state\.(db|json)\.(bak|snap|v\d)/.test(name)) continue;
      const info = stat(path.join(dataDir, name));
      if (info?.isFile()) { count += 1; bytes += info.size; }
    }
  } catch { /* no data folder yet */ }
  return { count, bytes };
}

/**
 * The owner's own data in one read-only payload. It names what exists (clients, token, browser profile) and
 * never reads a secret's value into the result.
 */
export function mePayload(state: StateDoc, config: Pick<Config, 'dataDir' | 'jobhuntDir' | 'profileDir'>): MePayload {
  const files = FILES.flatMap((spec) => readFileInfo(config.jobhuntDir, spec) ?? []);
  let resumeFiles: string[] = [];
  try { resumeFiles = fs.readdirSync(path.join(config.jobhuntDir, 'resume')).sort(); } catch { /* none */ }
  const times = state.interactions.map((row) => row.at).sort();
  return {
    profile: state.profile,
    files,
    resumeFiles,
    stored: {
      people: state.people.length,
      campaigns: state.campaigns.length,
      jobs: state.jobs.length,
      messagesSent: state.interactions.filter((row) => row.type === 'message_sent').length,
      interactions: state.interactions.length,
      approvals: state.approvals.length,
      variants: state.variants.length,
      scheduledTasks: state.scheduledTasks.length,
      firstActivityAt: times[0] ?? null,
      lastActivityAt: times[times.length - 1] ?? null,
    },
    customPrompts: [...loadCustomized(config.dataDir)].sort(),
    connections: {
      mcpClients: clientNames(config.dataDir),
      dashboardToken: stat(path.join(config.dataDir, 'dashboard-token')) !== null,
      linkedinBrowserProfile: stat(config.profileDir)?.isDirectory() === true,
    },
    logs: ['usage.log', 'audit.log'].flatMap((name) => {
      const info = stat(path.join(config.dataDir, name));
      return info?.isFile() ? [{ name, bytes: info.size }] : [];
    }),
    backups: backups(config.dataDir),
    locations: { data: config.dataDir, jobhunt: config.jobhuntDir },
  };
}
