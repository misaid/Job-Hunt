import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import ReviewDialog from '@/components/ReviewDialog';
import type { ReviewResult } from '../../src/shared/api-contract';

const noop = () => {};
const review: ReviewResult = {
  approvalId: 'apr_1', text: 'Hi Mohamed, quick question about your team.', textHash: 'abc',
  recipient: { personId: 'per_1', name: 'Mohamed Said', profileUrl: 'https://www.linkedin.com/in/mohamed-said', mediaKey: null },
  checks: ['No forbidden characters', 'Not sent before'],
};

describe('ReviewDialog', () => {
  it('shows the exact text, recipient, profile link, the named confirm button, and no list of rules that passed', () => {
    const html = renderToStaticMarkup(<ReviewDialog review={review} onConfirm={noop} onCancel={noop} sending={false} error={null} />);
    expect(html).toContain('Hi Mohamed, quick question about your team.');
    expect(html).toContain('Mohamed Said');
    expect(html).toContain('https://www.linkedin.com/in/mohamed-said');
    expect(html).not.toContain('No forbidden characters');
    expect(html).toContain('>Yes, send to Mohamed Said<');
  });
  it('disables confirm and says Sending while sending', () => {
    const html = renderToStaticMarkup(<ReviewDialog review={review} onConfirm={noop} onCancel={noop} sending error={null} />);
    expect(html).toContain('Sending…');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*><span[^>]*>Sending…/);
  });
  it('shows the ambiguous message and keeps confirm disabled', () => {
    const html = renderToStaticMarkup(<ReviewDialog review={review} onConfirm={noop} onCancel={noop} sending={false} error={{ kind: 'ambiguous', text: 'Not confirmed. Do not retry this approval. Check LinkedIn manually.' }} />);
    expect(html).toContain('Do not retry this approval.');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*><span[^>]*>Yes, send to Mohamed Said/);
  });
  it('shows a stale message and disables confirm', () => {
    const html = renderToStaticMarkup(<ReviewDialog review={review} onConfirm={noop} onCancel={noop} sending={false} error={{ kind: 'stale', text: 'The message changed. Review it again.' }} />);
    expect(html).toContain('Review it again.');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*><span[^>]*>Yes, send to/);
  });
});
