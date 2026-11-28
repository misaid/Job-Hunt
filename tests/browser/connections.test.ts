import { describe, expect, it } from 'vitest';
import { collectConnections, type ConnectionsPageReader } from '../../src/browser/connections.js';

const card = (slug: string, name = slug): string =>
  `<li class="mn-connection-card"><a href="/in/${slug}/"><span class="mn-connection-card__name">${name}</span></a></li>`;

function reader(pages: string[]): ConnectionsPageReader & { scrolls: number } {
  let index = 0;
  return {
    scrolls: 0,
    async content() {
      return pages[Math.min(index, pages.length - 1)] ?? '';
    },
    async scrollToBottom() {
      this.scrolls += 1;
      index += 1;
    },
    async pause() {},
  };
}

describe('collectConnections', () => {
  it('scrolls until the requested slug is rendered and then stops', async () => {
    const page = reader([card('a', 'A') + card('b', 'B'), card('a', 'A') + card('b', 'B') + card('c', 'C')]);

    const rows = await collectConnections(page, ['c']);

    expect(rows.map((row) => row.profileSlug)).toEqual(['a', 'b', 'c']);
    expect(page.scrolls).toBe(1);
  });

  it('does not scroll once every requested slug is already visible', async () => {
    const page = reader([card('found', 'Found') + card('other', 'Other')]);

    const rows = await collectConnections(page, ['found']);

    expect(rows.map((row) => row.profileSlug)).toEqual(['found', 'other']);
    expect(page.scrolls).toBe(0);
  });

  it('keeps rows seen on earlier renders when LinkedIn replaces the list during scroll', async () => {
    const page = reader([card('early', 'Early'), card('late', 'Late')]);

    const rows = await collectConnections(page, ['late']);

    expect(rows.map((row) => row.profileSlug)).toEqual(['early', 'late']);
    expect(page.scrolls).toBe(1);
  });

  it('stops after two unchanged scrolls instead of scrolling forever', async () => {
    const page = reader([card('only', 'Only')]);

    const rows = await collectConnections(page, ['a', 'b', 'c', 'd', 'e']);

    expect(rows.map((row) => row.profileSlug)).toEqual(['only']);
    expect(page.scrolls).toBe(2);
  });

  it('keeps scrolling for a missing slug when the first page already exceeds the candidate target', async () => {
    const first = ['a', 'b', 'c', 'd', 'e'].map((slug) => card(slug)).join('');
    const page = reader([first, `${first}${card('deep-target', 'Deep Target')}`]);

    const rows = await collectConnections(page, ['deep-target']);

    expect(rows.map((row) => row.profileSlug)).toContain('deep-target');
    expect(page.scrolls).toBe(1);
  });
});
