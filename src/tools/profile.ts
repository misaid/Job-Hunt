import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { AppError } from '../errors.js';

export interface ProfileInput {
  headline: string;
  summary: string;
  skills: string[];
  targetRoles?: string[];
  proofPoints: string[];
  location?: string;
  links?: string[];
}

export async function saveMyProfile(deps: Deps, input: ProfileInput) {
  const summary = input.summary.trim();
  if (summary === '') throw new AppError('INVALID_INPUT', 'summary is required', 'Describe your background in a sentence or two.');
  if ([...summary].length > 4_000) throw new AppError('INVALID_INPUT', 'summary is too long', 'Keep the summary under 4,000 characters.');
  const profile = deps.store.saveProfile({
    headline: input.headline,
    summary,
    skills: input.skills,
    targetRoles: input.targetRoles ?? [],
    proofPoints: input.proofPoints,
    ...(input.location !== undefined ? { location: input.location } : {}),
    ...(input.links !== undefined ? { links: input.links } : {}),
  });
  return { profile };
}

export async function getMyProfile(deps: Deps, _input: Record<string, never>) {
  return { profile: deps.store.getProfile() };
}

export function registerProfileTools(server: McpServer, deps: Deps): void {
  registerTool(server, deps, 'save_my_profile', 'Save your own background so drafts and job-fit scores use real details.', z.object({
    headline: z.string().max(200),
    summary: z.string().max(4_000),
    skills: z.array(z.string().max(60)).max(30),
    targetRoles: z.array(z.string().max(120)).max(10).optional(),
    proofPoints: z.array(z.string().max(300)).max(20),
    location: z.string().max(120).optional(),
    links: z.array(z.string().max(300)).max(10).optional(),
  }), saveMyProfile);
  registerTool(server, deps, 'get_my_profile', 'Read the saved candidate profile.', z.object({}), getMyProfile);
}
