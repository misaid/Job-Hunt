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

  it('moves the same pill when the selection changes', () => {
    render(<StatefulSegmented />);
    expect(document.querySelectorAll('[data-segment-pill]')).toHaveLength(1);
    expect(document.querySelector('[data-segment-value]')?.getAttribute('data-segment-value')).toBe('chat');
    fireEvent.click(screen.getByRole('button', { name: 'Changes' }));
    expect(document.querySelectorAll('[data-segment-pill]')).toHaveLength(1);
    expect(document.querySelector('[data-segment-value]')?.getAttribute('data-segment-value')).toBe('changes');
    expect(screen.getByRole('button', { name: 'Changes' }).getAttribute('aria-pressed')).toBe('true');
  });
});
