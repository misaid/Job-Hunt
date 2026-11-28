// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import Markdown, { safeUrl } from '@/components/Markdown';

afterEach(cleanup);

describe('chat Markdown', () => {
  it('renders bold, lists, a GFM table and a fenced code block with its own copy button', () => {
    const text = [
      'Here is **the plan**.',
      '',
      '- one',
      '  - nested',
      '1. first',
      '',
      '| Company | Fit |',
      '| --- | --- |',
      '| Acme | 90 |',
      '',
      '```ts',
      'const a = 1;',
      '```',
      '',
      '- [x] done',
    ].join('\n');
    const { container } = render(<Markdown text={text} />);
    expect(screen.getByText('the plan').tagName).toBe('STRONG');
    expect(container.querySelectorAll('ul li').length).toBeGreaterThanOrEqual(2);
    expect(container.querySelector('ol li')?.textContent).toBe('first');
    expect(container.querySelector('.md-table table td')?.textContent).toBe('Acme');
    expect(container.querySelector('.md-pre pre code')?.textContent).toContain('const a = 1;');
    expect(screen.getByRole('button', { name: 'Copy code' })).toBeTruthy();
    expect(container.querySelector('input[type="checkbox"]')).toBeTruthy();
  });

  it('drops javascript: links, raw HTML and remote images', () => {
    const text = '[bad](javascript:alert(1)) [good](https://example.com) <script>alert(1)</script> <img src="https://evil.test/x.png"> ![pic](https://evil.test/p.png)';
    const { container } = render(<Markdown text={text} />);
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.innerHTML).not.toContain('javascript:');
    expect(screen.getByText('bad').tagName).toBe('SPAN');
    const good = screen.getByRole('link', { name: 'good' });
    expect(good.getAttribute('href')).toBe('https://example.com');
    expect(good.getAttribute('target')).toBe('_blank');
    expect(good.getAttribute('rel')).toBe('noopener noreferrer');
    // A picture becomes a link to it, never a fetch.
    expect(screen.getByRole('link', { name: 'pic (image)' }).getAttribute('href')).toBe('https://evil.test/p.png');
  });

  it('keeps only http, https and mailto URLs', () => {
    expect(safeUrl('https://a.b')).toBe('https://a.b');
    expect(safeUrl('mailto:x@y.z')).toBe('mailto:x@y.z');
    expect(safeUrl('javascript:alert(1)')).toBe('');
    expect(safeUrl('data:text/html,hi')).toBe('');
    expect(safeUrl('/relative')).toBe('');
  });

  it('renders a half-streamed answer (an open fence, half a list) without throwing', () => {
    expect(() => render(<Markdown text={'Working on it:\n\n- first\n- sec\n\n```js\nconst x = '} />)).not.toThrow();
    expect(document.querySelector('.md-pre code')?.textContent).toContain('const x =');
  });
});
