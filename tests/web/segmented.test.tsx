// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Segmented } from '@/components/Segmented';

describe('Segmented', () => {
  it('raises the active option on a distinct surface and keeps every option at full ink contrast', () => {
    const html = renderToStaticMarkup(
      <Segmented label="Chat view" value="chat" options={[['chat', 'Chat'], ['changes', 'Changes']]} onChange={() => {}} />,
    );
    const active = /<button[^>]*aria-pressed="true"[^>]*>/.exec(html)?.[0] ?? '';
    const inactive = /<button[^>]*aria-pressed="false"[^>]*>/.exec(html)?.[0] ?? '';
    expect(active).toContain('bg-surface');
    expect(active).not.toContain('bg-accent');
    expect(inactive).toContain('text-ink');
    expect(inactive).not.toContain('text-ink-muted');
  });
});
