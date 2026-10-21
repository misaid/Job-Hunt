import type { RungGroup, RungKey } from '../shared/analytics-contract.js';
import type { SummaryPayload } from '../shared/api-contract.js';
import { formatCount, formatPercent } from './format.js';
import { chip, escapeHtml, mediaImg, moreRow, rungCards, tabLink } from './render-kit.js';

/** How many new-job cards the Today ladder shows before pointing at the Jobs tab. */
const NEW_JOBS_SHOWN = 6;

/** Rungs whose populated state is a to-do, so they get the accent edge. */
const URGENT_RUNGS: ReadonlySet<RungKey> = new Set<RungKey>(['accepted_not_messaged', 'replied_awaiting']);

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
    stat('sent', counts.sent),
    stat('accepted', counts.accepted),
    stat('replied', counts.replied),
    stat('accept rate', counts.acceptRate, formatPercent(counts.acceptRate)),
    stat('people', counts.people),
    stat('jobs new', counts.jobsNew),
    stat('pending approvals', counts.pendingApprovals),
  ].join('');

  const sections = rungs.groups.map((group) => renderRung(group, now)).join('');

  return `
    <div class="top-strip">${strip}</div>
    <div class="panel">
      <h2>Funnel</h2>
      ${renderFunnelList(funnel.steps)}
    </div>
    <div class="panel">
      <h2>Pacing today</h2>
      ${pacing.rows.length === 0 ? '<p class="empty">No pacing caps set.</p>' : renderPacingRows(pacing.rows)}
    </div>
    <div class="ladder">${sections}</div>`;
}

function stat(label: string, value: number, text = formatCount(value)): string {
  return chip(`${text} ${label}`, value > 0 ? 'stat' : 'stat muted');
}

function renderRung(group: RungGroup, now: Date): string {
  const populated = group.entries.length > 0;
  const classes = ['rung', populated && URGENT_RUNGS.has(group.rung) ? 'accent' : ''].filter(Boolean).join(' ');
  return `
    <section class="${classes}" data-rung="${group.rung}">
      <h2>${escapeHtml(group.label)} <span class="count">${formatCount(group.entries.length)}</span></h2>
      ${renderRungBody(group, now)}
    </section>`;
}

function renderRungBody(group: RungGroup, now: Date): string {
  if (group.entries.length === 0) {
    return `<p class="empty">${escapeHtml(EMPTY_BY_RUNG[group.rung] ?? 'Nothing here yet.')}</p>`;
  }
  if (group.rung === 'high_score_uncontacted') {
    const noun = group.entries.length === 1 ? 'high-scoring person' : 'high-scoring people';
    // The collapsed line keeps a route to the tab that lists the pool, so
    // the rung never dead-ends behind a bare count.
    return `<p class="collapsed">${formatCount(group.entries.length)} ${noun} you have not contacted — ${tabLink('people', 'see People')}</p>`;
  }
  if (group.rung === 'new_jobs') {
    const shown = group.entries.slice(0, NEW_JOBS_SHOWN);
    const hidden = group.entries.length - shown.length;
    return `<div class="cards">${shown.map((entry) => rungCards(entry, now, 'dense')).join('')}</div>${hidden > 0 ? moreRow(hidden, 'jobs', 'Jobs') : ''}`;
  }
  return `<div class="cards">${group.entries.map((entry) => rungCards(entry, now)).join('')}</div>`;
}

function renderFunnelList(steps: SummaryPayload['funnel']['steps']): string {
  if (steps.length === 0) return '<p class="empty">No funnel yet.</p>';
  const rows = steps.map((step) => `<li>
      <span class="funnel-label">${escapeHtml(step.label)}</span>
      <span class="funnel-count">${formatCount(step.count)}</span>
      <span class="funnel-rate">${step.conversionFromPrevious === null ? '—' : formatPercent(step.conversionFromPrevious)}</span>
    </li>`);
  return `<ol class="funnel-list">${rows.join('')}</ol>`;
}

function renderPacingRows(rows: SummaryPayload['pacing']['rows']): string {
  return rows.map((row) => {
    const daily = row.dailyCap === 0 ? 0 : Math.min(100, Math.round((row.today / row.dailyCap) * 100));
    const weekly = row.weeklyCap ? ` · ${formatCount(row.week)}/${formatCount(row.weeklyCap)} this week` : '';
    return `<div class="pacing">
      <span class="pacing-label">${escapeHtml(row.label)}</span>
      <span class="pacing-count">${formatCount(row.today)}/${formatCount(row.dailyCap)} today${weekly}</span>
      <span class="pacing-track" aria-hidden="true"><i style="width:${daily}%"></i></span>
    </div>`;
  }).join('');
}

export { mediaImg };
