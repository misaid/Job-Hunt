import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import Shell from '@/components/Shell';
import { TABS, fromLegacyTab } from '@/lib/tabs';

const render = (needCount: number) => renderToStaticMarkup(
  <Shell tab="board" onTab={() => {}} needCount={needCount} generatedAt={null} onRefresh={() => {}} theme="system" onTheme={() => {}}>
    <p>body</p>
  </Shell>,
);

describe('Shell', () => {
  it('shows the brand and the six tabs in order', () => {
    const html = render(0);
    expect(html).toContain('J*b Hunt');
    const labels = ['Board', 'Outreach', 'Campaigns', 'People', 'Insights', 'Settings'];
    const at = labels.map((l) => html.indexOf(`>${l}<`));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(TABS.map((t) => t.label)).toEqual(labels);
  });

  it('marks only the active tab selected', () => {
    const html = render(0);
    expect(html).toContain('role="tablist"');
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
  });

  it('badges Outreach only when something needs attention', () => {
    expect(render(3)).toContain('data-badge="3"');
    expect(render(0)).not.toContain('data-badge');
  });

  it('maps legacy tab names onto the new tabs', () => {
    expect(fromLegacyTab('jobs')).toBe('board');
    expect(fromLegacyTab('applied')).toBe('board');
    expect(fromLegacyTab('performance')).toBe('insights');
    expect(fromLegacyTab('variants')).toBe('settings');
    expect(fromLegacyTab('today')).toBe('outreach');
    expect(fromLegacyTab('people')).toBe('people');
  });
});
