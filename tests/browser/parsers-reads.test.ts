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

describe('parseThreadHtml with a long conversation saved from LinkedIn', () => {
  const messages = parseThreadHtml(read('thread-long.html'));

  it('reads the owner\'s own messages, which carry neither the other nor the self class', () => {
    expect(messages.map((m) => [m.direction, m.text])).toEqual([
      ['in', 'Hi Alex, great to connect. I would like to chat about the role.'],
      ['out', 'Hi Sam, thanks for reaching out. Happy to talk, send over a time that works for you.'],
      ['in', 'sam.rivera@example.com'],
      ['out', 'Talk soon'],
      ['in', 'See you then'],
    ]);
  });

  it('carries the date heading in force for each message', () => {
    expect(messages.map((m) => m.dayLabel)).toEqual(['Sep 8, 2024', 'Sep 8, 2024', 'Sep 19, 2024', 'Oct 20', 'Oct 20']);
  });

  it('keeps each message\'s own time, never the next day\'s heading', () => {
    expect(messages.map((m) => m.atText)).toEqual(['7:55 PM', '9:32 PM', '4:07 PM', '2:50 PM', '3:49 PM']);
  });

  it('skips a GIF and a deleted-message placeholder, which are not text anyone wrote', () => {
    expect(messages.map((m) => m.text)).not.toContain('This message has been deleted.');
    expect(messages).toHaveLength(5);
  });

  it('does not guess a direction when neither the class nor the sender link settles it', () => {
    const html = '<ul><li class="msg-s-event-listitem"><p class="msg-s-event-listitem__body">who wrote this</p></li></ul>';
    expect(parseThreadHtml(html)).toEqual([]);
  });

  it('reads every message in a sender group when only the first one carries the sender link', () => {
    const owner = 'ACoAAOwnerFixtureAlexChen00000000000000';
    const other = 'ACoAAOtherFixtureSamRivera00000000000';
    const message = (suffix: string, body: string, sender: string, name: string, withLink = false): string => `
      <li class="msg-s-message-list__event clearfix">
        <div class="msg-s-event-listitem" data-event-urn="urn:li:msg_message:(urn:li:fsd_profile:${owner},2-FIXTURE-${suffix})">
          ${withLink ? `<a href="https://www.linkedin.com/in/${sender}" class="msg-s-event-listitem__link"><img title="${name}"></a>` : ''}
          <div class="msg-s-message-group__meta">
            <a href="https://www.linkedin.com/in/${sender}"><span class="msg-s-message-group__profile-link">${name}</span></a>
            <time class="msg-s-message-group__timestamp">6:06 AM</time>
          </div>
          <div class="msg-s-event-listitem__message-bubble">
            <p class="msg-s-event-listitem__body">${body}</p>
          </div>
        </div>
      </li>`;
    const html = `<ul>
      <li class="msg-s-message-list__event clearfix"><time class="msg-s-message-list__time-heading">Today</time></li>
      ${message('1', 'test', owner, 'Alex Chen', true)}
      ${message('2', '2', owner, 'Alex Chen')}
      ${message('3', '3', owner, 'Alex Chen')}
      ${message('4', 'Hi Alex', other, 'Sam Rivera', true)}
      ${message('5', 'Still there?', other, 'Sam Rivera')}
    </ul>`;

    expect(parseThreadHtml(html).map((m) => [m.direction, m.text, m.dayLabel])).toEqual([
      ['out', 'test', 'Today'],
      ['out', '2', 'Today'],
      ['out', '3', 'Today'],
      ['in', 'Hi Alex', 'Today'],
      ['in', 'Still there?', 'Today'],
    ]);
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

  it('reads the description from the expandable text box under "About the job"', () => {
    const { description } = parseJobDetailHtml(read('job-detail-expandable.html'));
    expect(description).toContain('We are looking for a Java Backend Engineer');
    expect(description).toContain('API & Service Development: Design, build, and maintain RESTful APIs');
    expect(description).toContain('• Database Management:');
    expect(description).toContain('Key Responsibilities');
  });

  it('does not pick up the company blurb or the "more" button', () => {
    const { description } = parseJobDetailHtml(read('job-detail-expandable.html'));
    expect(description).not.toContain('Maven');
    expect(description).not.toContain('more');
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
