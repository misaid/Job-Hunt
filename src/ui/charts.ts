import type { FunnelStep, ScoreBucket, ScoreParts } from '../shared/analytics-contract.js';

const COLORS = ['#5b8def', '#7d5bef', '#2fb3a3', '#e0a34a', '#d2604f', '#8a8f98'];
const PAD = { top: 14, right: 14, bottom: 30, left: 40 };

function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function finite(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

function frame(width: number, height: number, body: string): string {
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" preserveAspectRatio="none" role="img">${body}</svg>`;
}

function plot(width: number, height: number): { w: number; h: number; x0: number; y0: number } {
  return { w: width - PAD.left - PAD.right, h: height - PAD.top - PAD.bottom, x0: PAD.left, y0: PAD.top + height - PAD.top - PAD.bottom };
}

function bar(x: number, y: number, w: number, h: number, color: string, title: string): string {
  return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(0, w).toFixed(1)}" height="${Math.max(0, h).toFixed(1)}" rx="2" fill="${color}"><title>${esc(title)}</title></rect>`;
}

function label(x: number, y: number, text: string, anchor = 'middle'): string {
  return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" font-size="10" fill="currentColor" opacity="0.75">${esc(text)}</text>`;
}

export interface Bar { label: string; value: number; color?: string }

export function renderBarChart(bars: Bar[], opts: { width?: number; height?: number; cap?: number; capLabel?: string } = {}): string {
  if (bars.length === 0) return '';
  const width = opts.width ?? 340;
  const height = opts.height ?? 190;
  const { w, h, x0, y0 } = plot(width, height);
  const max = Math.max(opts.cap ?? 0, ...bars.map((entry) => finite(entry.value)), 1);
  const slot = w / bars.length;
  const body: string[] = [`<line x1="${x0}" y1="${(y0 + h).toFixed(1)}" x2="${(x0 + w).toFixed(1)}" y2="${(y0 + h).toFixed(1)}" stroke="currentColor" opacity="0.25"/>`];

  bars.forEach((entry, index) => {
    const value = finite(entry.value);
    const barHeight = (value / max) * h;
    const x = x0 + index * slot + slot * 0.15;
    const barWidth = slot * 0.7;
    body.push(bar(x, y0 + h - barHeight, barWidth, barHeight, entry.color ?? COLORS[index % COLORS.length] ?? '#5b8def', `${entry.label}: ${value}`));
    body.push(label(x + barWidth / 2, height - 9, entry.label));
  });

  if (opts.cap !== undefined && opts.cap > 0) {
    const capY = y0 + h - Math.min(1, opts.cap / max) * h;
    body.push(`<line x1="${x0}" y1="${capY.toFixed(1)}" x2="${(x0 + w).toFixed(1)}" y2="${capY.toFixed(1)}" stroke="currentColor" stroke-dasharray="4 3" opacity="0.7"/>`);
    body.push(label(x0 + w, capY - 5, opts.capLabel ?? `cap ${opts.cap}`, 'end'));
  }

  return frame(width, height, body.join(''));
}

export interface LineSeries { name: string; color?: string; points: Array<{ x: string; y: number }> }

export function renderLineChart(series: LineSeries[], opts: { width?: number; height?: number } = {}): string {
  const usable = series.filter((entry) => entry.points.length > 0);
  if (usable.length === 0) return '';
  const width = opts.width ?? 520;
  const height = opts.height ?? 210;
  const { w, h, x0, y0 } = plot(width, height);
  const maxY = Math.max(...usable.flatMap((entry) => entry.points.map((point) => finite(point.y))), 1);
  const count = Math.max(...usable.map((entry) => entry.points.length));
  const stepX = count <= 1 ? 0 : w / (count - 1);
  const body: string[] = [`<line x1="${x0}" y1="${(y0 + h).toFixed(1)}" x2="${(x0 + w).toFixed(1)}" y2="${(y0 + h).toFixed(1)}" stroke="currentColor" opacity="0.25"/>`];

  usable.forEach((entry, seriesIndex) => {
    const color = entry.color ?? COLORS[seriesIndex % COLORS.length] ?? '#5b8def';
    const place = (index: number): { x: number; y: number } => ({
      x: x0 + (count <= 1 ? w / 2 : index * stepX),
      y: y0 + h - (finite(entry.points[index]?.y ?? 0) / maxY) * h,
    });
    const path = entry.points.map((_point, index) => {
      const at = place(index);
      return `${index === 0 ? 'M' : 'L'}${at.x.toFixed(1)} ${at.y.toFixed(1)}`;
    }).join(' ');
    body.push(`<path d="${path}" fill="none" stroke="${color}" stroke-width="2"><title>${esc(entry.name)}</title></path>`);
    entry.points.forEach((point, index) => {
      const at = place(index);
      body.push(`<circle cx="${at.x.toFixed(1)}" cy="${at.y.toFixed(1)}" r="2.5" fill="${color}"><title>${esc(`${point.x} ${entry.name}: ${finite(point.y)}%`)}</title></circle>`);
    });
  });

  const first = usable[0]?.points[0]?.x ?? '';
  const last = usable[0]?.points.at(-1)?.x ?? '';
  body.push(label(x0, height - 9, first, 'start'));
  body.push(label(x0 + w, height - 9, last, 'end'));

  return frame(width, height, body.join(''));
}

