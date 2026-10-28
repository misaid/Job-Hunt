import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseInboxListHtml } from '../../src/browser/parsers.js';

const html = fs.readFileSync(path.join('tests', 'fixtures', 'inbox-list.html'), 'utf8');

describe('parseInboxListHtml', () => {
  const rows = parseInboxListHtml(html);

  it('reads one row per conversation card', () => {
    expect(rows.map((r) => r.name)).toEqual(['Dana R.', 'Bo L.', 'Cy P., Ed Q.', 'Fay S.', 'Gus T.']);
  });

  it('marks an incoming last message, strips the sender prefix, and decodes entities', () => {
    expect(rows[0]).toMatchObject({ direction: 'in', snippet: 'Happy to chat & share what the team does', dateLabel: 'Oct 26', group: false });
  });

  it('marks your own last message as outgoing', () => {
    expect(rows[1]).toMatchObject({ direction: 'out', snippet: 'Thanks for connecting, quick question about the team.' });
  });

  it('flags group conversations', () => {
    expect(rows[2]).toMatchObject({ group: true });
  });

  it('does not guess a direction for a snippet without a sender prefix', () => {
    expect(rows[3]).toMatchObject({ direction: 'unknown', snippet: 'This message has been deleted.' });
  });

  it('only splits the sender off at the first colon, and reads a clock time as the date label', () => {
    expect(rows[4]).toMatchObject({ direction: 'in', snippet: 'Re: next steps: Thursday works', dateLabel: '10:42 AM' });
  });

  it('returns nothing for a page with no conversation list', () => {
    expect(parseInboxListHtml('<html><body><p>hello</p></body></html>')).toEqual([]);
  });

  it('treats a comma-separated name list as a group even without the avatar class', () => {
    const bare = '<div class="msg-conversation-card x"><h3 class="msg-conversation-card__participant-names"><span>Ann A., Bob B.</span></h3><time>Oct 1</time><p class="msg-overlay-list-bubble__message-snippet--v2">Ann: hi</p></div>';
    expect(parseInboxListHtml(bare)[0]).toMatchObject({ group: true });
  });
});
