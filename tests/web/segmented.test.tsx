// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Segmented } from '@/components/Segmented';

afterEach(cleanup);

function StatefulSegmented() {
  const [value, setValue] = useState<'chat' | 'changes'>('chat');
  return <Segmented label="Chat view" value={value} options={[['chat', 'Chat'], ['changes', 'Changes']]} onChange={setValue} />;
}

describe('Segmented', () => {
  it('raises the active option on a distinct surface and keeps every option at full ink contrast', () => {
    const html = renderToStaticMarkup(
      <Segmented label="Chat view" value="chat" options={[['chat', 'Chat'], ['changes', 'Changes']]} onChange={() => {}} />,
    );
    const active = /<button[^>]*aria-pressed="true"[^>]*>/.exec(html)?.[0] ?? '';
    const inactive = /<button[^>]*aria-pressed="false"[^>]*>/.exec(html)?.[0] ?? '';
    const pill = /<span[^>]*data-segment-pill[^>]*>/.exec(html)?.[0] ?? '';
    expect(html.match(/data-segment-pill/g)).toHaveLength(1);
    expect(html).toContain('data-segment-value="chat"');
    expect(html).toContain('bg-surface');
    expect(pill).not.toMatch(/shadow(?:-\[|:)/);
    expect(active).toContain('pointer-coarse:h-11');
    expect(active).not.toContain('bg-accent');
    expect(active).not.toContain('bg-surface');
    expect(inactive).toContain('text-ink');
    expect(inactive).not.toContain('text-ink-muted');
  });

  it('uses one small radius inside and out, with no shadow on the well', () => {
    const html = renderToStaticMarkup(
      <Segmented label="Chat view" value="chat" options={[['chat', 'Chat'], ['changes', 'Changes']]} onChange={() => {}} />,
    );
    const well = /<div role="group"[^>]*>/.exec(html)?.[0] ?? '';
    const active = /<button[^>]*aria-pressed="true"[^>]*>/.exec(html)?.[0] ?? '';
    const pill = /<span[^>]*data-segment-pill[^>]*>/.exec(html)?.[0] ?? '';
    expect(well).toContain('rounded-md');
    expect(active).toContain('rounded-md');
    expect(pill).toContain('rounded-md');
    expect(well).not.toMatch(/shadow/);
    expect(well).not.toContain('rounded-xl');
    expect(active).not.toContain('rounded-[10px]');
    expect(pill).not.toContain('rounded-[10px]');
  });

  it('moves the same pill when the selection changes', () => {
    render(<StatefulSegmented />);
    expect(document.querySelectorAll('[data-segment-pill]')).toHaveLength(1);
    expect(document.querySelector('[data-segment-value]')?.getAttribute('data-segment-value')).toBe('chat');
    fireEvent.click(screen.getByRole('button', { name: 'Changes' }));
    expect(document.querySelectorAll('[data-segment-pill]')).toHaveLength(1);
    expect(document.querySelector('[data-segment-value]')?.getAttribute('data-segment-value')).toBe('changes');
    expect(screen.getByRole('button', { name: 'Changes' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps a full accessible name when a tab shows a short label', () => {
    const html = renderToStaticMarkup(
      <Segmented label="Stage" value="campaign_started" options={[['campaign_started', 'Campaign 0', 'Campaign started 0']]} onChange={() => {}} />,
    );
    expect(html).toContain('aria-label="Campaign started 0"');
    expect(html).toContain('>Campaign 0</span>');
  });

  it('tightens phone-only spacing when compact', () => {
    const html = renderToStaticMarkup(
      <Segmented compact label="Stage" value="chat" options={[['chat', 'Chat'], ['changes', 'Changes']]} onChange={() => {}} />,
    );
    const group = /<div role="group"[^>]*>/.exec(html)?.[0] ?? '';
    const button = /<button[^>]*>/.exec(html)?.[0] ?? '';
    expect(group).toContain('max-md:gap-1');
    expect(button).toMatch(/class="[^"]*\bmax-md:!px-2(?:\s|")/);
    expect(button).not.toContain('max-md:!px-2.5');
    expect(button).toContain('max-md:text-xs');
  });

  it('keeps a scrollable tab row fully accessible on phones without clipping the last tab', () => {
    const html = renderToStaticMarkup(
      <Segmented
        scroll
        label="Settings section"
        value="limits"
        options={[['limits', 'Limits'], ['prompts', 'Prompts'], ['variants', 'Variants'], ['themes', 'Themes'], ['usage', 'Usage & tokens'], ['you', 'Your data']]}
        onChange={() => {}}
      />,
    );
    const group = /<div role="group"[^>]*>/.exec(html)?.[0] ?? '';
    const buttons = [...html.matchAll(/<button[^>]*>/g)].map((m) => m[0]);
    expect(group).toContain('overflow-x-auto');
    expect(group).toContain('flex-nowrap');
    expect(group).toContain('min-w-0');
    expect(group).toContain('max-md:w-full');
    expect(group).not.toContain('overflow-hidden');
    // Every tab stays tappable at phone touch-target size.
    for (const button of buttons) expect(button).toContain('pointer-coarse:h-11');
    expect(html).toContain('Your data');
  });
});
