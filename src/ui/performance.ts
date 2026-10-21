import type { PerfPayload } from '../shared/api-contract.js';
import { renderBarChart, renderFunnel, renderHistogram, renderLineChart } from './charts.js';
import { formatCount, formatPercent } from './format.js';
import { escapeHtml } from './render-kit.js';

function panel(title: string, body: string, note = ''): string {
  return `<div class="panel"><h2>${escapeHtml(title)}</h2>${body}${note === '' ? '' : `<p class="note">${escapeHtml(note)}</p>`}</div>`;
}

export function renderPerformance(payload: PerfPayload, groupBy: 'variant' | 'company' | 'day'): string {
  const { funnel, overTime, groups, scores, pacing } = payload;

  const groupBars = groups.groups.length === 0
    ? `<p class="empty">No variants yet. Save one from your AI client with save_variant.</p>`
    : `${renderBarChart(groups.groups.map((group) => ({ label: group.key, value: group.acceptRate })))}<table class="mini"><thead><tr><th>${escapeHtml(groupBy)}</th><th>sent</th><th>accepted</th><th>replied</th><th>accept</th><th>reply</th></tr></thead><tbody>${groups.groups
      .map((group) => `<tr><td>${escapeHtml(group.key)}</td><td>${formatCount(group.sent)}</td><td>${formatCount(group.accepted)}</td><td>${formatCount(group.replied)}</td><td>${formatPercent(group.acceptRate)}</td><td>${formatPercent(group.replyRate)}</td></tr>`)
      .join('')}</tbody></table>`;

  const overTimeBlock = overTime.length === 0
    ? `<p class="empty">No sends yet. Rates appear after the first connection request or message.</p>`
    : renderLineChart([
      { name: 'accept rate', points: overTime.map((point) => ({ x: point.bucket, y: point.acceptRate })) },
      { name: 'reply rate', points: overTime.map((point) => ({ x: point.bucket, y: point.replyRate })) },
    ]);

  const scoreBlock = scores.buckets.length === 0
    ? `<p class="empty">No scored targets yet. Search for people in a campaign first.</p>`
    : renderHistogram(scores.buckets);

  const pacingBlock = pacing.rows.map((row) => {
    const todayBars = [{ label: 'today', value: row.today }];
    const weekBars = row.weeklyCap !== null ? [{ label: 'week', value: row.week }] : [];
    const todayChart = `<h3>${escapeHtml(row.label)} — today</h3>${renderBarChart(todayBars, { cap: row.dailyCap, capLabel: `cap ${formatCount(row.dailyCap)}` })}`;
    const weekChart = row.weeklyCap !== null
      ? `<h3>${escapeHtml(row.label)} — week</h3>${renderBarChart(weekBars, { cap: row.weeklyCap, capLabel: `cap ${formatCount(row.weeklyCap)}` })}`
      : '';
    return todayChart + weekChart;
  }).join('');

  return [
    panel('Funnel', renderFunnel(funnel)),
    panel('Rates over time', overTimeBlock),
    panel(`By ${groupBy}`, groupBars),
    panel('Target score composition', scoreBlock, 'Each bar is a score bucket; colours split the score into its parts.'),
    panel('Pacing against caps', pacingBlock),
  ].join('');
}
