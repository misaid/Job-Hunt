import type { CampaignDetailPayload, CampaignsPayload, JobsPayload, PeoplePayload } from '../shared/api-contract.js';
import { formatCount } from './format.js';
import { chip, escapeHtml, mediaImg } from './render-kit.js';

function table(headers: string[], rows: string[], variant = ''): string {
  return `<table class="grid${variant === '' ? '' : ` ${variant}`}"><thead><tr>${headers.map((header) => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

function workplaceLabel(value: string): string {
  return value.replace(/_/g, ' ');
}

export function renderCampaigns(payload: CampaignsPayload): string {
  if (payload.campaigns.length === 0) return '<p class="empty">No campaigns yet. Create one from your AI client.</p>';
  const rows = payload.campaigns.map((campaign) => `<tr data-campaign="${escapeHtml(campaign.campaignId)}">
    <td class="with-media">${mediaImg('company', campaign.companyMediaKey, campaign.company)}<span>${escapeHtml(campaign.company)}</span></td>
    <td>${escapeHtml(campaign.roleTitle)}</td>
    <td>${chip(campaign.status)}</td>
    <td class="num">${formatCount(campaign.targets)}</td>
    <td class="num">${formatCount(campaign.contacted)}</td>
    <td class="num">${formatCount(campaign.accepted)}</td>
    <td class="num">${formatCount(campaign.replied)}</td>
    <td class="num">${campaign.topScore === null ? '—' : formatCount(campaign.topScore)}</td>
    <td><button class="link" data-open-campaign="${escapeHtml(campaign.campaignId)}">detail</button></td>
  </tr>`);
  return table(['company', 'role', 'status', 'targets', 'contacted', 'accepted', 'replied', 'top score', ''], rows);
}

export function renderJobs(payload: JobsPayload): string {
  if (payload.jobs.length === 0) return '<p class="empty">No jobs yet. Run search_jobs from your AI client.</p>';
  const rows = payload.jobs.map((job) => `<tr>
    <td class="with-media">${mediaImg('company', job.mediaKey, job.company)}<span>${escapeHtml(job.company)}</span></td>
    <td><a href="${escapeHtml(job.url)}" rel="noreferrer noopener" target="_blank">${escapeHtml(job.title)}</a></td>
    <td>${escapeHtml(job.location)}</td>
    <td>${escapeHtml(workplaceLabel(job.workplaceType))}</td>
    <td>${escapeHtml(job.postedText)}</td>
    <td>${chip(job.status, `status-${job.status}`)}</td>
  </tr>`);
  return table(['company', 'title', 'location', 'workplace', 'posted', 'status'], rows, 'dense');
}

export function renderPeople(payload: PeoplePayload): string {
  if (payload.people.length === 0) return '<p class="empty">No people yet. Search for people in a campaign.</p>';
  const rows = payload.people
    .slice()
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
    .map((person) => `<tr>
      <td class="with-media">${mediaImg('person', person.mediaKey, person.name)}<span>${escapeHtml(person.name)}</span></td>
      <td>${escapeHtml(person.headline)}</td>
      <td>${escapeHtml(person.company)}</td>
      <td>${person.degree === null ? '—' : escapeHtml(String(person.degree))}</td>
      <td>${escapeHtml(person.relationship)}</td>
      <td>${person.status === null ? '—' : chip(person.status, `status-${person.status}`)}</td>
      <td class="num">${person.score === null ? '—' : formatCount(person.score)}</td>
      <td><a href="${escapeHtml(person.profileUrl)}" rel="noreferrer noopener" target="_blank">profile</a></td>
    </tr>`);
  return table(['name', 'headline', 'company', 'degree', 'relationship', 'status', 'score', ''], rows);
}

export function renderCampaignDetail(payload: CampaignDetailPayload): string {
  const { campaign, targets } = payload;
  const header = `<div class="detail-head">
    <button class="link" data-back>← all campaigns</button>
    <h2>${escapeHtml(campaign.company)} — ${escapeHtml(campaign.roleTitle)}</h2>
    <div class="chips">${chip(campaign.status)}${chip(`${formatCount(campaign.targets)} targets`)}${chip(`${formatCount(campaign.accepted)} accepted`)}</div>
    ${campaign.jobUrl === null ? '' : `<p class="note"><a href="${escapeHtml(campaign.jobUrl)}" rel="noreferrer noopener" target="_blank">job posting</a></p>`}
  </div>`;
  const body = targets.length === 0
    ? '<p class="empty">No targets in this campaign yet.</p>'
    : table(['name', 'headline', 'company', 'degree', 'relationship', 'status', 'score', ''], targets.map((target) => `<tr>
      <td class="with-media">${mediaImg('person', target.mediaKey, target.name)}<span>${escapeHtml(target.name)}</span></td>
      <td>${escapeHtml(target.headline)}</td>
      <td>${escapeHtml(target.company)}</td>
      <td>${target.degree === null ? '—' : escapeHtml(String(target.degree))}</td>
      <td>${escapeHtml(target.relationship)}</td>
      <td>${target.status === null ? '—' : chip(target.status, `status-${target.status}`)}</td>
      <td class="num">${formatCount(target.score ?? 0)}</td>
      <td><a href="${escapeHtml(target.profileUrl)}" rel="noreferrer noopener" target="_blank">profile</a></td>
    </tr>`));
  return `${header}${body}`;
}
