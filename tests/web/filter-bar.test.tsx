import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { FilterBar, type FilterGroup } from '@/components/FilterBar';

describe('FilterBar', () => {
  it('shows the match count, a search box, and no clear control when nothing is active', () => {
    const html = renderToStaticMarkup(
      <FilterBar
        search=""
        onSearchChange={() => {}}
        searchPlaceholder="Search…"
        matched={5}
        total={5}
        noun="things"
        onClear={() => {}}
      />
    );
    expect(html).toContain('5 of 5 things');
    expect(html).toContain('data-filter-search');
    expect(html).not.toContain('data-filter-clear');
  });

  it('shows the clear control once the search box has text', () => {
    const html = renderToStaticMarkup(
      <FilterBar
        search="dana"
        onSearchChange={() => {}}
        searchPlaceholder="Search…"
        matched={1}
        total={5}
        noun="things"
        onClear={() => {}}
      />
    );
    expect(html).toContain('data-filter-clear');
    expect(html).toContain('1 of 5 things');
  });

  it('shows the clear control once a filter group has an active chip, even with empty search', () => {
    const group: FilterGroup = {
      key: 'status', label: 'status', active: new Set(['new']), onToggle: () => {},
      options: [{ value: 'new', label: 'new', count: 3 }],
    };
    const html = renderToStaticMarkup(
      <FilterBar
        search=""
        onSearchChange={() => {}}
        searchPlaceholder="Search…"
        groups={[group]}
        matched={3}
        total={5}
        noun="things"
        onClear={() => {}}
      />
    );
    expect(html).toContain('data-filter-clear');
    expect(html).toContain('aria-pressed="true"');
  });

  it('lets trailing actions wrap onto their own row on a phone', () => {
    const html = renderToStaticMarkup(
      <FilterBar
        search=""
        onSearchChange={() => {}}
        searchPlaceholder="Search…"
        matched={1}
        total={1}
        noun="thing"
        onClear={() => {}}
        actions={<button type="button">Export CSV</button>}
      />
    );
    const actions = /<div[^>]*data-filter-actions[^>]*>/.exec(html)?.[0] ?? '';
    expect(actions).toContain('basis-full');
    expect(actions).toContain('flex-wrap');
    expect(actions).toContain('sm:basis-auto');
    expect(actions).toContain('sm:shrink-0');
    expect(actions).not.toContain(' shrink-0 ');
  });

  it('renders every option in a group with its count, inactive by default', () => {
    const group: FilterGroup = {
      key: 'status', label: 'status', active: new Set(), onToggle: () => {},
      options: [
        { value: 'new', label: 'new', count: 3 },
        { value: 'connected', label: 'connected', count: 2, tone: 'status-connected' },
      ],
    };
    const html = renderToStaticMarkup(
      <FilterBar
        search=""
        onSearchChange={() => {}}
        searchPlaceholder="Search…"
        groups={[group]}
        matched={5}
        total={5}
        noun="things"
        onClear={() => {}}
      />
    );
    expect(html).toContain('data-filter-chip="status:new"');
    expect(html).toContain('data-filter-chip="status:connected"');
    expect(html).not.toContain('aria-pressed="true"');
  });
});
