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

  it('shows no stats strip and no placeholder for a variant with no sends', () => {
    const html = renderToStaticMarkup(<Variants payload={payload} />);
    expect(html).not.toContain('No sends yet');
    // Only the variant that has been used has the strip, with sentence-case labels.
    expect(html.match(/Accept rate/g)).toHaveLength(1);
    expect(html).toContain('>Accepted<');
    expect(html).not.toContain('tracking-wide');
  });

  it('keeps a zero rate neutral instead of colouring it as good news', () => {
    const zero: VariantsPayload = { variants: [{ ...payload.variants[0]!, stats: { ...payload.variants[0]!.stats!, accepted: 0, replied: 0, acceptRate: 0, replyRate: 0 } }] };
    const html = renderToStaticMarkup(<Variants payload={zero} />);
    expect(html).not.toContain('text-mint-ink');
    expect(html).not.toContain('text-sky-ink');
  });

  it('shows a stored variant name without dashes as punctuation', () => {
    const dashed: VariantsPayload = { variants: [{ ...payload.variants[1]!, name: 'warm intro - short' }] };
    expect(renderToStaticMarkup(<Variants payload={dashed} />)).toContain('Warm intro, short');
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