export function renderFunnel(steps: FunnelStep[], opts: { width?: number; height?: number } = {}): string {
  if (steps.length === 0) return '';
  const width = opts.width ?? 520;
  const height = opts.height ?? 220;
  const { w, h, x0, y0 } = plot(width, height);
  const first = Math.max(1, finite(steps[0]?.count ?? 0, 0));
  const slot = w / steps.length;
  const body: string[] = [];

  steps.forEach((stage, index) => {
    const count = finite(stage.count);
    const barHeight = (count / first) * h;
    const x = x0 + index * slot + slot * 0.12;
    const barWidth = slot * 0.76;
    body.push(bar(x, y0 + h - barHeight, barWidth, barHeight, COLORS[index % COLORS.length] ?? '#5b8def', `${stage.label}: ${count}`));
    body.push(label(x + barWidth / 2, y0 + h - barHeight - 6, String(count)));
    const conversion = stage.conversionFromPrevious === null ? '' : `${finite(stage.conversionFromPrevious)}%`;
    body.push(label(x + barWidth / 2, height - 9, conversion ? `${stage.label} ${conversion}` : stage.label));
  });

  return frame(width, height, body.join(''));
}

const PART_ORDER: Array<{ key: keyof ScoreParts; name: string; color: string }> = [
  { key: 'functionRelevance', name: 'function relevance', color: COLORS[0] as string },
  { key: 'persona', name: 'persona', color: COLORS[1] as string },
  { key: 'degreeBonus', name: 'degree bonus', color: COLORS[2] as string },
  { key: 'mutualBonus', name: 'mutual connections', color: COLORS[3] as string },
  { key: 'unknownTitlePenalty', name: 'unknown title penalty', color: COLORS[4] as string },
];

export function renderHistogram(buckets: ScoreBucket[], opts: { width?: number; height?: number } = {}): string {
  if (buckets.length === 0) return '';
  const width = opts.width ?? 520;
  const height = opts.height ?? 210;
  const { w, h, x0, y0 } = plot(width, height);
  const totals = buckets.map((bucket) => PART_ORDER.reduce((sum, part) => sum + Math.max(0, finite(bucket.parts[part.key])), 0));
  const max = Math.max(...totals, 1);
  const slot = w / buckets.length;
  const body: string[] = [`<line x1="${x0}" y1="${(y0 + h).toFixed(1)}" x2="${(x0 + w).toFixed(1)}" y2="${(y0 + h).toFixed(1)}" stroke="currentColor" opacity="0.25"/>`];

  buckets.forEach((bucket, index) => {
    const x = x0 + index * slot + slot * 0.15;
    const barWidth = slot * 0.7;
    let cursor = y0 + h;
    for (const part of PART_ORDER) {
      const value = Math.max(0, finite(bucket.parts[part.key]));
      if (value === 0) continue;
      const segmentHeight = (value / max) * h;
      cursor -= segmentHeight;
      body.push(bar(x, cursor, barWidth, segmentHeight, part.color, `${part.name}: ${value}`));
    }
    body.push(label(x + barWidth / 2, height - 9, `${bucket.min}-${bucket.max} (${bucket.count})`));
  });

  return frame(width, height, body.join(''));
}
