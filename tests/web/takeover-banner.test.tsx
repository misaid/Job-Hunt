import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import Shell from '@/components/Shell';

const render = (takeOver: { requestedAt: string; pending: boolean; error: string | null } | null) => renderToStaticMarkup(
  <Shell
    tab="board" onTab={() => {}} needCount={0} generatedAt={null} onRefresh={() => {}} theme="system" onTheme={() => {}}
    goals={null} nextInterview={null}
    takeOver={takeOver === null ? null : { ...takeOver, onHandOver: () => {}, onKeep: () => {} }}
  >
    <p>body</p>
  </Shell>,
);

describe('take-over banner', () => {
  it('shows the text and both buttons when a request exists', () => {
    const html = render({ requestedAt: '2026-10-27T09:00:00.000Z', pending: false, error: null });
    expect(html).toContain('A newer MCP session wants to take over');
    expect(html).toContain('>Hand over<');
    expect(html).toContain('>Keep this one<');
    expect(html).not.toContain('disabled=""');
  });

  it('disables both buttons while a request is posting', () => {
    const html = render({ requestedAt: 'x', pending: true, error: null });
    expect(html.match(/disabled=""/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it('shows a failure message', () => {
    expect(render({ requestedAt: 'x', pending: false, error: 'a message is being sent; try again when it finishes' })).toContain('a message is being sent');
  });

  it('renders nothing when there is no request', () => {
    const html = render(null);
    expect(html).not.toContain('wants to take over');
    expect(html).not.toContain('Hand over');
  });
});
