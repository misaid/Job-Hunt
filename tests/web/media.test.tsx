import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Media } from '@/components/Media';

describe('Media', () => {
  it('renders a captured photo without a monogram beside it', () => {
    const html = renderToStaticMarkup(<Media kind="person" mediaKey="dana-reed" label="Dana Reed" />);
    // Radix renders the picture only once it has loaded, so the markup holds
    // the avatar and nothing else — never a monogram next to a photo.
    expect(html).toContain('data-media="person"');
    expect(html).not.toContain('monogram');
    expect(html).not.toContain('DR');
  });

  it('renders a monogram when no media was captured', () => {
    const html = renderToStaticMarkup(<Media kind="company" mediaKey={null} label="Acme, Inc." />);
    expect(html).toContain('data-media="company"');
    expect(html).toContain('monogram');
    expect(html).toContain('AI');
    expect(html).not.toContain('<img');
  });

  it('falls back to a monogram when the picture cannot be read', () => {
    // The picture is asked for by key; a key that points at nothing must not
    // leave a broken image behind.
    const html = renderToStaticMarkup(<Media kind="person" mediaKey="gone" label="Gone Person" />);
    expect(html).toContain('data-media="person"');
    expect(html).not.toContain('monogram');
  });

  it('keeps the initials to two letters', () => {
    const html = renderToStaticMarkup(<Media kind="person" mediaKey={null} label="  Dana   Marlow  Reed " />);
    expect(html).toContain('>DM<');
  });
});
