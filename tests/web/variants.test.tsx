import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import Variants from '@/views/Variants';
import type { VariantsPayload } from '../../src/shared/api-contract';

const payload: VariantsPayload = {
  variants: [
    {
      id: 'var_1', code: 'M1', name: 'Direct ask', stage: 'first_message', template: 'Hi {{name}}, I noticed...',
      stats: { key: 'var_1', sent: 4, accepted: 2, replied: 1, acceptRate: 50, replyRate: 25, confidence: 'low', positive: 1, neutral: 0, negative: 0, positiveRate: 100 },
    },
    { id: 'var_2', code: 'N1', name: 'Warm intro', stage: 'connection_note', template: 'Loved your work on X.', stats: null },
  ],
};

describe('Variants', () => {
  it('groups variants by stage with a count', () => {
    const html = renderToStaticMarkup(<Variants payload={payload} />);
    expect(html).toContain('data-stage="first_message"');
    expect(html).toContain('data-stage="connection_note"');
    expect(html).toContain('First messages');
    expect(html).toContain('Connection notes');
  });

  it('shows the send stats for a variant that has been used', () => {
    const html = renderToStaticMarkup(<Variants payload={payload} />);
    expect(html).toContain('data-variant="var_1"');
    expect(html).toContain('Direct ask');
    expect(html).toContain('50%');
    expect(html).toContain('25%');
  });

  it('shows each variant code beside its name', () => {
    const html = renderToStaticMarkup(<Variants payload={payload} />);
    expect(html).toContain('data-variant-code="M1"');
    expect(html).toContain('data-variant-code="N1"');
    expect(html).toMatch(/M1<[^>]*>[^]*Direct ask/);
  });

  it('says no sends are tagged for a variant with no stats', () => {
    const html = renderToStaticMarkup(<Variants payload={payload} />);
    expect(html).toContain('No sends tagged to this template yet');
  });

  it('renders an empty state with no variants', () => {
    expect(renderToStaticMarkup(<Variants payload={{ variants: [] }} />)).toContain('No variants yet');
  });

  it('offers a stage filter chip and a live match count', () => {
    const html = renderToStaticMarkup(<Variants payload={payload} />);
    expect(html).toContain('data-filter-chip="stage:first_message"');
    expect(html).toContain('data-filter-chip="stage:connection_note"');
    expect(html).toContain('2 of 2 variants');
  });
});
