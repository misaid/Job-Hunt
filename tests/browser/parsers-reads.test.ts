import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseJobDetailHtml, parseThreadHtml } from '../../src/browser/parsers.js';

const read = (name: string): string => fs.readFileSync(path.join('tests', 'fixtures', name), 'utf8');

describe('parseThreadHtml', () => {
  it('reads delivered messages in order with direction and time', () => {
    const messages = parseThreadHtml(read('thread.html'));
    expect(messages).toEqual([
      { direction: 'in', text: 'Hi Dana — thanks for reaching out. What kind of role are you looking for?', atText: 'Oct 23' },
      { direction: 'out', text: 'A staff platform role. Happy to share details!', atText: 'Oct 23' },
      { direction: 'in', text: 'Perfect — can you send the job description?', atText: 'Oct 24' },
    ]);
  });

  it('returns an empty list for a page with no message items', () => {
    expect(parseThreadHtml('<html><body><div>New message</div></body></html>')).toEqual([]);
  });
});

describe('parseJobDetailHtml', () => {
  it('extracts readable description text from the detail container', () => {
    const { description } = parseJobDetailHtml(read('job-detail.html'));
    expect(description).toContain('Staff Platform Engineer');
    expect(description).toContain('TypeScript and Kubernetes');
    expect(description).toContain('Remote-friendly & inclusive.');
    expect(description).not.toContain('<strong>');
    expect(description.split('\n').length).toBeGreaterThan(2);
  });

  it('returns an empty description when the page has no detail container', () => {
    expect(parseJobDetailHtml('<html><body><p>Nothing here</p></body></html>').description).toBe('');
  });
});

describe('parseThreadHtml with the overlay markup', () => {
  const messages = parseThreadHtml(fs.readFileSync(path.join('tests', 'fixtures', 'thread-overlay.html'), 'utf8'));

  it('reads messages whose item is a div and whose body is a p', () => {
    expect(messages.map((m) => [m.direction, m.text])).toEqual([
      ['in', 'Hello'],
      ['out', 'Thanks for reaching out & saying hi.'],
      ['in', 'Why did you reach out? I have a question.'],
    ]);
  });

  it('keeps each message time, and skips an item with no body', () => {
    expect(messages.map((m) => m.atText)).toEqual(['1:47 PM', '2:10 PM', '2:47 PM']);
  });
});
