import type { RungEntry } from '../shared/analytics-contract.js';
import { formatAge, formatCount } from './format.js';

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function initialsOf(label: string): string {
  const parts = label.trim().split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('') || '?';
}

export function chip(text: string, kind = ''): string {
  return `<span class="chip ${kind}">${escapeHtml(text)}</span>`;
}

/**
 * A picture when one was captured, a monogram underneath it (visible
 * when the file is missing). `loading="lazy"` keeps a long ladder cheap.
 * No inline `onerror` attribute — a delegated capture-phase listener
 * handles missing images.
 */
export function mediaImg(kind: 'person' | 'company', mediaKey: string | null, label: string): string {
  // A media key only exists when a media record does, so the image is the whole
  // avatar: rendering a monogram beside it doubles the identity up.
  if (mediaKey === null) return `<span class="monogram" aria-hidden="true">${escapeHtml(initialsOf(label))}</span>`;
  return `<img class="avatar" src="/media/${kind}/${encodeURIComponent(mediaKey)}" alt="" loading="lazy">`;
}

export type CardDensity = 'comfortable' | 'dense';

/** One card for a ladder entry: picture, title, subtitle, chips, and the age. */
export function rungCards(entry: RungEntry, now: Date, density: CardDensity = 'comfortable'): string {
  const kind = entry.personId ? 'person' : 'company';
  const chips = [
    entry.score === undefined ? '' : chip(`score ${formatCount(entry.score)}`),
    entry.status === undefined ? '' : chip(entry.status, `status-${entry.status}`),
    entry.detail === undefined ? '' : chip(entry.detail),
  ].filter(Boolean).join('');
  const age = formatAge(entry.at, now);
  return `<article class="card ${density}" data-key="${escapeHtml(entry.personId ?? entry.jobId ?? '')}">
    <div class="media">${mediaImg(kind, entry.mediaKey, entry.title)}</div>
    <div class="card-body">
      <h3>${escapeHtml(entry.title)}</h3>
      <p class="subtitle">${escapeHtml(entry.subtitle)}</p>
      <div class="chips">${chips}${age === '' ? '' : chip(age)}</div>
    </div>
  </article>`;
}

/**
 * A control that routes to another tab. The delegated click handler in
 * `main.ts` reads `data-tab`, so no client state is needed.
 */
export function tabLink(tab: string, label: string): string {
  return `<button class="link" data-tab="${escapeHtml(tab)}">${escapeHtml(label)}</button>`;
}

/** The row that stands in for entries a capped rung does not show, linking to the tab that lists them. */
export function moreRow(hidden: number, tab: string, tabLabel: string): string {
  return `<p class="more">${tabLink(tab, `and ${formatCount(hidden)} more — see ${tabLabel}`)}</p>`;
}
