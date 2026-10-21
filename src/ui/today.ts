import type { SummaryPayload } from '../shared/api-contract.js';
import { renderFunnel } from './charts.js';
import { formatAge, formatCount, formatPercent } from './format.js';
import { escapeHtml, mediaImg, rungCards } from './render-kit.js';

const EMPTY_BY_RUNG: Record<string, string> = {
  accepted_not_messaged: 'No one yet. Check accepted connections after your next batch of invites.',
  replied_awaiting: 'No replies waiting on you.',
  drafted_unsent: 'Nothing drafted and left unsent.',
  new_jobs: 'Nothing here yet. Run a job search from your AI client.',
  high_score_uncontacted: 'No uncontacted high scorers. Search for people in a campaign to fill this.',
};

export function renderToday(payload: SummaryPayload, now: Date): string {
  const { counts, rungs, funnel, pacing } = payload;

  const strip = [
    { label: 'sent', value: formatCount(counts.sent) },
    { label: 'accepted', value: formatCount(counts.accepted) },
    { label: 'replied', value: formatCount(counts.replied) },
    { label: 'accept rate', value: formatPercent(counts.acceptRate) },
    { label: 'people', value: formatCount(counts.people) },
    { label: 'jobs new', value: formatCount(counts.jobsNew) },
    { label: 'pending approvals', value: formatCount(counts.pendingApprovals) },
  ].map((cell) => `<div class="stat"><span class="stat-value">${cell.value}</span><span class="stat-label">${escapeHtml(cell.label)}</span></div>`).join('');

  const sections = rungs.groups.map((group) => `
    <section class="rung" data-rung="${group.rung}">
      <h2>${escapeHtml(group.label)} <span class="count">${formatCount(group.entries.length)}</span></h2>
      ${group.entries.length === 0
        ? `<p class="empty">${escapeHtml(EMPTY_BY_RUNG[group.rung] ?? 'Nothing here yet.')}</p>`
        : `<div class="cards">${group.entries.map((entry) => rungCards(entry, now)).join('')}</div>`}
    </section>`).join('');

  const pacingSvg = pacing.rows.length === 0 ? '' : renderPacingRows(pacing.rows);

  return `
    <div class="top-strip">${strip}</div>
    <div class="panel">
      <h2>Funnel</h2>
      ${renderFunnel(funnel.steps)}
    </div>
    <div class="panel">
      <h2>Pacing today</h2>
      ${pacingSvg}
    </div>
    <div class="ladder">${sections}</div>`;
}

function renderPacingRows(rows: SummaryPayload['pacing']['rows']): string {
  return rows.map((row) => {
    const daily = row.dailyCap === 0 ? 0 : Math.min(100, Math.round((row.today / row.dailyCap) * 100));
    const weekly = row.weeklyCap ? ` · ${formatCount(row.week)}/${formatCount(row.weeklyCap)} this week` : '';
    return `<div class="pacing">
      <span class="pacing-label">${escapeHtml(row.label)}</span>
      <span class="pacing-count">${formatCount(row.today)}/${formatCount(row.dailyCap)} today${weekly}</span>
      <span class="pacing-bar" aria-hidden="true"><i style="width:${daily}%"></i></span>
    </div>`;
  }).join('');
}

export { mediaImg };
