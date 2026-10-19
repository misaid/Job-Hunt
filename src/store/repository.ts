import { randomUUID } from 'node:crypto';
import { AppError } from '../errors.js';
import type { StateFile, StateDoc } from './state.js';
import type {
  Campaign,
  CampaignStatus,
  Degree,
  Person,
  RawPerson,
  Relationship,
  ScoreBreakdown,
  Target,
  TargetStatus,
} from '../types.js';

export interface CreateCampaignInput {
  company: string;
  roleTitle: string;
  jobDescription: string;
  companyUrl?: string;
  jobUrl?: string;
  appliedAt?: string;
}

export interface UpdateCampaignPatch {
  company?: string;
  roleTitle?: string;
  jobDescription?: string;
  jobUrl?: string;
  status?: CampaignStatus;
}

export interface StoreDeps {
  stateFile: StateFile;
  now: () => Date;
}

export interface ListTargetsFilter {
  campaignId?: string;
  status?: TargetStatus | TargetStatus[];
  minScore?: number;
  limit?: number;
}

export interface TargetRow {
  target: Target;
  person: Person;
}

export class Store {
  private readonly stateFile: StateFile;
  private readonly clock: () => Date;

  constructor(deps: StoreDeps) {
    this.stateFile = deps.stateFile;
    this.clock = deps.now;
  }

  raw(): StateDoc {
    return this.stateFile.doc();
  }

  private persist(): void {
    this.stateFile.persist();
  }

  createCampaign(input: CreateCampaignInput): Campaign {
    const company = input.company?.trim();
    const roleTitle = input.roleTitle?.trim();
    if (!company) throw new AppError('INVALID_INPUT', 'company is required', 'Pass the company name.');
    if (!roleTitle) throw new AppError('INVALID_INPUT', 'role title is required', 'Pass the role title you applied for.');
    const campaign: Campaign = {
      id: `cmp_${randomUUID()}`,
      company,
      roleTitle,
      jobDescription: input.jobDescription ?? '',
      status: 'active',
      createdAt: this.clock().toISOString(),
      ...(input.companyUrl ? { companyUrl: input.companyUrl } : {}),
      ...(input.jobUrl ? { jobUrl: input.jobUrl } : {}),
      ...(input.appliedAt ? { appliedAt: input.appliedAt } : {}),
    };
    this.raw().campaigns.push(campaign);
    this.persist();
    return campaign;
  }

  getCampaign(id: string): Campaign {
    const found = this.raw().campaigns.find((c) => c.id === id);
    if (!found) throw new AppError('NOT_FOUND', `No campaign with id ${id}`, 'Call list_campaigns to see valid ids.');
    return found;
  }

  listCampaigns(): Campaign[] {
    return [...this.raw().campaigns];
  }

  updateCampaign(id: string, patch: UpdateCampaignPatch): Campaign {
    const campaign = this.getCampaign(id);
    if (patch.company !== undefined) campaign.company = patch.company;
    if (patch.roleTitle !== undefined) campaign.roleTitle = patch.roleTitle;
    if (patch.jobDescription !== undefined) campaign.jobDescription = patch.jobDescription;
    if (patch.jobUrl !== undefined) campaign.jobUrl = patch.jobUrl;
    if (patch.status !== undefined) campaign.status = patch.status;
    this.persist();
    return campaign;
  }

  upsertPerson(input: RawPerson, opts: { mutualConnections?: number } = {}): Person {
    const slug = input.profileSlug?.trim();
    if (!slug) throw new AppError('INVALID_INPUT', 'profileSlug is required', 'Search results must include a profile slug.');
    const at = this.clock().toISOString();
    const existing = this.raw().people.find((p) => p.profileSlug === slug);
    if (existing) {
      existing.name = input.name || existing.name;
      existing.headline = input.headline ?? existing.headline;
      existing.company = input.company || existing.company;
      existing.profileUrl = input.profileUrl || existing.profileUrl;
      existing.degree = input.degree ?? existing.degree;
      if (input.location !== undefined) existing.location = input.location;
      if (opts.mutualConnections !== undefined) existing.mutualConnections = opts.mutualConnections;
      existing.lastSeenAt = at;
      this.persist();
      return existing;
    }
    const person: Person = {
      id: `per_${randomUUID()}`,
      profileSlug: slug,
      name: input.name,
      headline: input.headline ?? '',
      company: input.company,
      profileUrl: input.profileUrl,
      degree: input.degree ?? null,
      relationship: 'none',
      discoveredAt: at,
      lastSeenAt: at,
      ...(input.location !== undefined ? { location: input.location } : {}),
      ...(opts.mutualConnections !== undefined ? { mutualConnections: opts.mutualConnections } : {}),
    };
    this.raw().people.push(person);
    this.persist();
    return person;
  }

  getPerson(id: string): Person {
    const found = this.raw().people.find((p) => p.id === id);
    if (!found) throw new AppError('NOT_FOUND', `No person with id ${id}`, 'Search for people first, or call list_targets.');
    return found;
  }

  getPersonBySlug(slug: string): Person | undefined {
    return this.raw().people.find((p) => p.profileSlug === slug);
  }

  setPersonRelationship(personId: string, relationship: Relationship, degree?: Degree): Person {
    const person = this.getPerson(personId);
    person.relationship = relationship;
    if (degree !== undefined) person.degree = degree;
    this.persist();
    return person;
  }

  setPersonNote(personId: string, note: string): Person {
    const person = this.getPerson(personId);
    person.notes = note;
    this.persist();
    return person;
  }

  upsertTarget(campaignId: string, personId: string, score: number, scoreBreakdown: ScoreBreakdown): Target {
    this.getCampaign(campaignId);
    this.getPerson(personId);
    const existing = this.getTarget(campaignId, personId);
    if (existing) {
      existing.score = score;
      existing.scoreBreakdown = scoreBreakdown;
      existing.updatedAt = this.clock().toISOString();
      this.persist();
      return existing;
    }
    const target: Target = {
      campaignId, personId, score, scoreBreakdown,
      status: 'new',
      updatedAt: this.clock().toISOString(),
    };
    this.raw().targets.push(target);
    this.persist();
    return target;
  }

  getTarget(campaignId: string, personId: string): Target | undefined {
    return this.raw().targets.find((t) => t.campaignId === campaignId && t.personId === personId);
  }

  listTargets(filter: ListTargetsFilter = {}): TargetRow[] {
    const statuses = filter.status === undefined
      ? undefined
      : Array.isArray(filter.status) ? filter.status : [filter.status];
    const rows = this.raw().targets
      .filter((t) => filter.campaignId === undefined || t.campaignId === filter.campaignId)
      .filter((t) => statuses === undefined || statuses.includes(t.status))
      .filter((t) => filter.minScore === undefined || t.score >= filter.minScore)
      .map((t) => ({ target: t, person: this.getPerson(t.personId) }))
      .sort((a, b) => b.target.score - a.target.score);
    return filter.limit === undefined ? rows : rows.slice(0, filter.limit);
  }

  updateTargetStatus(campaignId: string, personId: string, status: TargetStatus, variant?: string): Target {
    const target = this.getTarget(campaignId, personId);
    if (!target) {
      throw new AppError('NOT_FOUND', `No target for person ${personId} in campaign ${campaignId}`, 'Run search_people for this campaign first.');
    }
    target.status = status;
    if (variant !== undefined) target.variant = variant;
    target.updatedAt = this.clock().toISOString();
    this.persist();
    return target;
  }
}
