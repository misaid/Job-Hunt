import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import DraftEditor from '@/components/DraftEditor';
import type { DraftCheck } from '../../src/shared/api-contract';

const noop = () => {};
const clean: DraftCheck = { ok: true, problems: [], charCount: 146, limit: 1900 };

describe('DraftEditor', () => {
  it('shows the count, the text and a green line for a clean draft, no red', () => {
    const html = renderToStaticMarkup(<DraftEditor draft="Hello Dana" onChange={noop} check={clean} checks={['Not a duplicate']} onWriteOwn={noop} />);
    expect(html).toContain('146 / 1900');
    expect(html).toContain('Hello Dana');
    expect(html).toContain('Not a duplicate');
    expect(html).not.toContain('text-coral-ink');
    expect(html).toContain('Clear and start over');
  });
  it('shows a red line naming the character', () => {
    const check: DraftCheck = { ok: false, charCount: 5, limit: 1900, problems: [{ code: 'FORBIDDEN_CHARACTERS', message: 'Remove { from the message' }] };
    const html = renderToStaticMarkup(<DraftEditor draft="a {b" onChange={noop} check={check} onWriteOwn={noop} />);
    expect(html).toContain('Remove { from the message');
    expect(html).toContain('text-coral-ink');
  });
  it('says nothing about an empty message before you type, and takes less room', () => {
    const check: DraftCheck = { ok: false, charCount: 0, limit: 1900, problems: [{ code: 'EMPTY', message: 'The message is empty' }] };
    const html = renderToStaticMarkup(<DraftEditor draft="" onChange={noop} check={check} onWriteOwn={noop} />);
    expect(html).not.toContain('The message is empty');
    expect(html).toContain('rows="3"');
  });
  it('keeps other problems visible on an empty draft', () => {
    const check: DraftCheck = { ok: false, charCount: 0, limit: 1900, problems: [{ code: 'EMPTY', message: 'The message is empty' }, { code: 'QUIET_HOURS', message: 'sending is paused during quiet hours' }] };
    const html = renderToStaticMarkup(<DraftEditor draft="" onChange={noop} check={check} onWriteOwn={noop} />);
    expect(html).toContain('sending is paused during quiet hours');
  });
});
