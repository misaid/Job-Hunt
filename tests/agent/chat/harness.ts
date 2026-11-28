import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../../../src/config.js';
import { buildStandbyDeps, type MutableDeps } from '../../../src/deps.js';
import type { ClaudeRunner } from '../../../src/agent/claude-draft.js';
import type { ModelTurn } from '../../../src/agent/chat/openrouter.js';
import type { TraceSink } from '../../../src/agent/chat/loop.js';

/** A temp data dir and real standby deps with the humanizer gate on. `dirName` lets a test put text in the path. */
export function tempDeps(dirName = 'chat-guards-'): { dir: string; deps: MutableDeps } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), dirName));
  const config = loadConfig({
    LINKEDIN_MCP_DATA_DIR: path.join(dir, 'data'),
    JOBHUNT_DIR: path.join(dir, 'jobhunt'),
    JOBHUNT_REQUIRE_HUMANIZER: '1',
  });
  fs.mkdirSync(config.dataDir, { recursive: true });
  return { dir, deps: buildStandbyDeps(config) };
}

const DAY_MS = 86_400_000;

/** Two connected people messaged 10 days ago (so a follow-up is due), one campaign, one new job. */
export function seedStore(deps: MutableDeps): { campaignId: string; people: Array<{ id: string; name: string }>; jobId: string } {
  const { store } = deps;
  const campaign = store.createCampaign({ company: 'Acme', roleTitle: 'Engineer', jobDescription: 'Build things.' });
  const tenDaysAgo = new Date(deps.now().getTime() - 10 * DAY_MS);
  const people = [
    { slug: 'dana-rivera', name: 'Dana Rivera' },
    { slug: 'sam-okafor', name: 'Sam Okafor' },
  ].map(({ slug, name }) => {
    const person = store.upsertPerson({ profileSlug: slug, name, headline: 'Engineer at Acme', company: 'Acme', profileUrl: `https://www.linkedin.com/in/${slug}/`, degree: 1 });
    store.setPersonRelationship(person.id, 'connected', 1);
    store.upsertTarget(campaign.id, person.id, 70, { functionRelevance: 40, persona: 18, personaKind: 'peer', degreeBonus: 8, mutualBonus: 4, unknownTitlePenalty: 0, total: 70 });
    store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, text: `Hi ${name.split(' ')[0]}, I applied to the Acme engineer role.`, outcome: 'ok', at: tenDaysAgo });
    return { id: person.id, name };
  });
  const { job } = store.upsertJob({
    postingId: '4100000001', title: 'Backend Engineer', company: 'Acme', location: 'Remote', workplaceType: 'remote',
    url: 'https://www.linkedin.com/jobs/view/4100000001/', postedText: '1 day ago', postedAt: null,
  });
  return { campaignId: campaign.id, people, jobId: job.id };
}

/** The draft the humanizer prompt carries between its <data> tags. */
export function draftFromPrompt(prompt: string): string {
  const m = /<data>\n([\s\S]*?)\n<\/data>/.exec(prompt);
  return m ? m[1]! : '';
}

/** A humanizer runner that makes one small, fact-keeping edit: "I wanted to" becomes "I want to". */
export const fakeHumanizer: ClaudeRunner = async (prompt) => draftFromPrompt(prompt).replace('I wanted to', 'I want to');

/** A JSONL trace sink writing to `file`, one event per line. */
export function jsonlTrace(file: string): TraceSink {
  return { write: (event) => fs.appendFileSync(file, `${JSON.stringify(event)}\n`) };
}

export function readJsonl(file: string): Array<Record<string, unknown>> {
  return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l) as Record<string, unknown>);
}

/**
 * Turns the `model_response` lines of a trace back into a fakeModel script. `vars` maps the scrubbed
 * placeholders (such as `<person:1>`) to the ids of the store the replay runs against.
 */
export function traceToScript(lines: Array<Record<string, unknown>>, vars: Record<string, string> = {}): ModelTurn[] {
  const fill = (text: string): string => Object.entries(vars).reduce((t, [token, value]) => t.split(token).join(value), text);
  return lines
    .filter((l) => l.type === 'model_response')
    .map((l) => JSON.parse(fill(JSON.stringify({ message: l.message, model: l.model, usage: l.usage }))) as ModelTurn);
}

const ISO_RE = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g;

/**
 * Makes a trace line stable and anonymous: every id and name in `tokens` becomes its placeholder,
 * any other generated id (approval, interaction) becomes `<id:N>` in order of first sight, timestamps
 * become `<time>` and durations 0.
 */
export function scrubber(tokens: Record<string, string>): (line: Record<string, unknown>) => Record<string, unknown> {
  const seen = new Map<string, string>();
  const order = Object.entries(tokens).sort((a, b) => b[0].length - a[0].length);
  return (line) => {
    let text = JSON.stringify(line);
    for (const [real, token] of order) text = text.split(real).join(token);
    text = text.replace(/\b(?:[a-z]+_)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, (id) => {
      if (!seen.has(id)) seen.set(id, `<id:${seen.size + 1}>`);
      return seen.get(id)!;
    });
    text = text.replace(ISO_RE, '<time>');
    const out = JSON.parse(text) as Record<string, unknown>;
    if (typeof out.ms === 'number') out.ms = 0;
    return out;
  };
}
