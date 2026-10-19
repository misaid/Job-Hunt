import { randomUUID } from 'node:crypto';
import { AppError } from '../errors.js';
import type { StateFile, StateDoc } from './state.js';
import type { Campaign, CampaignStatus } from '../types.js';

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
}
