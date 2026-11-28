import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BrandTile } from '@/components/BrandTile';

describe('BrandTile', () => {
  it('uses the theme contrast ink for the briefcase artwork', () => {
    const html = renderToStaticMarkup(<BrandTile />);
    expect(html).not.toContain('#FFF8EC');
    expect(html).toContain('stroke="var(--jh-on-accent)"');
    const body = (html.match(/<rect[^>]*>/g) ?? []).find((rect) => rect.includes('x="96"'));
    expect(body).toContain('fill="var(--jh-on-accent)"');
  });
});
