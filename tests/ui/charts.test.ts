import { describe, expect, it } from 'vitest';
import { renderBarChart, renderFunnel, renderHistogram, renderLineChart } from '../../src/ui/charts.js';

const step = (key: 'discovered' | 'invited', count: number, conversion: number | null) => ({ key, label: key, count, conversionFromPrevious: conversion });

describe('renderBarChart', () => {
  it('draws one bar per datum and escapes labels', () => {
    const svg = renderBarChart([{ label: 'Acme <Ltd>', value: 3 }, { label: 'Globex', value: 1 }]);
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg.match(/<rect/g)).toHaveLength(2);
    expect(svg).toContain('Acme &lt;Ltd&gt;');
  });

  it('returns nothing for no data', () => {
    expect(renderBarChart([])).toBe('');
  });

  it('never emits NaN for a non-finite value', () => {
    const svg = renderBarChart([{ label: 'x', value: Number.NaN }, { label: 'y', value: Number.POSITIVE_INFINITY }]);
    expect(svg).not.toContain('NaN');
    expect(svg).not.toContain('Infinity');
  });

  it('draws a cap line when a cap is given', () => {
    const svg = renderBarChart([{ label: 'invites', value: 4 }], { cap: 10, capLabel: 'cap 10' });
    expect(svg).toContain('stroke-dasharray');
    expect(svg).toContain('cap 10');
  });
});

describe('renderLineChart', () => {
  it('draws a path and a point per datum across two series', () => {
    const svg = renderLineChart([
      { name: 'accept', points: [{ x: '2026-10-01', y: 50 }, { x: '2026-10-02', y: 75 }] },
      { name: 'reply', points: [{ x: '2026-10-01', y: 0 }] },
    ]);
    expect(svg.match(/<path/g)).toHaveLength(2);
    expect(svg.match(/<circle/g)).toHaveLength(3);
  });

  it('returns nothing when every series is empty', () => {
    expect(renderLineChart([{ name: 'accept', points: [] }])).toBe('');
  });
});

describe('renderFunnel', () => {
  it('scales each step to the first step and labels the conversion', () => {
    const svg = renderFunnel([step('discovered', 48, null), step('invited', 12, 25)]);
    expect(svg.match(/<rect/g)).toHaveLength(2);
    expect(svg).toContain('25%');
    expect(svg).toContain('48');
  });

  it('returns nothing for no steps', () => {
    expect(renderFunnel([])).toBe('');
  });

  it('survives a zero-width funnel without NaN', () => {
    const svg = renderFunnel([step('discovered', 0, null), step('invited', 0, 0)]);
    expect(svg).not.toContain('NaN');
  });
});

describe('renderHistogram', () => {
  it('draws one stacked segment per non-zero part and labels the bucket', () => {
    const svg = renderHistogram([
      { min: 0, max: 9, count: 2, parts: { functionRelevance: 10, persona: 4, degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0 } },
      { min: 10, max: 19, count: 1, parts: { functionRelevance: 12, persona: 3, degreeBonus: 2, mutualBonus: 0, unknownTitlePenalty: -5 } },
    ]);
    expect(svg.match(/<rect/g)).toHaveLength(5);
    expect(svg).toContain('0-9');
    expect(svg).not.toContain('NaN');
  });

  it('returns nothing for no buckets', () => {
    expect(renderHistogram([])).toBe('');
  });
});
