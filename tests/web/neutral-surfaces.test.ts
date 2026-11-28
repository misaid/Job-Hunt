import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ringColorFor } from '@/lib/status-tone';

const FILES = [
  'src/web/components/ChatThread.tsx',
  'src/web/components/ChatBuddy.tsx',
  'src/web/components/JobPanel.tsx',
  'src/web/components/charts/chart-kit.tsx',
  'src/web/components/charts/PacingChart.tsx',
  'src/web/views/ChatConnectionCard.tsx',
  'src/web/views/Outreach.tsx',
  'src/web/views/Board.tsx',
  'src/web/views/People.tsx',
  'src/web/views/PersonDetail.tsx',
  'src/web/views/Insights.tsx',
  'src/web/views/Campaigns.tsx',
  'src/web/views/UsageCard.tsx',
];

describe('neutral surfaces', () => {
  for (const file of FILES) {
    it(`${file} has no violet class or blue literal`, () => {
      const source = readFileSync(file, 'utf8');
      expect(source).not.toMatch(/violet|#2f5fae|#8fb3e6|#264f93|chart-blue/i);
    });
  }

  it('maps chart series to the neutral ramp', () => {
    const source = readFileSync('src/web/components/charts/chart-kit.tsx', 'utf8');
    for (let i = 1; i <= 5; i += 1) expect(source).toContain(`--lmcp-chart-${i}`);
  });

  it('gives line series distinct dash patterns', () => {
    const kit = readFileSync('src/web/components/charts/chart-kit.tsx', 'utf8');
    for (const dash of ["'6 4'", "'2 4'", "'10 5'", "'1 5'"]) expect(kit).toContain(dash);
    const rates = readFileSync('src/web/components/charts/RatesChart.tsx', 'utf8');
    expect(rates).toContain('strokeDasharray={CHART_DASH[0]}');
    expect(rates).toContain('strokeDasharray={CHART_DASH[1]}');
  });

  it('keeps the avatar ring on the neutral accent', () => {
    expect(ringColorFor('messaged')).toBe('var(--jh-accent)');
  });

  it('hovers the connection save button with accent ink', () => {
    const source = readFileSync('src/web/views/ChatConnectionCard.tsx', 'utf8');
    expect(source).not.toContain('bg-primary-ink');
    expect(source).toContain('hover:bg-accent-ink');
  });

  it('uses the neutral favicon gradient stops', () => {
    const source = readFileSync('src/web/brand/favicon.svg', 'utf8');
    expect(source).toContain('#3f3f43');
    expect(source).toContain('#1a1a1c');
    expect(source).not.toMatch(/#7a5cff|#5a3bf0/i);
  });
});
