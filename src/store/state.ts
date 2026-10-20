import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_SETTINGS } from '../config.js';
import { AppError } from '../errors.js';
import type { Approval, Campaign, Interaction, Job, MediaRecord, Person, Settings, Target, Variant } from '../types.js';

export interface StateDoc {
  version: 1;
  campaigns: Campaign[];
  jobs: Job[];
  people: Person[];
  targets: Target[];
  interactions: Interaction[];
  approvals: Approval[];
  variants: Variant[];
  media: MediaRecord[];
  settings: Settings;
}

export function defaultState(): StateDoc {
  return {
    version: 1,
    campaigns: [],
    jobs: [],
    people: [],
    targets: [],
    interactions: [],
    approvals: [],
    variants: [],
    media: [],
    settings: { ...DEFAULT_SETTINGS },
  };
}

export class StateFile {
  private cached: StateDoc | null = null;

  constructor(private readonly filePath: string) {}

  doc(): StateDoc {
    if (this.cached) return this.cached;
    if (!fs.existsSync(this.filePath)) {
      this.cached = defaultState();
      return this.cached;
    }
    const raw = fs.readFileSync(this.filePath, 'utf8');
    let parsed: Partial<StateDoc>;
    try {
      parsed = JSON.parse(raw) as Partial<StateDoc>;
      if (parsed.version !== 1 || !Array.isArray(parsed.campaigns)) throw new Error('unexpected shape');
    } catch {
      throw new AppError(
        'INVALID_INPUT',
        `State file at ${this.filePath} is not valid JSON for this server.`,
        `Inspect or move ${this.filePath} aside, then retry. The file has been left untouched.`,
        { statePath: this.filePath },
      );
    }
    const base = defaultState();
    this.cached = {
      ...base,
      ...parsed,
      campaigns: parsed.campaigns ?? [],
      jobs: parsed.jobs ?? [],
      people: parsed.people ?? [],
      targets: parsed.targets ?? [],
      interactions: parsed.interactions ?? [],
      approvals: parsed.approvals ?? [],
      variants: parsed.variants ?? [],
      media: parsed.media ?? [],
      settings: { ...base.settings, ...(parsed.settings ?? {}) },
    };
    return this.cached;
  }

  persist(): void {
    const target = this.doc();
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(target, null, 2), { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, this.filePath);
  }
}
