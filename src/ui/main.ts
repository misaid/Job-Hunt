import type { CampaignDetailPayload, CampaignsPayload, JobsPayload, PeoplePayload, PerfPayload, SummaryPayload } from '../shared/api-contract.js';
import { formatAge } from './format.js';
import { renderPerformance } from './performance.js';
import { renderCampaignDetail, renderCampaigns, renderJobs, renderPeople } from './tables.js';
import { renderToday } from './today.js';

type Tab = 'today' | 'performance' | 'campaigns' | 'jobs' | 'people';
type GroupBy = 'variant' | 'company' | 'day';

const view = document.getElementById('view') as HTMLElement;
const generated = document.getElementById('generated') as HTMLElement;
let tab: Tab = 'today';
let groupBy: GroupBy = 'variant';
let campaignId: string | null = null;

async function get<T>(path: string): Promise<T> {
  const response = await fetch(path, { headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return await response.json() as T;
}

function fail(message: string): void {
  view.innerHTML = `<p class="empty">${message}</p>`;
}

async function render(): Promise<void> {
  for (const button of document.querySelectorAll<HTMLButtonElement>('.bar nav button')) {
    button.classList.toggle('active', button.dataset.tab === tab);
  }
  try {
    if (campaignId !== null && tab === 'campaigns') {
      const detail = await get<CampaignDetailPayload>(`/api/campaign/${encodeURIComponent(campaignId)}`);
      view.innerHTML = renderCampaignDetail(detail);
      return;
    }
    if (tab === 'today') {
      const payload = await get<SummaryPayload>('/api/summary');
      view.innerHTML = renderToday(payload, new Date());
      generated.textContent = `as of ${formatAge(payload.generatedAt, new Date())}`;
      return;
    }
    if (tab === 'performance') {
      const payload = await get<PerfPayload>(`/api/perf?groupBy=${encodeURIComponent(groupBy)}`);
      view.innerHTML = `<div class="panel"><div class="chips">${['variant', 'company', 'day'].map((option) => `<button class="link" data-group="${option}">by ${option}</button>`).join('')}</div></div>${renderPerformance(payload, groupBy)}`;
      return;
    }
    if (tab === 'campaigns') {
      const payload = await get<CampaignsPayload>('/api/campaigns');
      view.innerHTML = `<div class="panel">${renderCampaigns(payload)}</div>`;
      return;
    }
    if (tab === 'jobs') {
      const payload = await get<JobsPayload>('/api/jobs');
      view.innerHTML = `<div class="panel">${renderJobs(payload)}</div>`;
      return;
    }
    const payload = await get<PeoplePayload>('/api/people');
    view.innerHTML = `<div class="panel">${renderPeople(payload)}</div>`;
  } catch (err) {
    fail(err instanceof Error ? err.message : 'could not load the dashboard');
  }
}

// Delegated click handler: one listener for the whole view.
document.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  const tabButton = target.closest<HTMLElement>('[data-tab]');
  if (tabButton?.dataset.tab) {
    tab = tabButton.dataset.tab as Tab;
    campaignId = null;
    void render();
    return;
  }
  const groupButton = target.closest<HTMLElement>('[data-group]');
  if (groupButton?.dataset.group) {
    groupBy = groupButton.dataset.group as GroupBy;
    void render();
    return;
  }
  const openButton = target.closest<HTMLElement>('[data-open-campaign]');
  if (openButton?.dataset.openCampaign) {
    campaignId = openButton.dataset.openCampaign;
    tab = 'campaigns';
    void render();
    return;
  }
  if (target.closest('[data-back]')) {
    campaignId = null;
    void render();
    return;
  }
  if (target.id === 'refresh') {
    void render();
    return;
  }
});

// Capture-phase listener: image errors do not bubble, so delegation must
// use the capture phase. Removing the broken <img> reveals the monogram.
document.addEventListener('error', (event) => {
  const el = event.target;
  if (el instanceof HTMLImageElement && el.classList.contains('avatar')) {
    el.remove();
  }
}, true);

void render();
