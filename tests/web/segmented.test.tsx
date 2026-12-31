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
  it('gives every option a 44px touch target', () => {
    const html = renderToStaticMarkup(
      <Segmented label="Chat view" value="chat" options={[['chat', 'Chat'], ['changes', 'Changes']]} onChange={() => {}} />,
    );
    const buttons = html.match(/<button[^>]*>/g) ?? [];
    expect(buttons).toHaveLength(2);
    for (const button of buttons) expect(button).toContain('pointer-coarse:h-11');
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
