import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import Shell from '@/components/Shell';
import { TABS, fromLegacyTab } from '@/lib/tabs';

const goals = { applied: { value: 3, goal: 5 }, invites: { value: 12, goal: 15 }, messages: { value: 0, goal: 0 } };
const interview = { jobId: 'j1', title: 'Data Engineer', company: 'Acme', at: '2026-10-29T20:00:00.000Z' };
const visibleText = (html: string): string => html.replace(/<[^>]*>/g, '');

const render = (needCount: number, extra: { goals?: typeof goals; nextInterview?: typeof interview | null; browserQueue?: { holding: string | null; waiting: number } } = {}) => renderToStaticMarkup(
  <Shell tab="board" onTab={() => {}} needCount={needCount} generatedAt={null} onRefresh={() => {}} onPalette={() => {}} theme="light" onTheme={() => {}} goals={extra.goals ?? null} nextInterview={extra.nextInterview ?? null} browserQueue={extra.browserQueue}>
    <p>body</p>
  </Shell>,
);

describe('Shell', () => {
  it('shows the brand and the seven tabs in order', () => {
    const html = render(0);
    expect(html).toContain('J*b Hunt');
    const labels = ['Board', 'Outreach', 'Campaigns', 'People', 'Insights', 'Chat', 'Settings'];
    const at = labels.map((l) => html.indexOf(`>${l}<`));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(TABS.map((t) => t.label)).toEqual(labels);
  });

  it('keeps the wordmark out of the heading outline and names the page with one hidden h1', () => {
    const html = render(0);
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    expect(html).toContain('<h1 class="sr-only">Board</h1>');
    expect(html).not.toMatch(/<h1[^>]*>J\*b Hunt/);
  });

  it('names the goal rings the same on every screen size', () => {
    const html = render(0, { goals: { applied: { value: 1, goal: 5 }, invites: { value: 1, goal: 5 }, messages: { value: 0, goal: 5 } } });
    expect(html).toContain('>Messages<');
    expect(html).not.toContain('Messages today');
  });

  it('is a navigation landmark that marks only the current section', () => {
    const html = render(0);
    // Plain nav + aria-current: role="tab" would promise arrow-key roving and tabpanels that do not exist.
    expect(html).toContain('<nav aria-label="Sections"');
    expect(html).not.toContain('role="tab');
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  });

  it('does not rely on a sideways-scrolling bar to fit its sections', () => {
    const html = render(0);
    expect(html).not.toMatch(/<nav[^>]*overflow-x-auto/);
    expect(html).toContain('aria-label="Sections"');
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

  it('shows goal rings with progress and hides a ring whose goal is zero', () => {
    const html = render(0, { goals });
    expect(html).toContain('data-ring="applied"');
    expect(visibleText(html)).toContain('3 / 5');
    expect(visibleText(html)).toContain('12 / 15');
    expect(html).not.toContain('data-ring="messages"');
  });

  it('shows no rings before the summary has loaded', () => {
    expect(render(0)).not.toContain('data-ring');
  });

  it('shows a plain count on phones while keeping the goal in the accessible name', () => {
    const html = render(0, { goals: { applied: { value: 6, goal: 5 }, invites: { value: 2, goal: 15 }, messages: { value: 0, goal: 5 } } });
    expect(html).toMatch(/data-ring="applied"[\s\S]*?<span class="max-md:hidden"> \/ 5<\/span><span class="sr-only"> of 5 goal<\/span>/);
    expect(html).toMatch(/data-ring="messages"[\s\S]*?<span class="sr-only"> of 5 goal<\/span>/);
  });

  it('keeps the full Messages label on phones with a tighter size', () => {
    const html = render(0, { goals: { applied: { value: 6, goal: 5 }, invites: { value: 2, goal: 15 }, messages: { value: 0, goal: 5 } } });
    expect(html).toMatch(/data-ring="messages"[\s\S]*?<small class="block truncate text-\[11px\] font-bold text-ink-muted max-md:sr-only">Messages<\/small><small aria-hidden="true" class="hidden text-\[11px\] font-bold text-ink-muted max-md:block max-md:text-\[10px\]">Messages<\/small>/);
    expect(html).not.toContain('>Msgs<');
  });

  it('uses one ring treatment on phones, with no check badge over the label', () => {
    const html = render(0, { goals: { applied: { value: 6, goal: 5 }, invites: { value: 1, goal: 15 }, messages: { value: 0, goal: 5 } } });
    expect(html).toMatch(/data-ring="applied"[\s\S]*?class="goal-check[^\"]*max-md:hidden"/);
    expect(html).toMatch(/data-ring="messages"[\s\S]*?<circle class="max-md:hidden" cx="22" cy="22" r="17"/);
    expect(html).toMatch(/data-ring="applied"[\s\S]*?max-md:\[stroke:var\(--jh-accent\)\]/);
  });

  it('hides the duplicate header search and theme controls on phones', () => {
    const html = render(0);
    expect(html).toMatch(/aria-label="Search and jump"[^>]*class="[^\"]*max-md:hidden/);
    expect(html).toMatch(/aria-label="Theme: light\. Switch to dark"[^>]*class="[^\"]*max-md:hidden/);
  });

  it('shows the next interview, and nothing when there is none', () => {
    const html = render(0, { nextInterview: interview });
    expect(html).toContain('Next interview');
    expect(html).toContain('Acme');
    expect(render(0)).not.toContain('Next interview');
  });

  it('shows who holds the browser and how many are waiting, and nothing when the browser is idle', () => {
    const html = render(0, { browserQueue: { holding: 'send_message', waiting: 2 } });
    expect(html).toContain('data-browser-queue');
    expect(html).toContain('send_message');
    expect(html).toContain('2 waiting');
    expect(render(0, { browserQueue: { holding: 'send_message', waiting: 0 } })).not.toContain('waiting');
    expect(render(0, { browserQueue: { holding: null, waiting: 0 } })).not.toContain('data-browser-queue');
    expect(render(0)).not.toContain('data-browser-queue');
  });

  it('announces the browser strip politely and explains the busy state in readable text, not only a tooltip', () => {
    const html = render(0, { browserQueue: { holding: 'send_message', waiting: 1 } });
    const strip = html.slice(html.indexOf('data-browser-queue'));
    expect(strip).toContain('role="status"');
    expect(strip).toContain('aria-live="polite"');
    expect(strip).toContain('>The browser runs one action at a time; the rest queue');
  });

  it('marks the other sections aria-disabled while a send locks navigation, and not the current one', () => {
    const html = renderToStaticMarkup(
      <Shell tab="outreach" onTab={() => {}} needCount={0} generatedAt={null} onRefresh={() => {}} theme="light" onTheme={() => {}} goals={null} nextInterview={null} navLocked>
        <p>body</p>
      </Shell>,
    );
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(TABS.length - 1);
    expect(html).toMatch(/aria-current="page"(?![^>]*aria-disabled)/);
  });
});
